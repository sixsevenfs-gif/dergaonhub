-- 102: packing charge per item, and a restaurant's own GST.
-- Some restaurants charge packing for each item (a thali ₹30, two thalis ₹60) instead of once per order. With
-- food_restaurants.packing_per_item on, each dish's charge is food_menu_items.packing_fee (or the restaurant's
-- packing_fee when the dish has none), times how many. A restaurant can also have its own GST (gst_percent, e.g. 5);
-- empty = the food GST in Admin → Food → Settings, as before.
-- place_food_order() charges it, food_live() tells the apps (each dish's 'packing', 'packing_per_item', 'gst_percent').
-- Apps from before this update show the old once-per-order packing and the general GST at checkout; the order itself
-- (and its bill) always has the right amounts.
-- Run once in Supabase → SQL Editor, after 101. Safe to run again.

alter table public.food_restaurants add column if not exists packing_per_item boolean not null default false;
alter table public.food_restaurants add column if not exists gst_percent numeric(5,2) check (gst_percent is null or (gst_percent >= 0 and gst_percent <= 28));
alter table public.food_menu_items add column if not exists packing_fee numeric(10,2) check (packing_fee is null or packing_fee >= 0);

create or replace function public.food_live()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('restaurants', coalesce(jsonb_agg(x.j order by x.name), '[]'::jsonb),
    -- Update 071: cold drinks from Jholzo's store, at the end of every menu, at the shop's own price.
    'addons', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', btrim(p.name), 'size', btrim(coalesce(p.size, '')), 'price', round(p.price),
        'photo', case when coalesce(p.photo_url, '') like '/%' then 'https://jholzo.com' || p.photo_url else coalesce(p.photo_url, '') end)
        order by p.price, p.name), '[]'::jsonb)
      from public.products p
      where p.food_addon and p.available and p.status = 'active' and p.price > 0))
  from (
    select r.name, jsonb_build_object(
      'id', r.id,
      'name', r.name,
      'area', r.area,
      'address', r.address,
      'lat', r.lat,
      'lng', r.lng,
      'cuisines', to_jsonb(r.cuisines),
      'food_type', r.food_type,
      'opens_at', r.opens_at,
      'closes_at', r.closes_at,
      'closed_on', r.closed_on,
      'delivery_minutes', r.delivery_minutes,
      -- Update 085: how long the kitchen takes; the apps add the ride to each customer for the time they show.
      'prep_minutes', r.prep_minutes,
      'cost_for_two', r.cost_for_two,
      'min_order', r.min_order,
      'packing_fee', r.packing_fee,
      -- Update 102: packing per item (each dish's 'packing' × how many) and the restaurant's own GST.
      'packing_per_item', coalesce(r.packing_per_item, false),
      'gst_percent', r.gst_percent,
      'offer', r.offer,
      'fssai_number', btrim(r.fssai_number),
      -- Update 075: several cover photos, shown one after another; cover_photo stays the first (older apps).
      'cover_photo', (public.food_cover_list(r.cover_photo, r.cover_photos))[1],
      'cover_photos', to_jsonb(public.food_cover_list(r.cover_photo, r.cover_photos)),
      'menu', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', m.id,
          'section', m.section,
          'name', m.name,
          'description', m.description,
          'diet', m.diet,
          'price', public.food_customer_price(m.price, r.deal_type, r.deal_value),
          'variants', coalesce((
            select jsonb_agg(jsonb_build_object(
              'label', v->>'label',
              'price', public.food_customer_price(
                case when (v->>'price') ~ '^[0-9]+(\.[0-9]+)?$' then (v->>'price')::numeric end,
                r.deal_type, r.deal_value)))
            from jsonb_array_elements(case when jsonb_typeof(m.variants) = 'array' then m.variants else '[]'::jsonb end) v
            where coalesce(v->>'label', '') <> ''
          ), '[]'::jsonb),
          'photo', case when btrim(m.photo) <> '' then m.photo else public.food_sample_photo(m.name, m.section) end,
          'photo_sample', btrim(m.photo) = '' and public.food_sample_photo(m.name, m.section) is not null,
          'packing', case when coalesce(r.packing_per_item, false) then coalesce(m.packing_fee, r.packing_fee) end,
          'available', m.available,
          'bestseller', m.bestseller
        ) order by m.sort, m.created_at)
        from public.food_menu_items m
        where m.restaurant_id = r.id and btrim(m.name) <> ''
      ), '[]'::jsonb)
    ) as j
    from public.food_restaurants r
    where r.status = 'live' and btrim(r.fssai_number) <> ''
  ) x
$$;

grant execute on function public.food_live() to anon, authenticated;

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
  v_shop numeric;      -- update 088: what the restaurant gets for it (its shop price), when the owner set one
  v_price int;
  v_items int := 0;
  v_store int := 0;
  v_menu numeric := 0;
  v_lines jsonb := '[]'::jsonb;
  v_km numeric;
  v_pack int;
  v_pack_items int := 0;   -- update 102: packing per item (restaurants that charge it per item)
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
    -- Update 088: the restaurant is paid its shop price (a discount it gives Jholzo) when one is set; the customer's
    -- price still comes from the menu price above.
    v_shop := case
      when v_variant is not null and (v_variant ->> 'shop') ~ '^[0-9]+(\.[0-9]+)?$' and (v_variant ->> 'shop')::numeric > 0 then (v_variant ->> 'shop')::numeric
      when v_variant is null and m.shop_price > 0 then m.shop_price
      else v_menu_price
    end;
    v_menu := v_menu + v_shop * v_qty;
    -- Update 102: this dish's packing charge for each one (its own, or the restaurant's per-item charge).
    v_pack_items := v_pack_items + coalesce(round(coalesce(m.packing_fee, r.packing_fee))::int, 0) * v_qty;
    v_lines := v_lines || jsonb_build_object('menu_item_id', m.id, 'name', btrim(m.name), 'variant', v_label, 'diet', m.diet,
      'qty', v_qty, 'price', v_price, 'menu_price', v_shop, 'line_total', v_price * v_qty);
  end loop;

  if v_items = 0 then raise exception 'Add a dish from % too: cold drinks come with a food order.', btrim(r.name); end if;
  -- The restaurant's minimum, the food GST and coupons are for its dishes; free delivery counts the drinks too.
  if v_items < coalesce(r.min_order, 0) then
    raise exception 'Minimum order at % is ₹%.', btrim(r.name), round(r.min_order);
  end if;
  -- Update 102: per item (each dish × how many) for restaurants that charge it that way; else once per order.
  v_pack := case when coalesce(r.packing_per_item, false) then v_pack_items else coalesce(round(r.packing_fee)::int, 0) end;
  v_delivery := food_delivery_charge(v_items + v_store, v_km);   -- by distance too from 5 km (update 082)
  v_platform := s.food_platform_fee;
  -- Update 102: a restaurant can have its own GST (e.g. 5%); otherwise the food GST in Admin → Food → Settings.
  v_gst := round((v_items + v_pack) * coalesce(r.gst_percent, s.food_gst_percent) / 100)::int;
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

grant execute on function public.place_food_order(uuid, jsonb, text, text, text, text, double precision, double precision, text, text, text, text, text) to authenticated;

notify pgrst, 'reload schema';
