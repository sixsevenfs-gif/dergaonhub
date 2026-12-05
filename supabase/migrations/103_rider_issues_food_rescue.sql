-- 103: rider issues done by the system, and Food Rescue.
--
-- 1. A report that can't be changed (delivery_events): every call the rider makes from the rider page, "Customer not
--    answering", a cancel code sent / confirmed, an order taken back, Food Rescue steps. With the time, the rider and
--    the phone's location when it gave one. Rows can only be added, never edited or deleted.
-- 2. Cancel at the door with the customer's code: the rider asks; the server makes a 4-digit code and sends it ONLY to
--    the customer (app notification + WhatsApp, by push-notify). The rider never sees it. The order is cancelled only
--    with the right code (10 minutes, 5 tries).
-- 3. Customer not answering: the rider taps it, the customer gets a notification, the owner a Telegram message and a
--    10-minute wait starts. Only after 10 minutes and at least 3 calls from the page can the rider take the order back
--    ("Customer not reachable"); the server checks both.
-- 4. Food Rescue: a food order cancelled after the food was made (confirmed or picked) is offered for 15 minutes at what
--    the restaurant was paid, delivery free, to customers near the rider: 2 km first, 5 km after 5 minutes, 8 km after
--    10 (by the place of their last order). Only phones whose app has the Food Rescue screen get it. The first to tap
--    "Get it now" gets a new order with the same rider; one rescue a day per number. Nobody in 15 minutes: the rider
--    may keep the food.
-- Run once in Supabase → SQL Editor, after 102. Safe to run again. Then deploy push-notify and telegram-notify.

/* ---------- 1. the report ---------- */

create table if not exists public.delivery_events (
  id bigserial primary key,
  at timestamptz not null default now(),
  kind text not null check (kind in ('grocery', 'food')),
  order_id uuid not null,
  order_number text not null default '',
  rider_id uuid,
  rider_name text not null default '',
  event text not null,
  note text not null default '',
  lat double precision,
  lng double precision
);
create index if not exists delivery_events_order on public.delivery_events (order_id, at);
create index if not exists delivery_events_at on public.delivery_events (at desc);
alter table public.delivery_events enable row level security;
revoke all on public.delivery_events from anon, authenticated;

-- Added only: no edit, no delete (not even by the owner's login).
create or replace function public.delivery_events_lock() returns trigger
language plpgsql as $$
begin
  raise exception 'The delivery report can''t be changed.';
end
$$;
drop trigger if exists delivery_events_no_change on public.delivery_events;
create trigger delivery_events_no_change before update or delete on public.delivery_events
  for each row execute function public.delivery_events_lock();

-- Writes one line, and tells the owner on Telegram for the important ones.
create or replace function public.delivery_log(p_kind text, p_order_id uuid, p_event text, p_note text, p_lat double precision, p_lng double precision)
returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
  v_no text;
begin
  v_no := case p_kind when 'grocery' then (select order_number from orders where id = p_order_id)
                      else (select order_number from food_orders where id = p_order_id) end;
  insert into delivery_events (kind, order_id, order_number, rider_id, rider_name, event, note, lat, lng)
  values (p_kind, p_order_id, coalesce(v_no, ''), auth.uid(),
          coalesce((select btrim(name) from riders where user_id = auth.uid()), case when is_admin() then 'Owner' else '' end),
          p_event, left(coalesce(p_note, ''), 300),
          case when p_lat between -90 and 90 then p_lat end, case when p_lng between -180 and 180 then p_lng end)
  returning id into v_id;
  if p_event in ('no_answer', 'cancel_code_sent', 'cancelled_by_customer', 'not_reachable', 'rescue_started', 'rescue_taken', 'rescue_expired') then
    perform net.http_post(
      url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/telegram-notify',
      body := jsonb_build_object('kind', 'delivery_event', 'event_id', v_id),
      headers := '{"Content-Type": "application/json"}'::jsonb);
  end if;
  return v_id;
exception when undefined_function or invalid_schema_name then
  return v_id;
end
$$;
revoke execute on function public.delivery_log(text, uuid, text, text, double precision, double precision) from public, anon, authenticated;

-- The rider may act on this order (grocery: theirs or open; food: theirs, open, or the desk). Raises otherwise.
create or replace function public.rider_may(p_kind text, p_order_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  f food_orders;
begin
  if not (is_staff() or is_desk()) then raise exception 'Delivery partners only.'; end if;
  if p_kind = 'grocery' then
    if not exists (select 1 from orders where id = p_order_id) then raise exception 'Order not found.'; end if;
    if not is_admin() then perform check_my_order(p_order_id); end if;
  elsif p_kind = 'food' then
    select * into f from food_orders where id = p_order_id;
    if f.id is null then raise exception 'Order not found.'; end if;
    if not (is_desk() or f.rider_id is null or f.rider_id = auth.uid()) then
      raise exception '% has this order.', coalesce(nullif(btrim(f.rider_name), ''), 'Another rider');
    end if;
  else
    raise exception 'Unknown order.';
  end if;
end
$$;
revoke execute on function public.rider_may(text, uuid) from public, anon, authenticated;

-- The rider page: a call to the customer (logged when the Call button is tapped), or "at the door".
create or replace function public.partner_event(p_kind text, p_order_id uuid, p_event text, p_lat double precision default null, p_lng double precision default null)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_event not in ('call', 'at_door', 'whatsapp') then raise exception 'Unknown step.'; end if;
  perform rider_may(p_kind, p_order_id);
  -- At most 60 lines per order, so the report stays readable.
  if (select count(*) from delivery_events where order_id = p_order_id) >= 60 then return; end if;
  perform delivery_log(p_kind, p_order_id, p_event, '', p_lat, p_lng);
end
$$;
revoke execute on function public.partner_event(text, uuid, text, double precision, double precision) from public, anon;
grant execute on function public.partner_event(text, uuid, text, double precision, double precision) to authenticated;

/* ---------- 2. cancel with the customer's code ---------- */

create table if not exists public.order_cancel_codes (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('grocery', 'food')),
  order_id uuid not null,
  reason text not null default '',
  rider_id uuid,
  code_plain text,                -- only until push-notify has sent it; then cleared
  code_hash text not null,
  tries int not null default 0,
  done boolean not null default false
);
create index if not exists order_cancel_codes_order on public.order_cancel_codes (order_id, created_at desc);
alter table public.order_cancel_codes enable row level security;
revoke all on public.order_cancel_codes from anon, authenticated;

create or replace function public.order_is_open(p_kind text, p_order_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case p_kind
    when 'grocery' then exists (select 1 from orders where id = p_order_id and status in ('placed', 'confirmed'))
    else exists (select 1 from food_orders where id = p_order_id and status in ('placed', 'confirmed', 'picked')) end
$$;

-- The rider asks: a code goes to the customer only.
create or replace function public.partner_cancel_start(p_kind text, p_order_id uuid, p_reason text,
  p_lat double precision default null, p_lng double precision default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_code text := lpad((floor(random() * 10000))::int::text, 4, '0');
  v_id uuid;
begin
  perform rider_may(p_kind, p_order_id);
  if not order_is_open(p_kind, p_order_id) then raise exception 'This order is already delivered or cancelled.'; end if;
  if (select count(*) from order_cancel_codes where order_id = p_order_id and created_at > now() - interval '1 hour') >= 3 then
    raise exception 'A code was sent 3 times already. Call the owner.';
  end if;
  update order_cancel_codes set done = true where order_id = p_order_id and not done;
  insert into order_cancel_codes (kind, order_id, reason, rider_id, code_plain, code_hash)
  values (p_kind, p_order_id, left(coalesce(btrim(p_reason), ''), 120), auth.uid(), v_code, md5(v_code || ':' || p_order_id::text))
  returning id into v_id;
  perform delivery_log(p_kind, p_order_id, 'cancel_code_sent', coalesce(btrim(p_reason), ''), p_lat, p_lng);
  perform net.http_post(
    url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/push-notify',
    body := jsonb_build_object('cancel_code', v_id),
    headers := '{"Content-Type": "application/json"}'::jsonb);
  return jsonb_build_object('sent', true, 'minutes', 10);
end
$$;
revoke execute on function public.partner_cancel_start(text, uuid, text, double precision, double precision) from public, anon;
grant execute on function public.partner_cancel_start(text, uuid, text, double precision, double precision) to authenticated;

-- The rider types the code the customer told them: the order is cancelled.
create or replace function public.partner_cancel_confirm(p_kind text, p_order_id uuid, p_code text,
  p_lat double precision default null, p_lng double precision default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c order_cancel_codes;
  f food_orders;
  v_rescue uuid;
begin
  perform rider_may(p_kind, p_order_id);
  select * into c from order_cancel_codes where order_id = p_order_id and kind = p_kind and not done
    order by created_at desc limit 1 for update;
  if c.id is null then raise exception 'Send the code to the customer first.'; end if;
  if c.created_at < now() - interval '10 minutes' then raise exception 'The code has expired. Send a new one.'; end if;
  if c.tries >= 5 then raise exception 'Too many wrong codes. Send a new one.'; end if;
  if md5(coalesce(btrim(p_code), '') || ':' || p_order_id::text) <> c.code_hash then
    update order_cancel_codes set tries = tries + 1 where id = c.id;
    raise exception 'Wrong code. Ask the customer again (% tries left).', 4 - c.tries;
  end if;
  if not order_is_open(p_kind, p_order_id) then raise exception 'This order is already delivered or cancelled.'; end if;
  update order_cancel_codes set done = true, code_plain = null where id = c.id;
  if p_kind = 'grocery' then
    update orders set status = 'cancelled', cancel_reason = 'Cancelled by customer at the door' ||
      case when c.reason <> '' then ': ' || c.reason else '' end, cancelled_by = auth.uid()
    where id = p_order_id;
  else
    select * into f from food_orders where id = p_order_id for update;
    update food_orders set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(),
      cancel_reason = 'Cancelled by customer' || case when c.reason <> '' then ': ' || c.reason else '' end
    where id = p_order_id;
  end if;
  perform delivery_log(p_kind, p_order_id, 'cancelled_by_customer', c.reason, p_lat, p_lng);
  -- Food already made: offer it as a Food Rescue.
  if p_kind = 'food' and f.status in ('confirmed', 'picked') then
    v_rescue := food_rescue_start(p_order_id, p_lat, p_lng);
  end if;
  return jsonb_build_object('cancelled', true, 'rescue', v_rescue);
end
$$;
revoke execute on function public.partner_cancel_confirm(text, uuid, text, double precision, double precision) from public, anon;
grant execute on function public.partner_cancel_confirm(text, uuid, text, double precision, double precision) to authenticated;

/* ---------- 3. customer not answering ---------- */

create or replace function public.partner_no_answer(p_kind text, p_order_id uuid,
  p_lat double precision default null, p_lng double precision default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_started timestamptz;
begin
  perform rider_may(p_kind, p_order_id);
  if not order_is_open(p_kind, p_order_id) then raise exception 'This order is already delivered or cancelled.'; end if;
  select min(at) into v_started from delivery_events where order_id = p_order_id and event = 'no_answer';
  if v_started is null then
    perform delivery_log(p_kind, p_order_id, 'no_answer', '', p_lat, p_lng);
    v_started := now();
    perform net.http_post(
      url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/push-notify',
      body := jsonb_build_object('door_call', jsonb_build_object('kind', p_kind, 'id', p_order_id)),
      headers := '{"Content-Type": "application/json"}'::jsonb);
  end if;
  return partner_issue_state(p_kind, p_order_id);
end
$$;
revoke execute on function public.partner_no_answer(text, uuid, double precision, double precision) from public, anon;
grant execute on function public.partner_no_answer(text, uuid, double precision, double precision) to authenticated;

-- Where an order's issue stands (for the rider page): the wait, calls made, whether it can be taken back, a code waiting.
create or replace function public.partner_issue_state(p_kind text, p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_started timestamptz;
  v_calls int;
begin
  select min(at) into v_started from delivery_events where order_id = p_order_id and event = 'no_answer';
  select count(*) into v_calls from delivery_events where order_id = p_order_id and event = 'call';
  return jsonb_build_object(
    'no_answer_at', v_started,
    'calls', v_calls,
    'wait_left', case when v_started is null then null else greatest(0, ceil(extract(epoch from (v_started + interval '10 minutes' - now()))))::int end,
    'can_take_back', v_started is not null and v_started <= now() - interval '10 minutes' and v_calls >= 3,
    'code_waiting', exists (select 1 from order_cancel_codes where order_id = p_order_id and not done and created_at > now() - interval '10 minutes'));
end
$$;
revoke execute on function public.partner_issue_state(text, uuid) from public, anon;
grant execute on function public.partner_issue_state(text, uuid) to authenticated;

-- After 10 minutes and 3 calls: the order goes back ("Customer not reachable").
create or replace function public.partner_not_reachable(p_kind text, p_order_id uuid,
  p_lat double precision default null, p_lng double precision default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  st jsonb;
  o orders;
  f food_orders;
  v_rescue uuid;
begin
  perform rider_may(p_kind, p_order_id);
  if not order_is_open(p_kind, p_order_id) then raise exception 'This order is already delivered or cancelled.'; end if;
  st := partner_issue_state(p_kind, p_order_id);
  if st ->> 'no_answer_at' is null then raise exception 'Tap "Customer not answering" first.'; end if;
  if not (st ->> 'can_take_back')::boolean then
    raise exception 'Wait the full 10 minutes and call at least 3 times (calls so far: %).', st ->> 'calls';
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

/* ---------- 4. Food Rescue ---------- */

create table if not exists public.food_rescues (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '15 minutes',
  food_order_id uuid not null unique references public.food_orders on delete cascade,
  restaurant_id uuid,
  restaurant_name text not null default '',
  rider_id uuid,
  lat double precision not null,
  lng double precision not null,
  price int not null check (price >= 0),
  was_price int not null default 0,
  items jsonb not null default '[]'::jsonb,
  status text not null default 'open' check (status in ('open', 'taken', 'expired')),
  wave int not null default 0,
  taken_at timestamptz,
  taken_order_id uuid,
  taken_phone text not null default ''
);
create index if not exists food_rescues_open on public.food_rescues (status, expires_at);
alter table public.food_rescues enable row level security;
revoke all on public.food_rescues from anon, authenticated;

-- Who was told about which rescue (each phone once).
create table if not exists public.food_rescue_sent (
  rescue_id uuid not null references public.food_rescues on delete cascade,
  phone text not null,
  at timestamptz not null default now(),
  primary key (rescue_id, phone)
);
alter table public.food_rescue_sent enable row level security;
revoke all on public.food_rescue_sent from anon, authenticated;

-- Apps that have the Food Rescue screen say so (their push token gets 'rescue'); only those are told.
alter table public.device_tokens add column if not exists caps text[] not null default '{}';
create or replace function public.device_add_cap(p_token text, p_cap text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_cap not in ('rescue') then return; end if;
  update device_tokens set caps = array(select distinct unnest(caps || p_cap)) where token = p_token;
end
$$;
revoke execute on function public.device_add_cap(text, text) from public;
grant execute on function public.device_add_cap(text, text) to anon, authenticated;

create or replace function public.km_between(a_lat double precision, a_lng double precision, b_lat double precision, b_lng double precision)
returns double precision language sql immutable as $$
  select 6371 * 2 * asin(sqrt(power(sin(radians(b_lat - a_lat) / 2), 2)
    + cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2)))
$$;

-- Starts a rescue for a cancelled food order that was already made. The place: the rider's phone, else the customer's
-- door (picked up), else the restaurant. The price: what the restaurant is paid, rounded up.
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
revoke execute on function public.food_rescue_start(uuid, double precision, double precision) from public, anon, authenticated;

-- Every minute (and when one starts): the next wave of notifications, and rescues whose 15 minutes are over.
create or replace function public.food_rescue_tick() returns int
language plpgsql security definer set search_path = public as $$
declare
  x food_rescues;
  v_wave int;
  n int := 0;
begin
  for x in select * from food_rescues where status = 'open' for update skip locked loop
    if x.expires_at <= now() then
      update food_rescues set status = 'expired' where id = x.id;
      insert into delivery_events (kind, order_id, order_number, rider_id, rider_name, event, note)
      select 'food', x.food_order_id, f.order_number, x.rider_id, coalesce(f.rider_name, ''), 'rescue_expired', 'The rider may keep the food'
        from food_orders f where f.id = x.food_order_id;
      perform net.http_post(
        url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/telegram-notify',
        body := jsonb_build_object('kind', 'delivery_event', 'event_id', currval('delivery_events_id_seq')),
        headers := '{"Content-Type": "application/json"}'::jsonb);
      continue;
    end if;
    v_wave := case when now() < x.created_at + interval '5 minutes' then 1 when now() < x.created_at + interval '10 minutes' then 2 else 3 end;
    if v_wave > x.wave then
      update food_rescues set wave = v_wave where id = x.id;
      perform net.http_post(
        url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/push-notify',
        body := jsonb_build_object('rescue', x.id, 'wave', v_wave),
        headers := '{"Content-Type": "application/json"}'::jsonb);
      n := n + 1;
    end if;
  end loop;
  return n;
exception when undefined_function or invalid_schema_name then
  return n;
end
$$;
revoke execute on function public.food_rescue_tick() from public, anon, authenticated;

-- The timer: every minute (pg_cron, as update 078).
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'jholzo-food-rescue';
    perform cron.schedule('jholzo-food-rescue', '* * * * *', 'select public.food_rescue_tick()');
  end if;
exception when others then null;
end $$;

-- push-notify: the phones (with the rescue screen) for this wave, each told once. 2 / 5 / 8 km from the rescue, by the
-- place of their last order; never riders or the team; only verified numbers.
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
revoke execute on function public.food_rescue_targets(uuid, double precision) from public, anon, authenticated;
grant execute on function public.food_rescue_targets(uuid, double precision) to service_role;

-- The customer app's Food Rescue screen.
create or replace function public.food_rescue_get(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  x food_rescues;
begin
  select * into x from food_rescues where id = p_id;
  if x.id is null then return null; end if;
  return jsonb_build_object('id', x.id, 'restaurant', x.restaurant_name, 'price', x.price, 'was_price', x.was_price,
    'items', x.items, 'status', case when x.status = 'open' and x.expires_at <= now() then 'expired' else x.status end,
    'seconds_left', greatest(0, floor(extract(epoch from (x.expires_at - now()))))::int,
    'max_km', 8, 'lat', x.lat, 'lng', x.lng,
    'mine', x.status = 'taken' and x.taken_phone in (select phone from verified_phones where user_id = auth.uid()),
    'order_number', case when x.status = 'taken' and x.taken_phone in (select phone from verified_phones where user_id = auth.uid())
                         then (select order_number from food_orders where id = x.taken_order_id) end);
end
$$;
revoke execute on function public.food_rescue_get(uuid) from public;
grant execute on function public.food_rescue_get(uuid) to anon, authenticated;

-- "Get it now": the first one gets it, as a new food order with the same rider, delivery free.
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
revoke execute on function public.food_rescue_claim(uuid, text, text, text, text, double precision, double precision, text) from public, anon;
grant execute on function public.food_rescue_claim(uuid, text, text, text, text, double precision, double precision, text) to authenticated;

-- The rider page: this rider's rescues today (the timer, who took it, or "keep the food").
create or replace function public.partner_rescues() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_staff() or is_desk()) then raise exception 'Delivery partners only.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'food_order_id', x.food_order_id, 'order_number', f.order_number, 'restaurant', x.restaurant_name,
      'price', x.price, 'was_price', x.was_price, 'items', x.items,
      'status', case when x.status = 'open' and x.expires_at <= now() then 'expired' else x.status end,
      'wave', x.wave, 'km', case x.wave when 1 then 2 when 2 then 5 else 8 end,
      'seconds_left', greatest(0, floor(extract(epoch from (x.expires_at - now()))))::int,
      'told', (select count(*) from food_rescue_sent s where s.rescue_id = x.id),
      'taken_order', (select order_number from food_orders where id = x.taken_order_id)) order by x.created_at desc), '[]')
    from food_rescues x join food_orders f on f.id = x.food_order_id
    where x.created_at > now() - interval '12 hours' and (is_desk() or is_admin() or x.rider_id = auth.uid()));
end
$$;
revoke execute on function public.partner_rescues() from public, anon;
grant execute on function public.partner_rescues() to authenticated;

-- Admin → Support → Rider issues: the report, newest orders first.
create or replace function public.admin_delivery_report(p_days int default 7) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_admin() or is_desk()) then raise exception 'Not allowed.'; end if;
  return (select coalesce(jsonb_agg(g.j order by g.last desc), '[]') from (
    select max(e.at) as last, jsonb_build_object('order_id', e.order_id, 'kind', min(e.kind), 'order_number', max(e.order_number),
      'events', jsonb_agg(jsonb_build_object('at', e.at, 'event', e.event, 'rider', e.rider_name, 'note', e.note,
                 'lat', e.lat, 'lng', e.lng) order by e.at)) as j
    from delivery_events e
    where e.at > now() - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 60))
    group by e.order_id) g);
end
$$;
revoke execute on function public.admin_delivery_report(int) from public, anon;
grant execute on function public.admin_delivery_report(int) to authenticated;

-- push-notify / telegram-notify read these with the service key.
grant select, update on public.order_cancel_codes to service_role;
grant select on public.delivery_events, public.food_rescues to service_role;

notify pgrst, 'reload schema';
