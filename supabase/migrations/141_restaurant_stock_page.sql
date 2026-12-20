-- Update 141: the restaurant's own small page (jholzo.com/restaurant): shop open / closed and dishes in stock / finished.
--  * NO ORDERS there. A restaurant login used to change the rider's screen to "Sent to … app" (update 115), so the
--    rider would not call. Now that happens only when the owner switches on "Orders in the app" for that restaurant
--    (food_restaurants.app_orders, off for everyone new). Off: the rider calls the restaurant, exactly as today.
--  * Closing: for 1 hour, for today, or until they open again. The first two open again by themselves.
--    Customers still see the restaurant, as closed: "Closed today" every day until it opens, or "Closed now · opens
--    6:20 PM" for the 1 hour. (Paused by the owner: hidden, as before.)
--  * Every restaurant's call number (the one Jholzo rings) can log in by itself: nothing to add by hand.
--  * The owner gets one Telegram message for what a restaurant changed (telegram-notify, kind 'restaurant_change').
-- Run once in Supabase → SQL Editor, after 118 and 140. Safe to run again.

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'food_restaurants' and column_name = 'app_orders') then
    alter table public.food_restaurants add column app_orders boolean not null default false;
    -- Restaurants already using the app for orders keep it.
    update public.food_restaurants r set app_orders = true where exists (select 1 from public.restaurant_logins l where l.restaurant_id = r.id and l.active and l.user_id is not null);
  end if;
end
$$;
alter table public.food_restaurants add column if not exists closed_until timestamptz;   -- closed by the restaurant: opens by itself then

create table if not exists public.restaurant_changes (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  restaurant_id uuid not null references public.food_restaurants on delete cascade,
  subject text not null,          -- 'shop' or the dish's id: only the last change of each is told
  what text not null,
  by_phone text not null default '',
  batch uuid,                     -- changes sent together in one message
  tg_sent_at timestamptz
);
create index if not exists restaurant_changes_new on public.restaurant_changes (restaurant_id, at) where batch is null;
create index if not exists restaurant_changes_batch on public.restaurant_changes (batch);
alter table public.restaurant_changes enable row level security;
revoke all on public.restaurant_changes from public, anon, authenticated;

/* ---------- the call number logs in ---------- */

alter table public.restaurant_logins add column if not exists auto boolean not null default false;   -- made from the call number

-- The call number changed: the old one can't log in any more (unless the owner added it himself), the new one can.
create or replace function public.food_restaurants_call_login() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v text := right(regexp_replace(coalesce(new.phone, ''), '\D', '', 'g'), 10);
begin
  update restaurant_logins set active = false where restaurant_id = new.id and auto and active and phone <> v;
  if v ~ '^[6-9][0-9]{9}$' then
    insert into restaurant_logins (restaurant_id, phone, name, auto) values (new.id, v, 'Call number', true)
    on conflict (phone) do update set active = true where restaurant_logins.restaurant_id = excluded.restaurant_id and restaurant_logins.auto;
  end if;
  return null;
exception when others then
  return null;   -- a login must never stop saving the restaurant
end
$$;
revoke all on function public.food_restaurants_call_login() from public, anon, authenticated;
drop trigger if exists food_restaurants_call_login_new on public.food_restaurants;
create trigger food_restaurants_call_login_new after insert on public.food_restaurants for each row execute function public.food_restaurants_call_login();
drop trigger if exists food_restaurants_call_login on public.food_restaurants;
create trigger food_restaurants_call_login after update of phone on public.food_restaurants
  for each row when (new.phone is distinct from old.phone) execute function public.food_restaurants_call_login();
-- The ones already here. A number the owner switched off stays off.
insert into public.restaurant_logins (restaurant_id, phone, name, auto)
select distinct on (x.phone) x.id, x.phone, 'Call number', true
  from (select id, created_at, right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) as phone from public.food_restaurants where status <> 'dropped') x
 where x.phone ~ '^[6-9][0-9]{9}$' order by x.phone, x.created_at
on conflict (phone) do nothing;

create or replace function public.restaurant_takes_orders(p_restaurant uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select app_orders from food_restaurants where id = p_restaurant), false)
$$;
revoke all on function public.restaurant_takes_orders(uuid) from public, anon, authenticated;

create or replace function public.restaurant_change_add(p_restaurant uuid, p_subject text, p_what text) returns void
language sql security definer set search_path = public as $$
  insert into restaurant_changes (restaurant_id, subject, what, by_phone)
  values (p_restaurant, p_subject, left(p_what, 200), coalesce((select phone from restaurant_logins where user_id = auth.uid() and active limit 1), ''))
$$;
revoke all on function public.restaurant_change_add(uuid, text, text) from public, anon, authenticated;

/* ---------- orders only where the owner switched them on ---------- */

do $$
declare
  x record;
  v_def text;
  v_new text;
begin
  for x in select * from (values
    ('partner_food_orders', 'l.active and l.user_id is not null)', 'l.active and l.user_id is not null and public.restaurant_takes_orders(l.restaurant_id))'),
    ('restaurant_ring_tick', 'l.active and l.user_id is not null)', 'l.active and l.user_id is not null and public.restaurant_takes_orders(l.restaurant_id))'),
    ('restaurant_alert', 'insert into restaurant_rings (order_id', 'if not public.restaurant_takes_orders((select restaurant_id from food_orders where id = p_order)) then return; end if;' || chr(10) || '  insert into restaurant_rings (order_id'),
    ('partner_alerts', 'if v_rest is null then raise exception ''Delivery partners only.''; end if;', 'if v_rest is null then raise exception ''Delivery partners only.''; end if;' || chr(10) || '    if not public.restaurant_takes_orders(v_rest) then return ''[]''::jsonb; end if;'),
    ('restaurant_orders', 'if v_id is null then raise exception ''Restaurant logins only.''; end if;', 'if v_id is null then raise exception ''Restaurant logins only.''; end if;' || chr(10) || '  if not public.restaurant_takes_orders(v_id) then return ''[]''::jsonb; end if;'),
    ('restaurant_accept', 'if v_id is null then raise exception ''Restaurant logins only.''; end if;', 'if v_id is null or not public.restaurant_takes_orders(v_id) then raise exception ''Restaurant logins only.''; end if;'),
    ('restaurant_reject', 'if v_id is null then raise exception ''Restaurant logins only.''; end if;', 'if v_id is null or not public.restaurant_takes_orders(v_id) then raise exception ''Restaurant logins only.''; end if;'),
    ('restaurant_ready', 'if v_id is null then raise exception ''Restaurant logins only.''; end if;', 'if v_id is null or not public.restaurant_takes_orders(v_id) then raise exception ''Restaurant logins only.''; end if;')
  ) as t(fn, old, new) loop
    select pg_get_functiondef(p.oid) into strict v_def from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = x.fn;
    if position('restaurant_takes_orders' in v_def) > 0 then continue; end if;
    v_new := replace(v_def, x.old, x.new);
    if v_new = v_def or (length(v_new) - length(v_def)) <> (length(x.new) - length(x.old)) then raise exception '% is not as expected', x.fn; end if;
    execute v_new;
  end loop;
end
$$;

/* ---------- open / closed ---------- */

-- The status changed by anyone else (the owner, the timer): not "closed by the restaurant" any more.
create or replace function public.food_restaurants_closed_mark() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status and coalesce(my_restaurant_id(), '00000000-0000-0000-0000-000000000000'::uuid) <> new.id then
    new.closed_by_restaurant := false;
    new.closed_until := null;
  end if;
  return new;
end
$$;

drop function if exists public.restaurant_set_open(boolean);
-- p_for when closing: 'hour', 'today' (opens at 6 AM, their own timings still count), or '' until they open again.
create or replace function public.restaurant_set_open(p_open boolean, p_for text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
  r food_restaurants;
  v_local timestamp := now() at time zone 'Asia/Kolkata';
  v_until timestamptz;
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  select * into r from food_restaurants where id = v_id for update;
  if coalesce(p_open, false) then
    if r.status = 'paused' and r.closed_by_restaurant then
      update food_restaurants set status = 'live', closed_by_restaurant = false, closed_until = null where id = v_id;
      perform restaurant_change_add(v_id, 'shop', 'Opened the shop');
    elsif r.status <> 'live' then
      raise exception 'Jholzo has paused your restaurant. Please call Jholzo.';
    end if;
  elsif r.status = 'live' or (r.status = 'paused' and r.closed_by_restaurant) then
    v_until := case coalesce(p_for, '')
      when 'hour' then now() + interval '1 hour'
      when 'today' then ((v_local - interval '6 hours')::date + 1 + time '06:00') at time zone 'Asia/Kolkata' end;
    update food_restaurants set status = 'paused', closed_by_restaurant = true, closed_until = v_until where id = v_id;
    perform restaurant_change_add(v_id, 'shop', case coalesce(p_for, '')
      when 'hour' then 'Closed the shop for 1 hour (till ' || to_char(v_until at time zone 'Asia/Kolkata', 'FMHH12:MI AM') || ')'
      when 'today' then 'Closed the shop for today' else 'Closed the shop until they open it again' end);
  else
    raise exception 'Jholzo has paused your restaurant. Please call Jholzo.';
  end if;
  select * into r from food_restaurants where id = v_id;
  return jsonb_build_object('open', r.status = 'live', 'closed_by_restaurant', r.closed_by_restaurant, 'closed_until', r.closed_until);
end
$$;
revoke all on function public.restaurant_set_open(boolean, text) from public, anon;
grant execute on function public.restaurant_set_open(boolean, text) to authenticated;

create or replace function public.restaurant_set_dish(p_dish uuid, p_available boolean, p_today boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
  v_name text;
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  update food_menu_items set available = coalesce(p_available, false),
    available_again_at = case when not coalesce(p_available, false) and coalesce(p_today, false)
      then (((now() at time zone 'Asia/Kolkata') - interval '6 hours')::date + 1 + time '06:00') at time zone 'Asia/Kolkata' end
  where id = p_dish and restaurant_id = v_id returning btrim(name) into v_name;
  if not found then raise exception 'Dish not found.'; end if;
  perform restaurant_change_add(v_id, p_dish::text, v_name || case when coalesce(p_available, false) then ': in stock again'
    when coalesce(p_today, false) then ': finished for today' else ': switched off' end);
end
$$;

-- What the apps get for a restaurant that closed itself: {opens_at, closed_on}. Every app version already shows
-- "Closed today" when closed_on is today's weekday, and "Closed now · opens …" before opens_at.
create or replace function public.food_shown_times(r public.food_restaurants) returns text[]
language plpgsql stable set search_path = public as $$
declare
  v_now timestamp := now() at time zone 'Asia/Kolkata';
  v_until timestamp := date_trunc('minute', r.closed_until at time zone 'Asia/Kolkata') + interval '1 minute';
  v_opens text := to_char(v_until, 'HH24:MI');
begin
  if not (r.status = 'paused' and r.closed_by_restaurant) then return array[r.opens_at, r.closed_on]; end if;
  if v_until is not null and v_until::date = v_now::date and v_opens <> left(coalesce(r.closes_at, ''), 5) then
    -- Their own opening time may be later than the hour they asked for.
    if coalesce(r.opens_at, '') ~ '^[0-9]{2}:[0-9]{2}' and left(r.opens_at, 5) > v_opens then v_opens := left(r.opens_at, 5); end if;
    return array[v_opens, r.closed_on];
  end if;
  return array[r.opens_at, trim(to_char(v_now, 'FMDay'))];
end
$$;
revoke all on function public.food_shown_times(public.food_restaurants) from public, anon, authenticated;

do $$
declare
  v text;
begin
  select pg_get_functiondef(p.oid) into strict v from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'food_live';
  if position('food_shown_times' in v) = 0 then
    v := replace(v, '''opens_at'', r.opens_at,', '''opens_at'', (public.food_shown_times(r))[1],');
    v := replace(v, '''closed_on'', r.closed_on,', '''closed_on'', (public.food_shown_times(r))[2],');
    v := replace(v, 'where r.status = ''live'' and btrim(r.fssai_number) <> ''''', 'where (r.status = ''live'' or (r.status = ''paused'' and r.closed_by_restaurant)) and btrim(r.fssai_number) <> ''''');
    if v not like '%(public.food_shown_times(r))[1]%' or v not like '%(public.food_shown_times(r))[2]%' or v not like '%r.closed_by_restaurant)) and btrim%' then raise exception 'food_live is not as expected'; end if;
    execute v;
  end if;
end
$$;

/* ---------- what the page reads ---------- */

create or replace function public.restaurant_stock() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  perform restaurant_seen();
  return (select jsonb_build_object('id', r.id, 'name', btrim(r.name), 'open', r.status = 'live', 'closed_by_restaurant', r.closed_by_restaurant,
      'closed_until', r.closed_until, 'opens_at', coalesce(left(r.opens_at::text, 5), ''), 'closes_at', coalesce(left(r.closes_at::text, 5), ''), 'closed_on', coalesce(r.closed_on::text, ''), 'app_orders', r.app_orders,
      'store_open', (select left(open_time::text, 5) from store_settings where id = 1), 'store_close', (select left(close_time::text, 5) from store_settings where id = 1),
      'menu', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'section', btrim(coalesce(m.section, '')), 'name', btrim(m.name), 'diet', m.diet,
          'photo', case when btrim(coalesce(m.photo, '')) <> '' then m.photo else coalesce(food_sample_photo(m.name, m.section), '') end,
          'available', m.available, 'again_at', m.available_again_at, 'days', dish_days_text(m.days), 'today', dish_day_ok(m.days)) order by m.sort, m.created_at), '[]')
        from food_menu_items m where m.restaurant_id = r.id and btrim(m.name) <> ''))
    from food_restaurants r where r.id = v_id);
end
$$;
revoke all on function public.restaurant_stock() from public, anon;
grant execute on function public.restaurant_stock() to authenticated;

/* ---------- every minute: open again, and tell the owner ---------- */

create or replace function public.restaurants_back() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update food_restaurants set status = 'live', closed_by_restaurant = false, closed_until = null
  where status = 'paused' and closed_by_restaurant and closed_until is not null and closed_until <= now();
  get diagnostics n = row_count;
  return n;
end
$$;
revoke all on function public.restaurants_back() from public, anon, authenticated;

-- One message per restaurant: 45 seconds after its last tap, or 3 minutes after the first.
create or replace function public.restaurant_changes_send() returns int
language plpgsql security definer set search_path = public as $$
declare
  x record;
  v uuid;
  n int := 0;
begin
  for x in select restaurant_id from restaurant_changes where batch is null and at > now() - interval '1 hour'
            group by restaurant_id having max(at) < now() - interval '45 seconds' or min(at) < now() - interval '3 minutes' loop
    v := gen_random_uuid();
    update restaurant_changes set batch = v where restaurant_id = x.restaurant_id and batch is null;
    perform net.http_post(
      url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/telegram-notify',
      body := jsonb_build_object('kind', 'restaurant_change', 'batch', v),
      headers := '{"Content-Type": "application/json"}'::jsonb);
    n := n + 1;
  end loop;
  return n;
end
$$;
revoke all on function public.restaurant_changes_send() from public, anon, authenticated;

create or replace function public.restaurant_tick() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform restaurants_back();
  perform food_dishes_back();
  perform restaurant_ring_tick();
  begin
    perform restaurant_changes_send();
  exception when others then null;   -- no Telegram must never stop the rest
  end;
end
$$;
revoke all on function public.restaurant_tick() from public, anon, authenticated;

/* ---------- the owner ---------- */

create or replace function public.admin_restaurant_app(p_restaurant uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  return (select jsonb_build_object('app_orders', r.app_orders, 'open', r.status = 'live', 'closed_by_restaurant', r.closed_by_restaurant, 'closed_until', r.closed_until,
      'changes', (select coalesce(jsonb_agg(jsonb_build_object('at', c.at, 'what', c.what, 'phone', c.by_phone) order by c.id desc), '[]')
                    from (select * from restaurant_changes where restaurant_id = r.id order by id desc limit 15) c))
    from food_restaurants r where r.id = p_restaurant);
end
$$;
create or replace function public.admin_set_restaurant_orders(p_restaurant uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  update food_restaurants set app_orders = coalesce(p_on, false) where id = p_restaurant;
  if not found then raise exception 'Restaurant not found.'; end if;
end
$$;
revoke all on function public.admin_restaurant_app(uuid), public.admin_set_restaurant_orders(uuid, boolean) from public, anon;
grant execute on function public.admin_restaurant_app(uuid), public.admin_set_restaurant_orders(uuid, boolean) to authenticated;
notify pgrst, 'reload schema';
