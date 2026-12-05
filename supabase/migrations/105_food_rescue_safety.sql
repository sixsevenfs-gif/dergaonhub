-- 105: Food Rescue safety.
-- 1. The customer who cancelled can't buy the same food back cheap: not from their login or number, and not from
--    another number at the same address (within 200 m of the cancelled order's pin). Those phones aren't notified either.
-- 2. A Food Rescue order (coupon RESCUE) that is cancelled again is not offered again.
-- 3. "Customer not reachable" (take the order back) now needs the rider's location, within 1 km of the customer's pin,
--    so a rider can't take an order back from somewhere else and keep the food.
-- (push-notify, same day: a Food Rescue notification that can't reach a phone within the 15 minutes is dropped.)
-- Run once in Supabase → SQL Editor, after 104. Safe to run again.

create or replace function public.partner_not_reachable(p_kind text, p_order_id uuid,
  p_lat double precision default null, p_lng double precision default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  st jsonb;
  o orders;
  f food_orders;
  v_rescue uuid;
  v_km double precision;
begin
  perform rider_may(p_kind, p_order_id);
  if not order_is_open(p_kind, p_order_id) then raise exception 'This order is already delivered or cancelled.'; end if;
  st := partner_issue_state(p_kind, p_order_id);
  if st ->> 'no_answer_at' is null then raise exception 'Tap "Customer not answering" first.'; end if;
  if not (st ->> 'can_take_back')::boolean then
    raise exception 'Wait the full 10 minutes and call at least 3 times (calls so far: %).', st ->> 'calls';
  end if;
  -- 105: the rider must be at the customer's place (within 1 km of the pin) to take the order back.
  if p_lat is null or p_lng is null or not (p_lat between -90 and 90) or not (p_lng between -180 and 180) then
    raise exception 'Turn on location for this page, so we can see you are at the customer''s place. Or call the Jholzo team.';
  end if;
  if p_kind = 'grocery' then
    select km_between(p_lat, p_lng, lat, lng) into v_km from orders where id = p_order_id and lat is not null;
  else
    select km_between(p_lat, p_lng, lat, lng) into v_km from food_orders where id = p_order_id and lat is not null;
  end if;
  if v_km > 1 then
    raise exception 'You are % km from the customer''s location. Go to the address first, then try again.', round(v_km::numeric, 1);
  end if;
  if p_kind = 'grocery' then
    update orders set status = 'cancelled', cancel_reason = 'Customer not reachable', cancelled_by = auth.uid()
    where id = p_order_id returning * into o;
    update customers set no_show_count = no_show_count + 1 where id = o.customer_id;
  else
    select * into f from food_orders where id = p_order_id for update;
    update food_orders set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(),
      cancel_reason = 'Customer not reachable' where id = p_order_id;
  end if;
  perform delivery_log(p_kind, p_order_id, 'not_reachable', (st ->> 'calls') || ' calls', p_lat, p_lng);
  if p_kind = 'food' and f.status in ('confirmed', 'picked') then
    v_rescue := food_rescue_start(p_order_id, p_lat, p_lng);
  end if;
  return jsonb_build_object('cancelled', true, 'rescue', v_rescue);
end
$$;
revoke execute on function public.partner_not_reachable(text, uuid, double precision, double precision) from public, anon;
grant execute on function public.partner_not_reachable(text, uuid, double precision, double precision) to authenticated;

create or replace function public.food_rescue_start(p_food_order uuid, p_lat double precision, p_lng double precision) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  f food_orders;
  r food_restaurants;
  v_lat double precision;
  v_lng double precision;
  v_id uuid;
begin
  select * into f from food_orders where id = p_food_order;
  if f.id is null then return null; end if;
  -- 105: a Food Rescue order is never rescued a second time.
  if f.coupon_code = 'RESCUE' then return null; end if;
  select * into r from food_restaurants where id = f.restaurant_id;
  v_lat := coalesce(case when p_lat between -90 and 90 then p_lat end, case when f.picked_at is not null then f.lat end, r.lat, f.lat);
  v_lng := coalesce(case when p_lng between -180 and 180 then p_lng end, case when f.picked_at is not null then f.lng end, r.lng, f.lng);
  if v_lat is null or v_lng is null then return null; end if;
  insert into food_rescues (food_order_id, restaurant_id, restaurant_name, rider_id, lat, lng, price, was_price, items)
  values (f.id, f.restaurant_id, f.restaurant_name, coalesce(f.rider_id, auth.uid()), v_lat, v_lng,
          greatest(1, ceil(coalesce(nullif(f.menu_total, 0), f.items_total))::int),
          (f.items_total + f.packing_fee + f.gst)::int,
          (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'variant', i.variant, 'qty', i.qty, 'diet', i.diet) order by i.name), '[]')
             from food_order_items i where i.order_id = f.id and not coalesce(i.from_store, false)))
  on conflict (food_order_id) do nothing
  returning id into v_id;
  if v_id is null then return null; end if;
  perform delivery_log('food', f.id, 'rescue_started', '', v_lat, v_lng);
  perform food_rescue_tick();
  return v_id;
end
$$;

create or replace function public.food_rescue_targets(p_id uuid, p_km double precision)
returns table (phone text, token text, platform text, env text)
language plpgsql security definer set search_path = public as $$
declare
  x food_rescues;
begin
  select * into x from food_rescues where id = p_id;
  if x.id is null or x.status <> 'open' then return; end if;
  return query
  with last_place as (
    select distinct on (p.phone) p.phone, p.lat, p.lng from (
      select customer_phone as phone, lat, lng, created_at from orders where lat is not null and customer_phone <> ''
      union all
      select customer_phone, lat, lng, created_at from food_orders where lat is not null and customer_phone <> ''
    ) p order by p.phone, p.created_at desc
  ), near as (
    select lp.phone from last_place lp
    where km_between(x.lat, x.lng, lp.lat, lp.lng) <= p_km
      and lp.phone not in (select r.phone from riders r where r.phone <> '')
      and lp.phone not in (select s.phone from food_rescue_sent s where s.rescue_id = p_id)
      and lp.phone <> (select customer_phone from food_orders where id = x.food_order_id)
      -- 105: nobody whose last order was at the cancelled order's address (the same house).
      and not exists (select 1 from food_orders o where o.id = x.food_order_id and o.lat is not null
                      and km_between(o.lat, o.lng, lp.lat, lp.lng) < 0.2)
  ), ins as (
    insert into food_rescue_sent (rescue_id, phone)
    select p_id, n.phone from near n
    where exists (select 1 from device_tokens d where d.phone = n.phone and 'rescue' = any(d.caps) and d.app = 'customer')
    on conflict do nothing
    returning food_rescue_sent.phone
  )
  select d.phone, d.token, d.platform, d.env from device_tokens d join ins on ins.phone = d.phone
  where 'rescue' = any(d.caps) and d.app = 'customer';
end
$$;

create or replace function public.food_rescue_claim(p_id uuid, p_name text, p_phone text, p_address text, p_area text,
  p_lat double precision, p_lng double precision, p_payment text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  x food_rescues;
  f food_orders;
  v_order food_orders;
  v_km double precision;
begin
  if auth.uid() is null then raise exception 'Please log in first.'; end if;
  if coalesce(p_phone, '') !~ '^[6-9][0-9]{9}$' then raise exception 'Enter a valid 10-digit mobile number.'; end if;
  if not exists (select 1 from verified_phones where user_id = auth.uid() and phone = p_phone) then
    raise exception 'Please verify your number first (log in again).';
  end if;
  if exists (select 1 from riders where phone = p_phone) then raise exception 'Team numbers can''t take a Food Rescue.'; end if;
  if coalesce(btrim(p_address), '') = '' then raise exception 'Write your house number or landmark.'; end if;
  if p_lat is null or p_lng is null then raise exception 'Set your location on the map first.'; end if;
  if p_payment not in ('cash', 'upi') then raise exception 'Choose cash or UPI.'; end if;
  select * into x from food_rescues where id = p_id for update;
  if x.id is null then raise exception 'This Food Rescue is not available.'; end if;
  if x.status = 'taken' then raise exception 'Someone just got it. Watch out for the next one!'; end if;
  if x.status <> 'open' or x.expires_at <= now() then raise exception 'This Food Rescue has ended.'; end if;
  v_km := km_between(x.lat, x.lng, p_lat, p_lng);
  if v_km > 8 then raise exception 'You are % km away; Food Rescue goes up to 8 km.', round(v_km::numeric, 1); end if;
  if exists (select 1 from food_rescues where taken_phone = p_phone and taken_at > now() - interval '1 day') then
    raise exception 'One Food Rescue a day per number. Try again tomorrow!';
  end if;
  select * into f from food_orders where id = x.food_order_id;
  -- 105: the customer who cancelled can't buy it back cheap, from their own login, number or address.
  if f.placed_by = auth.uid() or f.customer_phone = p_phone then
    raise exception 'This Food Rescue is from your own order, so it can''t be taken.';
  end if;
  if f.lat is not null and km_between(f.lat, f.lng, p_lat, p_lng) < 0.2 then
    raise exception 'This Food Rescue is from an order at your address, so it can''t be taken.';
  end if;

  insert into food_orders (placed_by, restaurant_id, restaurant_name, restaurant_address, customer_name, customer_phone,
    address, area, lat, lng, distance_km, note, status, payment_method, items_total, menu_total, packing_fee, delivery_fee,
    platform_fee, gst, total, deal_type, deal_value, coupon_code, discount, confirmed_at, picked_at)
  values (auth.uid(), f.restaurant_id, f.restaurant_name, f.restaurant_address, left(btrim(coalesce(p_name, '')), 60), p_phone,
    left(btrim(p_address), 200), left(coalesce(p_area, ''), 80), p_lat, p_lng, round(v_km::numeric, 1),
    'Food Rescue from ' || f.order_number, 'picked', p_payment, f.items_total, 0, 0, 0,
    0, 0, x.price, f.deal_type, f.deal_value, 'RESCUE', greatest(0, f.items_total - x.price), now(), now())
  returning * into v_order;
  insert into food_order_items (order_id, menu_item_id, product_id, from_store, name, variant, diet, qty, price, menu_price, line_total)
  select v_order.id, i.menu_item_id, null, false, i.name, i.variant, i.diet, i.qty, i.price, 0, i.line_total
    from food_order_items i where i.order_id = f.id and not coalesce(i.from_store, false);
  if f.rider_id is not null then perform food_set_rider(v_order.id, f.rider_id); end if;
  update food_rescues set status = 'taken', taken_at = now(), taken_order_id = v_order.id, taken_phone = p_phone where id = x.id;
  insert into delivery_events (kind, order_id, order_number, rider_id, rider_name, event, note, lat, lng)
  values ('food', f.id, f.order_number, f.rider_id, coalesce(f.rider_name, ''), 'rescue_taken',
          'New order ' || v_order.order_number || ' · ₹' || x.price || ' · ' || round(v_km::numeric, 1) || ' km', p_lat, p_lng);
  perform net.http_post(
    url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/telegram-notify',
    body := jsonb_build_object('kind', 'delivery_event', 'event_id', currval('delivery_events_id_seq')),
    headers := '{"Content-Type": "application/json"}'::jsonb);
  return jsonb_build_object('order_number', v_order.order_number, 'total', x.price);
exception when undefined_function or invalid_schema_name then
  return jsonb_build_object('order_number', v_order.order_number, 'total', x.price);
end
$$;

notify pgrst, 'reload schema';
