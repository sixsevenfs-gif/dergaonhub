-- 082: delivery a little dearer for far customers. Up to far_from_km (5 km) everything stays as it is. From there
-- to the farthest delivery (max_delivery_km, 8 km) the charge grows bit by bit with the distance (5.5 km a little,
-- 6.2 km a bit more) up to far_fee (grocery) / food_far_fee (food) at 8 km. Free delivery stays free at any distance:
-- grocery from free_delivery_above (₹499), food from food_free_delivery_above (₹349). Small grocery orders (below
-- small_order_below) pay small_order_fee as before. No map pin (address typed by hand): the near charge.
-- Food: ₹17 up to 5 km, up to ₹29 at 8 km, free from ₹349 (the owner's numbers, set here; Admin can change them).
-- The distance is the road km from the store (straight line × 1.3), the same as the apps and the website show.
-- Run once in Supabase → SQL Editor, after 081. Safe to run again; nothing is deleted.

alter table public.store_settings
  add column if not exists far_from_km numeric(4,1) not null default 5,
  add column if not exists far_fee int not null default 29,
  add column if not exists food_far_fee int not null default 29;
update public.store_settings set food_delivery_fee = 17, food_free_delivery_above = 349 where id = 1;

-- The charge at this distance: p_near up to far_from_km, then step by step up to p_far at max_delivery_km.
create or replace function public.far_delivery_fee(p_near int, p_far int, p_km numeric)
returns int
language sql stable security definer set search_path = public as $$
  select case
    when p_km is null or p_km <= s.far_from_km or s.max_delivery_km <= s.far_from_km or p_far <= p_near then p_near
    else round(p_near + (least(p_km, s.max_delivery_km) - s.far_from_km) / (s.max_delivery_km - s.far_from_km) * (p_far - p_near))::int
  end
  from store_settings s where s.id = 1
$$;
grant execute on function public.far_delivery_fee(int, int, numeric) to anon, authenticated;

-- Grocery evening delivery: by items total as before, and by distance from far_from_km.
drop function if exists public.evening_delivery_fee(int);
create or replace function public.evening_delivery_fee(p_subtotal int, p_km numeric default null) returns int
language sql stable security definer set search_path = public as $$
  select case when p_subtotal < s.small_order_below then s.small_order_fee
              when s.free_delivery then 0
              when p_subtotal < s.free_delivery_above then public.far_delivery_fee(s.mid_order_fee, s.far_fee, p_km)
              else 0 end
  from store_settings s where s.id = 1
$$;
grant execute on function public.evening_delivery_fee(int, numeric) to anon, authenticated;

-- Food delivery: free from food_free_delivery_above (dishes and cold drinks), else by distance.
create or replace function public.food_delivery_charge(p_items int, p_km numeric) returns int
language sql stable security definer set search_path = public as $$
  select case when p_items >= s.food_free_delivery_above then 0
              else public.far_delivery_fee(s.food_delivery_fee, s.food_far_fee, p_km) end
  from store_settings s where s.id = 1
$$;
grant execute on function public.food_delivery_charge(int, numeric) to anon, authenticated;

create or replace function public.place_order(
  p_lines jsonb, p_name text, p_phone text, p_address text, p_area text,
  p_lat double precision, p_lng double precision,
  p_note text, p_payment text, p_allow_substitute boolean,
  p_orderer_name text default '', p_orderer_phone text default '',
  p_use_wallet boolean default false, p_ref_code text default '', p_express boolean default false,
  p_gift_wrap boolean default false,
  p_deal_item uuid default null
) returns text
language plpgsql security definer set search_path = public as $$
declare
  s store_settings;
  c customers;
  ob customers;
  me customers;
  r customers;
  v_ob_name text := coalesce(trim(p_orderer_name), '');
  v_ob_phone text := coalesce(p_orderer_phone, '');
  v_ref text := upper(regexp_replace(coalesce(p_ref_code, ''), '\s', '', 'g'));
  q record;
  v_km numeric;                            -- null when the address was typed without a map pin
  p products;
  line jsonb;
  v_qty int;
  v_subtotal int := 0;
  v_fee int;
  v_total numeric;
  v_packaging numeric;
  v_wallet numeric := 0;
  v_gift numeric := 0;
  v_invite numeric := 0;                   -- invite code: off this order right away (update 058)
  v_items_left numeric;
  v_take numeric;
  v_uses jsonb := '[]'::jsonb;
  g record;
  v_express int := 0;
  v_wrap int := 0;                         -- gift packing (update 057)
  v_now timestamp := now() at time zone 'Asia/Kolkata';
  v_date date;
  v_order orders;
  dp products;                             -- the ₹1 deal item (update 081)
  v_deal numeric := 0;
begin
  if auth.uid() is null then raise exception 'Please reload the page and try again.'; end if;
  select * into s from store_settings where id = 1;
  if s.paused then raise exception 'The store is not taking orders right now. Please try again later.'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Enter your name.'; end if;
  if p_phone is null or p_phone !~ '^[0-9]{10}$' then raise exception 'Enter a valid 10-digit phone number.'; end if;
  if coalesce(trim(p_address), '') = '' then raise exception 'Enter your address or a landmark.'; end if;
  if not (p_area = any (s.delivery_area)) then raise exception 'Choose your area.'; end if;
  if p_payment not in ('cash', 'upi', 'upi_now') then raise exception 'Choose a payment method.'; end if;
  -- No map pin is allowed (map or location not working): the address is typed by hand and the store calls to confirm.
  if (p_lat is null) <> (p_lng is null) then raise exception 'Set your home location on the map again.'; end if;
  if v_ob_phone = p_phone then v_ob_phone := ''; v_ob_name := ''; end if;   -- ordering for themselves
  if v_ob_phone <> '' then
    if v_ob_phone !~ '^[0-9]{10}$' then raise exception 'Enter a valid 10-digit phone number for yourself.'; end if;
    if v_ob_name = '' then raise exception 'Enter your name.'; end if;
  end if;

  -- OTP (when switched on): the number of the person ordering must be verified on this phone.
  if s.otp_required and not exists (
    select 1 from verified_phones where user_id = auth.uid() and phone = case when v_ob_phone <> '' then v_ob_phone else p_phone end
  ) then
    raise exception 'Please verify your phone number with the OTP first.';
  end if;

  if p_lat is not null then
    select * into q from delivery_quote(p_lat, p_lng);
    if q.too_far then
      raise exception 'We are currently not available at your location (% km away). We will be available soon!', q.km;
    end if;
    v_km := q.km;
  end if;

  -- Blocked by the admin, or by 2 cancelled / not-taken orders (customers_auto_block): no online orders.
  select * into c from customers where phone = p_phone;
  if v_ob_phone <> '' then select * into ob from customers where phone = v_ob_phone; end if;
  if coalesce(c.blocked, false) or coalesce(ob.blocked, false) then
    raise exception 'Online ordering is blocked for this number. Please call us to order.';
  end if;

  -- Every line is priced from the products table, never from the browser.
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Your cart is empty.'; end if;
  for line in select * from jsonb_array_elements(p_lines) loop
    v_qty := (line ->> 'qty')::int;
    select * into p from products where id = (line ->> 'product_id')::uuid and status = 'active' and available;
    if not found or v_qty is null or v_qty < 1 or v_qty > 50 then
      raise exception 'Some items are no longer available. Please check your cart.';
    end if;
    v_subtotal := v_subtotal + p.price * v_qty;
  end loop;

  if v_subtotal < s.min_order then raise exception 'Minimum order is ₹%.', s.min_order; end if;
  -- The ₹1 deal (update 081): one deal item, one piece, at the deal price, once the items total (without it) reaches
  -- deal_unlock_at, while the deal is on and not ended. It doesn't count for delivery, packaging, the invite code or
  -- Jholzo Money: those go by the items total as before.
  if p_deal_item is not null then
    if not coalesce(s.deal_on, false) or (s.deal_ends_at is not null and s.deal_ends_at <= now())
       or not (p_deal_item = any (coalesce(s.deal_items, '{}'))) then
      raise exception 'The ₹% deal has ended or changed. Please check your cart.', s.deal_price;
    end if;
    select * into dp from products where id = p_deal_item and status = 'active' and available;
    if dp.id is null then raise exception 'The ₹% deal item is out of stock now. Please pick another one in your cart.', s.deal_price; end if;
    if v_subtotal < s.deal_unlock_at then
      raise exception 'Add items worth ₹% more to get the ₹% deal, or remove it from your cart.', s.deal_unlock_at - v_subtotal, s.deal_price;
    end if;
    v_deal := greatest(coalesce(s.deal_price, 1), 0);
  end if;
  -- Evening delivery by items total; Express (within an hour) adds express_fee. Same rule as deliveryQuote in src/lib/delivery.js.
  v_fee := evening_delivery_fee(v_subtotal, v_km);   -- by distance too from 5 km (update 082)
  if p_express then
    if not s.express_on then raise exception 'Express delivery is not available right now. Please choose evening delivery.'; end if;
    if v_now::time < s.open_time or v_now::time > s.close_time - make_interval(mins => s.express_minutes) then
      raise exception 'Express delivery works from % to %. Please choose evening delivery.',
        to_char(s.open_time, 'HH12:MI AM'), to_char(s.close_time - make_interval(mins => s.express_minutes), 'HH12:MI AM');
    end if;
    v_express := s.express_fee;
  end if;
  v_packaging := packaging_fee(v_subtotal);
  -- Gift packing (update 057): a flat charge from Settings, whatever the order.
  if coalesce(p_gift_wrap, false) then
    if coalesce(s.gift_wrap_fee, 0) <= 0 then raise exception 'Gift packing is not available right now. Please switch it off.'; end if;
    v_wrap := s.gift_wrap_fee;
  end if;
  v_total := v_subtotal + v_deal + v_fee + v_express + v_packaging + v_wrap;

  if c.id is null then
    insert into customers (phone, name) values (p_phone, trim(p_name)) returning * into c;
  else
    update customers set name = trim(p_name) where id = c.id;
  end if;
  -- The person ordering (their wallet, their invite code): the orderer when ordering for someone else.
  if v_ob_phone <> '' then
    if ob.id is null then
      insert into customers (phone, name) values (v_ob_phone, v_ob_name) returning * into ob;
    end if;
    me := ob;
  else
    me := c;
  end if;
  -- Lock the wallet so two orders at once cannot spend the same money.
  select * into me from customers where id = me.id for update;

  -- Invite code (update 058): only on the first order of a new number (cancelled orders don't count), never your own,
  -- never from the inviter's phone, and once per phone. The friend gets friend_reward off this order right away; the
  -- inviter gets referrer_reward in Jholzo Money when this order is delivered (orders_wallet_on_status).
  if v_ref <> '' and s.referral_on then
    select * into r from customers where referral_code = v_ref;
    if r.id is null then raise exception 'This invite code is not valid. Check it or remove it.'; end if;
    if r.id = me.id then raise exception 'You cannot use your own invite code.'; end if;
    if (me.referred_by is not null and me.referred_by <> r.id)
       or exists (select 1 from orders where (coalesce(orderer_id, customer_id) = me.id or customer_id = me.id) and status <> 'cancelled') then
      raise exception 'Invite codes work only on your first order. Please remove the code.';
    end if;
    if exists (select 1 from orders where placed_by = auth.uid()
               and (coalesce(orderer_id, customer_id) = r.id or customer_phone = r.phone or ordered_by_phone = r.phone)) then
      raise exception 'This invite code cannot be used from this phone.';
    end if;
    if exists (select 1 from orders where placed_by = auth.uid() and invite_discount > 0 and status <> 'cancelled'
               and coalesce(orderer_id, customer_id) <> me.id) then
      raise exception 'An invite code was already used from this phone. Please remove the code.';
    end if;
    if v_subtotal < s.referral_min_order then
      raise exception 'Invite codes work on orders of ₹% or more. Add a few items or remove the code.', s.referral_min_order;
    end if;
    update customers set referred_by = r.id where id = me.id;
    v_invite := least(greatest(coalesce(s.friend_reward, 0), 0), v_subtotal);
    v_total := v_total - v_invite;
  end if;

  -- Jholzo Money: only from a phone that owns the number.
  if p_use_wallet then
    if not owns_phone(me.phone) then raise exception 'Jholzo Money can be used only from your own phone.'; end if;
    -- Gift money (update 051): every gift whose minimum the items total reaches, soonest to expire first, with no
    -- per-order limit, on the items only (the delivery and packaging charges are always paid).
    v_items_left := v_subtotal - v_invite;   -- what the invite code took off is not paid twice
    for g in select wg.id, gift_left(wg.id) as left_amount from wallet_gifts wg
             where wg.customer_id = me.id and wg.cancelled_at is null and wg.expires_at > now() and wg.min_order <= v_subtotal
             order by wg.expires_at, wg.created_at loop
      exit when v_items_left <= 0;
      v_take := least(greatest(g.left_amount, 0), v_items_left);
      if v_take > 0 then
        v_uses := v_uses || jsonb_build_array(jsonb_build_object('gift_id', g.id, 'amount', v_take));
        v_gift := v_gift + v_take;
        v_items_left := v_items_left - v_take;
      end if;
    end loop;
    v_total := v_total - v_gift;
    -- Invite rewards and refunds: up to the per-order limit, as before.
    v_wallet := least(greatest(wallet_balance(me.id), 0), s.wallet_max_per_order, v_total);
    v_total := v_total - v_wallet;
  end if;

  -- Big orders are paid first by UPI while online payment is on (update 039, as before 037).
  if p_payment <> 'upi_now' and v_total > s.cod_limit and coalesce(s.upi_on, true) and coalesce(s.upi_id, '') <> '' then
    raise exception 'Orders above ₹% are paid online before delivery. Please choose "Pay now by UPI".', s.cod_limit;
  end if;
  if p_payment = 'upi_now' and coalesce(s.upi_id, '') = '' then
    raise exception 'Online payment is not available right now. Please choose another payment method.';
  end if;

  -- Before the cut-off: today; after it: tomorrow. A full evening (daily_order_cap) moves to the next day.
  -- The lock makes two orders at the same moment take turns, so a day never goes over the limit.
  perform pg_advisory_xact_lock(4815162342);
  -- Express is always today; evening orders go to the next free evening.
  v_date := case when p_express then v_now::date else next_delivery_date() end;

  insert into orders (customer_id, orderer_id, placed_by, customer_name, customer_phone, address, area, lat, lng, distance_km,
                      note, allow_substitute, subtotal, delivery_fee, packaging_fee, wallet_used, gift_used, total, payment_method, delivery_date,
                      ordered_by_name, ordered_by_phone, payment_status, delivery_type, express_fee, express_by, status, confirmed_at,
                      gift_wrap, gift_wrap_fee, invite_discount, deal_product_id, deal_amount, deal_saving)
  values (c.id, me.id, auth.uid(), trim(p_name), p_phone, trim(p_address), p_area, p_lat, p_lng, v_km,
          coalesce(trim(p_note), ''), coalesce(p_allow_substitute, true), v_subtotal, v_fee, v_packaging, v_wallet + v_gift, v_gift, v_total, p_payment, v_date,
          v_ob_name, v_ob_phone, case when p_payment = 'upi_now' then 'awaiting' else 'none' end,
          case when p_express then 'express' else 'evening' end, v_express,
          case when p_express then now() + make_interval(mins => s.express_minutes) end,
          -- Cash orders are confirmed at once (update 037); pay-now UPI orders wait for the payment check.
          case when p_payment = 'upi_now' then 'placed' else 'confirmed' end,
          case when p_payment = 'upi_now' then null else now() end,
          v_wrap > 0, v_wrap, v_invite, dp.id, v_deal, case when dp.id is not null then greatest(dp.price - v_deal, 0) else 0 end)
  returning * into v_order;

  insert into order_items (order_id, product_id, name_snapshot, price_snapshot, quantity, note, line_total)
  select v_order.id, pr.id, trim(pr.name || ' ' || pr.size), pr.price, (l ->> 'qty')::int,
         coalesce(l ->> 'note', ''), pr.price * (l ->> 'qty')::int
  from jsonb_array_elements(p_lines) l
  join products pr on pr.id = (l ->> 'product_id')::uuid;
  -- The deal item: its own line, one piece at the deal price, marked deal (it is packed and delivered like the rest).
  if dp.id is not null then
    insert into order_items (order_id, product_id, name_snapshot, price_snapshot, quantity, note, line_total, deal)
    values (v_order.id, dp.id, trim(dp.name || ' ' || dp.size), v_deal, 1, '₹' || trim(to_char(v_deal, 'FM999990.##')) || ' deal', v_deal, true);
  end if;

  if v_wallet > 0 then
    insert into wallet_entries (customer_id, amount, kind, order_id, note)
    values (me.id, -v_wallet, 'order_payment', v_order.id, 'Used on order ' || v_order.order_number);
  end if;
  insert into wallet_gift_moves (gift_id, order_id, amount, kind)
  select (u ->> 'gift_id')::uuid, v_order.id, -((u ->> 'amount')::numeric), 'used'
  from jsonb_array_elements(v_uses) u;
  -- After the first order the customer gets their own invite code.
  if me.referral_code is null then
    update customers set referral_code = new_referral_code(case when v_ob_phone <> '' then v_ob_name else trim(p_name) end) where id = me.id;
  end if;

  return v_order.order_number;
end
$$;

create or replace function public.place_food_order(
  p_restaurant uuid, p_lines jsonb, p_name text, p_phone text, p_address text, p_area text,
  p_lat double precision, p_lng double precision, p_note text, p_payment text, p_coupon text default '',
  p_orderer_name text default '', p_orderer_phone text default ''
) returns text
language plpgsql security definer set search_path = public as $$
declare
  s store_settings;
  r food_restaurants;
  m food_menu_items;
  pr products;
  c customers;
  q record;
  line jsonb;
  v_qty int;
  v_label text;
  v_variant jsonb;
  v_menu_price numeric;
  v_price int;
  v_items int := 0;
  v_store int := 0;
  v_menu numeric := 0;
  v_lines jsonb := '[]'::jsonb;
  v_km numeric;
  v_pack int;
  v_delivery int;
  v_platform int;
  v_gst int;
  v_order food_orders;
  cp food_coupons;
  v_code text := upper(btrim(coalesce(p_coupon, '')));
  v_why text;
  v_off int := 0;
  ob customers;
  v_ob_name text := coalesce(trim(p_orderer_name), '');
  v_ob_phone text := coalesce(p_orderer_phone, '');
begin
  if auth.uid() is null then raise exception 'Please reload the app and try again.'; end if;
  select * into s from store_settings where id = 1;
  if not coalesce(s.food_on, true) then raise exception 'Food ordering is paused right now. Please try again later.'; end if;
  if coalesce(trim(p_name), '') = '' or trim(p_name) !~ '[A-Za-z].*[A-Za-z]' or trim(p_name) ~ '[0-9]' then
    raise exception 'Enter your full name (letters only).';
  end if;
  if p_phone is null or p_phone !~ '^[6-9][0-9]{9}$' then raise exception 'Enter a valid 10-digit mobile number.'; end if;
  if coalesce(trim(p_address), '') = '' then raise exception 'Enter your address or a landmark.'; end if;
  if not (p_area = any (s.delivery_area)) then raise exception 'Choose your area.'; end if;
  if p_payment not in ('cash', 'upi') then raise exception 'Choose a payment method.'; end if;
  if (p_lat is null) <> (p_lng is null) then raise exception 'Set your home location on the map again.'; end if;
  -- Update 079: ordered for someone else. p_name / p_phone are the person who gets the food (the rider calls
  -- them); the orderer is the login placing it, whose number is checked with the OTP.
  if v_ob_phone = p_phone then v_ob_phone := ''; v_ob_name := ''; end if;   -- ordering for themselves
  if v_ob_phone <> '' then
    if v_ob_phone !~ '^[6-9][0-9]{9}$' then raise exception 'Enter a valid 10-digit phone number for yourself.'; end if;
    if v_ob_name = '' or v_ob_name !~ '[A-Za-z].*[A-Za-z]' or v_ob_name ~ '[0-9]' then raise exception 'Enter your name.'; end if;
  end if;

  if s.otp_required and not exists (select 1 from verified_phones where user_id = auth.uid()
                                      and phone = case when v_ob_phone <> '' then v_ob_phone else p_phone end) then
    raise exception 'Please verify your phone number with the OTP first.';
  end if;
  if p_lat is not null then
    select * into q from delivery_quote(p_lat, p_lng);
    if q.too_far then
      raise exception 'We are currently not available at your location (% km away). We will be available soon!', q.km;
    end if;
    v_km := q.km;
  end if;
  select * into c from customers where phone = p_phone;
  if v_ob_phone <> '' then select * into ob from customers where phone = v_ob_phone; end if;
  if coalesce(c.blocked, false) or coalesce(ob.blocked, false) then raise exception 'Online ordering is blocked for this number. Please call us to order.'; end if;

  select * into r from food_restaurants where id = p_restaurant and status = 'live' and btrim(fssai_number) <> '';
  if not found then raise exception 'This restaurant is not taking orders right now.'; end if;
  if not food_open_now(r.opens_at, r.closes_at, r.closed_on) then
    raise exception '% is closed right now. Please order when it opens.', btrim(r.name);
  end if;

  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Your cart is empty.'; end if;
  if jsonb_array_length(p_lines) > 40 then raise exception 'Too many dishes in one order.'; end if;
  for line in select * from jsonb_array_elements(p_lines) loop
    v_qty := case when (line ->> 'qty') ~ '^[0-9]{1,2}$' then (line ->> 'qty')::int end;
    -- A cold drink from Jholzo's store (update 071): the shop's own price, no markup, nothing for the restaurant.
    if line ? 'product_id' then
      pr := null;
      if (line ->> 'product_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        select * into pr from products
        where id = (line ->> 'product_id')::uuid and food_addon and available and status = 'active';
      end if;
      if pr.id is null or v_qty is null or v_qty < 1 or v_qty > 20 or coalesce(pr.price, 0) <= 0 then
        raise exception 'Some items are not available any more. Please check your cart.';
      end if;
      v_price := round(pr.price)::int;
      v_store := v_store + v_price * v_qty;
      v_lines := v_lines || jsonb_build_object('product_id', pr.id, 'name', btrim(pr.name), 'variant', btrim(coalesce(pr.size, '')),
        'diet', 'veg', 'qty', v_qty, 'price', v_price, 'menu_price', 0, 'line_total', v_price * v_qty, 'from_store', true);
      continue;
    end if;
    m := null;
    if (line ->> 'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select * into m from food_menu_items
      where id = (line ->> 'id')::uuid and restaurant_id = r.id and available and btrim(name) <> '';
    end if;
    if m.id is null or v_qty is null or v_qty < 1 or v_qty > 20 then
      raise exception 'Some dishes are not available any more. Please check your cart.';
    end if;
    v_label := coalesce(btrim(line ->> 'variant'), '');
    v_variant := null;
    if jsonb_typeof(m.variants) = 'array' then
      if v_label <> '' then
        select v into v_variant from jsonb_array_elements(m.variants) v where btrim(v ->> 'label') = v_label limit 1;
        if v_variant is null then raise exception 'Please choose the size of % again.', m.name; end if;
      elsif m.price is null then
        -- Sold only in sizes: one size means that size; more need a choice.
        if jsonb_array_length(m.variants) = 1 then
          v_variant := m.variants -> 0;
          v_label := btrim(v_variant ->> 'label');
        else
          raise exception 'Please choose a size for %.', m.name;
        end if;
      end if;
    end if;
    v_menu_price := case
      when v_variant is not null and (v_variant ->> 'price') ~ '^[0-9]+(\.[0-9]+)?$' then (v_variant ->> 'price')::numeric
      when v_variant is null then m.price
    end;
    if v_menu_price is null or v_menu_price <= 0 then raise exception '% has no price yet. Please remove it.', m.name; end if;
    v_price := round(food_customer_price(v_menu_price, r.deal_type, r.deal_value))::int;
    v_items := v_items + v_price * v_qty;
    v_menu := v_menu + v_menu_price * v_qty;
    v_lines := v_lines || jsonb_build_object('menu_item_id', m.id, 'name', btrim(m.name), 'variant', v_label, 'diet', m.diet,
      'qty', v_qty, 'price', v_price, 'menu_price', v_menu_price, 'line_total', v_price * v_qty);
  end loop;

  if v_items = 0 then raise exception 'Add a dish from % too: cold drinks come with a food order.', btrim(r.name); end if;
  -- The restaurant's minimum, the food GST and coupons are for its dishes; free delivery counts the drinks too.
  if v_items < coalesce(r.min_order, 0) then
    raise exception 'Minimum order at % is ₹%.', btrim(r.name), round(r.min_order);
  end if;
  v_pack := coalesce(round(r.packing_fee)::int, 0);
  v_delivery := food_delivery_charge(v_items + v_store, v_km);   -- by distance too from 5 km (update 082)
  v_platform := s.food_platform_fee;
  v_gst := round((v_items + v_pack) * s.food_gst_percent / 100)::int;
  -- A coupon (update 070): checked and worked out here, never taken from the app.
  if v_code <> '' then
    select * into cp from food_coupons where code = v_code;
    v_why := food_coupon_why(cp, r.id, v_items, p_phone);
    if v_why <> '' then raise exception '%', v_why; end if;
    v_off := food_coupon_off(cp, v_items);
  end if;

  insert into food_orders (placed_by, restaurant_id, restaurant_name, restaurant_address, customer_name, customer_phone,
    address, area, lat, lng, distance_km, note, payment_method, items_total, menu_total, packing_fee, delivery_fee,
    platform_fee, gst, total, deal_type, deal_value, coupon_id, coupon_code, discount, store_items_total,
    ordered_by_name, ordered_by_phone)
  values (auth.uid(), r.id, btrim(r.name), btrim(r.address), trim(p_name), p_phone,
    trim(p_address), p_area, p_lat, p_lng, v_km, left(coalesce(trim(p_note), ''), 300), p_payment, v_items + v_store, v_menu, v_pack,
    v_delivery, v_platform, v_gst, greatest(0, v_items + v_store + v_pack + v_delivery + v_platform + v_gst - v_off), r.deal_type, r.deal_value,
    cp.id, case when v_off > 0 then cp.code else '' end, v_off, v_store,
    v_ob_name, v_ob_phone)
  returning * into v_order;

  insert into food_order_items (order_id, menu_item_id, product_id, from_store, name, variant, diet, qty, price, menu_price, line_total)
  select v_order.id, (x ->> 'menu_item_id')::uuid, (x ->> 'product_id')::uuid, coalesce((x ->> 'from_store')::boolean, false),
         x ->> 'name', x ->> 'variant', coalesce(x ->> 'diet', ''),
         (x ->> 'qty')::int, (x ->> 'price')::int, (x ->> 'menu_price')::numeric, (x ->> 'line_total')::int
  from jsonb_array_elements(v_lines) x;

  return v_order.order_number;
end
$$;

notify pgrst, 'reload schema';

-- Should show: 11 near, about 17 at 6.5 km, 29 at 8 km (grocery below ₹499); food 17 / about 23 / 29.
select public.evening_delivery_fee(300, 4.0) as grocery_4km, public.evening_delivery_fee(300, 6.5) as grocery_6_5km,
       public.evening_delivery_fee(300, 8.0) as grocery_8km, public.evening_delivery_fee(600, 8.0) as grocery_8km_over_499,
       public.food_delivery_charge(200, 4.0) as food_4km, public.food_delivery_charge(200, 6.5) as food_6_5km,
       public.food_delivery_charge(200, 8.0) as food_8km, public.food_delivery_charge(400, 8.0) as food_8km_over_349;
