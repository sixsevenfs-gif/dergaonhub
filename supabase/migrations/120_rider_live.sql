-- 120: riders go online, share their location while working, and customers watch the rider on a map.
-- • The Jholzo Partner iPhone app has a Go online / Go offline switch (partner_set_online). Riders who never used it
--   (the Android Partner app, the /partner page) count as always available, exactly as before.
-- • New orders ring only available riders (online, or not using the new app); when nobody is available, everyone
--   rings as before, so no order is missed (partner_alerts + push-notify).
-- • While online the app sends its location (partner_location) every 10–60 s. The last fix is on riders.last_*, the
--   trail in rider_locations (kept 7 days).
-- • order_tracking(kind, id): for the customer of that order only. The rider's position is shown only from pickup
--   ("on the way") until delivered; before that only the stage. Each look stamps watched_at on the order; the first
--   time, the rider gets one gentle push ("Customer is watching… ride safe"), never when riding fast.
-- • iPhone Partner app pushes: save_partner_token_ios; untaken food orders ring the iPhones again every 90 s, 4 times.
-- • ops_events: one log of what riders and restaurants did (online, offline, took, picked, delivered, opened,
--   closed, accepted…), read in Admin → Delivery (update 121).
-- Run once in Supabase → SQL Editor, after 119. Then deploy push-notify. Safe to run again.

alter table public.riders
  add column if not exists uses_app boolean not null default false,
  add column if not exists online boolean not null default false,
  add column if not exists online_at timestamptz,
  add column if not exists last_seen timestamptz,
  add column if not exists last_lat double precision,
  add column if not exists last_lng double precision,
  add column if not exists last_accuracy real,
  add column if not exists last_speed real,          -- metres per second
  add column if not exists last_heading real,
  add column if not exists last_battery real,        -- 0..1
  add column if not exists last_fix_at timestamptz,
  add column if not exists app_version text not null default '';

alter table public.orders add column if not exists watched_at timestamptz, add column if not exists watch_nudged_at timestamptz;
alter table public.food_orders add column if not exists watched_at timestamptz, add column if not exists watch_nudged_at timestamptz;

create table if not exists public.rider_locations (
  id bigint generated always as identity primary key,
  rider_id uuid not null references auth.users on delete cascade,
  at timestamptz not null default now(),
  lat double precision not null,
  lng double precision not null,
  accuracy real,
  speed real,
  order_kind text not null default '',
  order_id uuid
);
create index if not exists rider_locations_rider on public.rider_locations (rider_id, at desc);
alter table public.rider_locations enable row level security;
revoke all on public.rider_locations from anon, authenticated;

create table if not exists public.ops_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  who_kind text not null check (who_kind in ('rider', 'restaurant', 'owner', 'system')),
  who_id uuid,                                      -- rider user_id or restaurant id
  kind text not null,
  order_kind text not null default '',
  order_id uuid,
  note text not null default '',
  lat double precision,
  lng double precision
);
create index if not exists ops_events_at on public.ops_events (at desc);
create index if not exists ops_events_who on public.ops_events (who_kind, who_id, at desc);
alter table public.ops_events enable row level security;
revoke all on public.ops_events from anon, authenticated;

create or replace function public.ops_log(p_who_kind text, p_who uuid, p_kind text, p_order_kind text default '',
  p_order uuid default null, p_note text default '', p_lat double precision default null, p_lng double precision default null)
returns void language sql security definer set search_path = public as $$
  insert into ops_events (who_kind, who_id, kind, order_kind, order_id, note, lat, lng)
  values (p_who_kind, p_who, left(p_kind, 30), coalesce(p_order_kind, ''), p_order, left(coalesce(p_note, ''), 300), p_lat, p_lng)
$$;
revoke all on function public.ops_log(text, uuid, text, text, uuid, text, double precision, double precision) from public, anon, authenticated;

/* ---------- who is available ---------- */

create or replace function public.rider_available(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from riders where user_id = p_user and active and role = 'rider' and (not uses_app or online))
$$;
create or replace function public.any_rider_available() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from riders where active and role = 'rider' and (not uses_app or online))
$$;
revoke all on function public.rider_available(uuid), public.any_rider_available() from public, anon;
grant execute on function public.rider_available(uuid), public.any_rider_available() to authenticated, service_role;

-- Does this rider get a ring for an order nobody has? Available riders do; when nobody is available, everyone.
create or replace function public.rider_rings_for_free_orders(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select rider_available(p_user) or not any_rider_available()
$$;
revoke all on function public.rider_rings_for_free_orders(uuid) from public, anon;
grant execute on function public.rider_rings_for_free_orders(uuid) to authenticated, service_role;

/* ---------- the rider: online, location, phone token ---------- */

-- The rider's open orders right now (for the trail and the "customer is watching" chip).
create or replace function public.rider_open_orders(p_user uuid) returns table (kind text, id uuid, watched_at timestamptz, picked boolean)
language sql stable security definer set search_path = public as $$
  select 'food', f.id, f.watched_at, f.status = 'picked' from food_orders f
   where f.rider_id = p_user and f.status in ('placed', 'confirmed', 'picked') and f.created_at > now() - interval '20 hours'
  union all
  select 'grocery', o.id, o.watched_at, coalesce(o.dispatch, '') <> '' from orders o
   where o.rider_id = p_user and o.status = 'confirmed' and o.delivery_date >= (now() at time zone 'Asia/Kolkata')::date - 1
$$;
revoke all on function public.rider_open_orders(uuid) from public, anon, authenticated;

create or replace function public.partner_set_online(p_online boolean, p_version text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r riders;
begin
  select * into r from riders where user_id = auth.uid() and active and role = 'rider' for update;
  if not found then raise exception 'Riders only. Is your sign-up approved?'; end if;
  if coalesce(p_online, false) then
    update riders set uses_app = true, online = true, online_at = case when online then online_at else now() end,
      last_seen = now(), app_version = left(coalesce(nullif(p_version, ''), app_version), 20) where user_id = r.user_id;
    if not r.online then perform ops_log('rider', r.user_id, 'online'); end if;
  else
    update riders set uses_app = true, online = false, last_seen = now() where user_id = r.user_id;
    if r.online then perform ops_log('rider', r.user_id, 'offline'); end if;
  end if;
  return jsonb_build_object('online', coalesce(p_online, false),
    'open_orders', (select count(*) from rider_open_orders(r.user_id)));
end
$$;

-- One location fix from the app. Kept only while online or on an order; at most one trail row every 8 seconds.
-- Answers which of the rider's orders a customer is watching right now (the app shows a chip).
create or replace function public.partner_location(p_lat double precision, p_lng double precision, p_accuracy real default null,
  p_speed real default null, p_heading real default null, p_battery real default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r riders;
  v_open record;
  v_last timestamptz;
begin
  select * into r from riders where user_id = auth.uid() and active and role = 'rider';
  if not found then raise exception 'Riders only.'; end if;
  if p_lat is null or p_lng is null or p_lat not between 6 and 37 or p_lng not between 68 and 98 then
    raise exception 'Location looks wrong.';
  end if;
  select * into v_open from rider_open_orders(r.user_id) order by picked desc limit 1;
  if not r.online and v_open.id is null then
    return jsonb_build_object('kept', false, 'online', false, 'watched', '[]'::jsonb);
  end if;
  update riders set last_lat = p_lat, last_lng = p_lng, last_accuracy = p_accuracy, last_speed = greatest(p_speed, 0),
    last_heading = p_heading, last_battery = case when p_battery between 0 and 1 then p_battery else last_battery end,
    last_fix_at = now(), last_seen = now(), uses_app = true
  where user_id = r.user_id;
  select max(at) into v_last from rider_locations where rider_id = r.user_id and at > now() - interval '1 minute';
  if v_last is null or v_last < now() - interval '8 seconds' then
    insert into rider_locations (rider_id, lat, lng, accuracy, speed, order_kind, order_id)
    values (r.user_id, p_lat, p_lng, p_accuracy, greatest(p_speed, 0), coalesce(v_open.kind, ''), v_open.id);
  end if;
  return jsonb_build_object('kept', true, 'online', r.online,
    'watched', (select coalesce(jsonb_agg(jsonb_build_object('kind', x.kind, 'id', x.id)), '[]')
                from rider_open_orders(r.user_id) x where x.watched_at > now() - interval '2 minutes'));
end
$$;

-- The iPhone Partner app's push token (app 'partner', platform ios). Android keeps save_partner_token (update 083).
create or replace function public.save_partner_token_ios(p_token text, p_env text default 'prod', p_app_version text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_staff() then raise exception 'Riders only.'; end if;
  if coalesce(length(p_token), 0) not between 20 and 4096 or p_token ~ '\s' then raise exception 'Bad token.'; end if;
  insert into device_tokens (token, phone, user_id, platform, env, app_version, app, updated_at)
  values (p_token, '', auth.uid(), 'ios', case when p_env = 'dev' then 'dev' else 'prod' end, left(coalesce(p_app_version, ''), 20), 'partner', now())
  on conflict (token) do update set phone = '', user_id = excluded.user_id, platform = 'ios', env = excluded.env,
    app_version = excluded.app_version, app = 'partner', updated_at = now();
end
$$;

create or replace function public.partner_forget_token(p_token text) returns void
language sql security definer set search_path = public as $$
  delete from device_tokens where token = p_token and app = 'partner' and user_id = auth.uid()
$$;

-- Home screen of the iPhone app: who I am, online, today's numbers.
create or replace function public.partner_home() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r riders;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_from timestamptz := (v_today::timestamp at time zone 'Asia/Kolkata');
  v_secs int := 0;
begin
  select * into r from riders where user_id = auth.uid() and active;
  if not found then raise exception 'Riders only.'; end if;
  -- Time online today: from each "online" to the next "offline" (or now while still online).
  select coalesce(sum(extract(epoch from (coalesce(e.next_at, case when r.online then now() end, e.at) - greatest(e.at, v_from))))::int, 0)
  into v_secs
  from (select at, kind, lead(at) over (order by at) next_at, lead(kind) over (order by at) next_kind
        from ops_events where who_kind = 'rider' and who_id = r.user_id and kind in ('online', 'offline') and at > v_from - interval '1 day') e
  where e.kind = 'online' and coalesce(e.next_at, now()) > v_from;
  return jsonb_build_object('id', r.user_id, 'name', r.name, 'phone', r.phone, 'photo', r.photo, 'role', r.role,
    'online', r.online, 'online_at', r.online_at, 'online_seconds_today', greatest(v_secs, 0), 'joined_at', r.joined_at,
    'emergency_name', r.emergency_name, 'emergency_phone', r.emergency_phone,
    'delivered_today', (select count(*) from food_orders f where f.rider_id = r.user_id and f.status = 'delivered' and f.delivered_at >= v_from)
                     + (select count(*) from orders o where o.rider_id = r.user_id and o.status = 'completed' and o.completed_at >= v_from),
    'km_today', (select round(coalesce(sum(km_between(a.lat, a.lng, a.plat, a.plng)), 0)::numeric, 1) from (
                   select lat, lng, lag(lat) over (order by at) plat, lag(lng) over (order by at) plng
                   from rider_locations where rider_id = r.user_id and at >= v_from) a where a.plat is not null
                   and km_between(a.lat, a.lng, a.plat, a.plng) < 2),
    'open_orders', (select count(*) from rider_open_orders(r.user_id)),
    'others_online', (select count(*) from riders x where x.active and x.role = 'rider' and x.online and x.user_id <> r.user_id));
end
$$;

revoke all on function public.partner_set_online(boolean, text), public.partner_location(double precision, double precision, real, real, real, real),
  public.save_partner_token_ios(text, text, text), public.partner_forget_token(text), public.partner_home() from public, anon;
grant execute on function public.partner_set_online(boolean, text), public.partner_location(double precision, double precision, real, real, real, real),
  public.save_partner_token_ios(text, text, text), public.partner_forget_token(text), public.partner_home() to authenticated;

/* ---------- rings: only available riders (as update 115 otherwise) ---------- */

create or replace function public.partner_alerts() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_admin boolean := is_admin();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_rest uuid;
  v_free boolean;
begin
  if not is_staff() then
    v_rest := my_restaurant_id();
    if v_rest is null then raise exception 'Delivery partners only.'; end if;
    perform restaurant_seen();
    return (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', f.id, 'no', f.order_number, 'name', '', 'area', '',
        'date', (f.created_at at time zone 'Asia/Kolkata')::date, 'status', f.status, 'kind', 'food', 'role', 'restaurant',
        'restaurant', f.restaurant_name, 'total', round(coalesce(f.restaurant_bill, f.menu_total))::int, 'payment', 'cash',
        'items', (select coalesce(sum(i.qty), 0) from food_order_items i where i.order_id = f.id and not coalesce(i.from_store, false)),
        'taken', f.restaurant_status <> '', 'mine', f.restaurant_status in ('accepted', 'ready'), 'rider_name', f.rider_name,
        'leave_at', null) order by f.created_at), '[]')
      from food_orders f
      where f.restaurant_id = v_rest and f.created_at > now() - interval '20 hours'
        and f.status in ('placed', 'confirmed') and food_customer_confirmed(f.id, f.status)
    );
  end if;
  update riders set last_seen = now() where user_id = auth.uid();
  v_free := v_admin or rider_rings_for_free_orders(auth.uid());
  return (
    select coalesce(jsonb_agg(x.j order by x.t), '[]') from (
      select o.created_at as t, jsonb_build_object(
        'id', o.id, 'no', o.order_number, 'name', o.customer_name, 'area', o.area, 'date', o.delivery_date, 'status', o.status,
        'kind', 'grocery') as j
      from orders o
      where o.delivery_date >= v_today
        and ((v_admin and o.status in ('placed', 'confirmed'))
             or (o.status = 'confirmed' and (o.rider_id = auth.uid() or (v_free and o.rider_id is null and coalesce(o.dispatch, '') = ''))))
      union all
      select f.created_at, jsonb_build_object(
        'id', f.id, 'no', f.order_number, 'name', f.customer_name, 'area', f.area,
        'date', (f.created_at at time zone 'Asia/Kolkata')::date, 'status', f.status, 'kind', 'food',
        'restaurant', f.restaurant_name, 'total', f.total, 'payment', f.payment_method,
        'items', (select coalesce(sum(i.qty), 0) from food_order_items i where i.order_id = f.id),
        'taken', f.rider_id is not null, 'mine', coalesce(f.rider_id = auth.uid(), false), 'rider_name', f.rider_name,
        'leave_at', f.leave_at)
      from food_orders f
      where f.created_at > now() - interval '20 hours'
        and f.status in ('placed', 'confirmed')
        and (v_admin or f.rider_id = auth.uid() or (f.rider_id is null and v_free))
    ) x
  );
end
$$;

-- Untaken food orders ring the iPhone Partner apps again (Android repeats by itself): every 90 s, up to 4 rings.
create table if not exists public.rider_rings (
  order_id uuid primary key references public.food_orders on delete cascade,
  rings int not null default 1,
  rang_at timestamptz not null default now()
);
alter table public.rider_rings enable row level security;
revoke all on public.rider_rings from anon, authenticated;

create or replace function public.rider_ring_tick() returns void
language plpgsql security definer set search_path = public as $$
declare
  f record;
begin
  for f in
    select o.id, coalesce(r.rings, 1) as rings from food_orders o left join rider_rings r on r.order_id = o.id
    where o.status in ('placed', 'confirmed') and o.rider_id is null and o.created_at > now() - interval '40 minutes'
      and coalesce(r.rings, 1) < 4 and coalesce(r.rang_at, o.created_at) < now() - interval '85 seconds'
  loop
    insert into rider_rings (order_id, rings, rang_at) values (f.id, f.rings + 1, now())
    on conflict (order_id) do update set rings = excluded.rings, rang_at = now();
    begin
      perform net.http_post(
        url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/push-notify',
        body := jsonb_build_object('partner', 'food_orders', 'id', f.id, 'event', 'again', 'ring', f.rings + 1),
        headers := '{"Content-Type": "application/json"}'::jsonb);
    exception when others then null;
    end;
  end loop;
end
$$;
revoke all on function public.rider_ring_tick() from public, anon, authenticated;

-- Every minute: rings again; riders whose phone went quiet for 15 minutes go offline (location_lost); old trail away.
create or replace function public.rider_tick() returns void
language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  perform rider_ring_tick();
  for r in select user_id from riders where online and coalesce(last_seen, online_at, now()) < now() - interval '15 minutes' loop
    update riders set online = false where user_id = r.user_id;
    perform ops_log('rider', r.user_id, 'location_lost', '', null, 'No signal from the app for 15 minutes: set offline.');
  end loop;
  delete from rider_locations where at < now() - interval '7 days';
end
$$;
revoke all on function public.rider_tick() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'jholzo-riders';
    perform cron.schedule('jholzo-riders', '* * * * *', 'select public.rider_tick()');
  else
    raise notice 'pg_cron is not available here: turn it on in Supabase → Database → Extensions, then run this again.';
  end if;
end
$$;

/* ---------- the customer: where is my rider ---------- */

-- p_kind: 'food' or 'grocery'. Only for the customer of the order (and the owner). Stages:
-- placed, preparing, ready, to_restaurant, at_restaurant, on_the_way, arriving, delivered, cancelled.
create or replace function public.order_tracking(p_kind text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  f food_orders;
  o orders;
  r riders;
  s store_settings;
  v_stage text;
  v_rider uuid;
  v_show boolean := false;
  v_from_lat double precision;
  v_from_lng double precision;
  v_from_name text := '';
  v_to_lat double precision;
  v_to_lng double precision;
  v_km double precision;
  v_eta int;
  v_watched timestamptz;
  v_nudged timestamptz;
  v_fresh boolean;
begin
  if p_kind = 'food' then
    select * into f from food_orders where id = p_id;
    if not found or not (is_admin() or is_my_order(f.placed_by, '', f.customer_phone)) then raise exception 'Order not found.'; end if;
    v_rider := f.rider_id;
    v_stage := case
      when f.status = 'cancelled' then 'cancelled'
      when f.status = 'delivered' then 'delivered'
      when f.status = 'picked' and f.rider_stage = 'arriving' then 'arriving'
      when f.status = 'picked' then 'on_the_way'
      when f.rider_stage = 'at_restaurant' then 'at_restaurant'
      when f.restaurant_status = 'ready' then 'ready'
      when f.rider_stage = 'to_restaurant' then 'to_restaurant'
      when f.status = 'confirmed' then 'preparing'
      else 'placed' end;
    v_show := f.status = 'picked';
    select lat, lng, name into v_from_lat, v_from_lng, v_from_name from food_restaurants where id = f.restaurant_id;
    v_to_lat := f.lat; v_to_lng := f.lng;
    v_watched := f.watched_at; v_nudged := f.watch_nudged_at;
  elsif p_kind = 'grocery' then
    select * into o from orders where id = p_id;
    if not found or not (is_admin() or is_my_order(o.placed_by, o.ordered_by_phone, o.customer_phone)) then raise exception 'Order not found.'; end if;
    v_rider := o.rider_id;
    v_stage := case
      when o.status = 'cancelled' then 'cancelled'
      when o.status = 'completed' then 'delivered'
      when o.status = 'confirmed' and o.dispatch = 'arriving' then 'arriving'
      when o.status = 'confirmed' and coalesce(o.dispatch, '') <> '' then 'on_the_way'
      when o.status = 'confirmed' then 'preparing'
      else 'placed' end;
    v_show := o.status = 'confirmed' and coalesce(o.dispatch, '') <> '';
    select * into s from store_settings where id = 1;
    v_from_lat := s.lat; v_from_lng := s.lng; v_from_name := 'Jholzo';
    v_to_lat := o.lat; v_to_lng := o.lng;
    v_watched := o.watched_at; v_nudged := o.watch_nudged_at;
  else
    raise exception 'Order not found.';
  end if;

  if v_rider is not null then select * into r from riders where user_id = v_rider; end if;
  v_fresh := r.last_fix_at is not null and r.last_fix_at > now() - interval '3 minutes';
  v_show := v_show and r.user_id is not null and v_fresh and r.last_lat is not null;

  if v_show then
    if v_to_lat is not null then
      v_km := km_between(r.last_lat, r.last_lng, v_to_lat, v_to_lng);
      v_eta := least(greatest(ceil(v_km * 1.3 / 18 * 60 + 1)::int, 1), 90);   -- road ≈ 1.3 × straight line, 18 km/h
    end if;
    -- The customer is watching: stamp it (at most every 20 s), and the first time nudge the rider once.
    if not is_admin() and (v_watched is null or v_watched < now() - interval '20 seconds') then
      if p_kind = 'food' then update food_orders set watched_at = now() where id = p_id;
      else update orders set watched_at = now() where id = p_id; end if;
      if v_nudged is null then
        if p_kind = 'food' then update food_orders set watch_nudged_at = now() where id = p_id;
        else update orders set watch_nudged_at = now() where id = p_id; end if;
        if coalesce(r.last_speed, 0) * 3.6 <= 45 then
          begin
            perform net.http_post(
              url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/push-notify',
              body := jsonb_build_object('rider_watch', jsonb_build_object('kind', p_kind, 'id', p_id)),
              headers := '{"Content-Type": "application/json"}'::jsonb);
          exception when others then null;
          end;
        end if;
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'kind', p_kind, 'id', p_id, 'stage', v_stage,
    'rider', case when r.user_id is null then null else jsonb_build_object(
      'name', split_part(btrim(r.name), ' ', 1), 'photo', '',  -- documents bucket is private: the customer app shows the rider's initials
      'phone', case when v_stage in ('delivered', 'cancelled') then '' else r.phone end) end,
    'rider_lat', case when v_show then r.last_lat end,
    'rider_lng', case when v_show then r.last_lng end,
    'rider_heading', case when v_show then r.last_heading end,
    'fix_age_s', case when v_show then extract(epoch from now() - r.last_fix_at)::int end,
    'from', jsonb_build_object('name', v_from_name, 'lat', v_from_lat, 'lng', v_from_lng),
    'to', jsonb_build_object('lat', v_to_lat, 'lng', v_to_lng),
    'km', case when v_show then round(v_km::numeric, 1) end,
    'eta_min', case when v_show then v_eta end,
    'live', v_show);
end
$$;
revoke all on function public.order_tracking(text, uuid) from public, anon;
grant execute on function public.order_tracking(text, uuid) to authenticated;

/* ---------- log the steps riders already take ---------- */

create or replace function public.ops_log_order_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_kind text := case when tg_table_name = 'food_orders' then 'food' else 'grocery' end;
  v_rider uuid := coalesce(new.rider_id, old.rider_id);
  r riders;
begin
  select * into r from riders where user_id = v_rider;
  if new.rider_id is not null and new.rider_id is distinct from old.rider_id then
    perform ops_log('rider', new.rider_id, 'took', v_kind, new.id, '', r.last_lat, r.last_lng);
  elsif new.rider_id is null and old.rider_id is not null then
    perform ops_log('rider', old.rider_id, 'gave_back', v_kind, new.id, '', r.last_lat, r.last_lng);
  end if;
  if v_rider is not null and new.status is distinct from old.status then
    if new.status = 'picked' then perform ops_log('rider', v_rider, 'picked', v_kind, new.id, '', r.last_lat, r.last_lng);
    elsif new.status in ('delivered', 'completed') then perform ops_log('rider', v_rider, 'delivered', v_kind, new.id, '', r.last_lat, r.last_lng);
    elsif new.status = 'cancelled' then perform ops_log('rider', v_rider, 'cancelled', v_kind, new.id, '', r.last_lat, r.last_lng);
    end if;
  end if;
  return new;
exception when others then
  return new;
end
$$;
drop trigger if exists food_orders_ops_log on public.food_orders;
create trigger food_orders_ops_log after update of rider_id, status on public.food_orders
  for each row execute function public.ops_log_order_change();
drop trigger if exists orders_ops_log on public.orders;
create trigger orders_ops_log after update of rider_id, status on public.orders
  for each row execute function public.ops_log_order_change();

notify pgrst, 'reload schema';
