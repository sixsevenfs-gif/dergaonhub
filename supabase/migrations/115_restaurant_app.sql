-- 115: the restaurant side of the Jholzo Partner app (phase 1).
-- A restaurant logs in to jholzo.com/partner (or the Partner app) with its phone number + OTP. The number must be
-- added by the owner first (Admin → Food → Restaurants → a restaurant → Restaurant app logins).
-- After the rider confirms the customer (update 106: "Customer said yes", or 2 calls with no answer), the
-- restaurant's phone rings like a call. The restaurant taps Accept with a ready time (15 / 20 / 30 min), or "Can't
-- make it", and later "Food ready". The rider sees all of it on the order. The rider's call to the restaurant stays
-- as the backup when nobody accepts.
-- The restaurant also turns dishes on / off (sold out) and closes the shop for the day (it then doesn't show in the
-- apps until it opens again; a restaurant the owner paused stays paused).
-- A restaurant sees only its own orders, and never the customer's name, phone, address, price or Jholzo's markup:
-- dishes, quantity, the note, and its own bill (menu + packing + GST, update 114).
-- The login itself is made by the phone-otp function (action 'restaurant_login'): deploy phone-otp and push-notify
-- again after running this. Run once in Supabase → SQL Editor, after 114. Safe to run again.

/* ---------- logins ---------- */

create table if not exists public.restaurant_logins (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  restaurant_id uuid not null references public.food_restaurants on delete cascade,
  phone text not null unique check (phone ~ '^[6-9][0-9]{9}$'),
  name text not null default '',
  user_id uuid references auth.users on delete set null,
  active boolean not null default true,
  last_seen timestamptz
);
create index if not exists restaurant_logins_user on public.restaurant_logins (user_id) where user_id is not null;
alter table public.restaurant_logins enable row level security;
-- No policies: read and changed only through the functions below.
revoke all on public.restaurant_logins from anon, authenticated;

create or replace function public.my_restaurant_id() returns uuid
language sql stable security definer set search_path = public as $$
  select l.restaurant_id from restaurant_logins l
  where auth.uid() is not null and l.user_id = auth.uid() and l.active
  order by l.created_at limit 1
$$;
create or replace function public.is_restaurant() returns boolean
language sql stable security definer set search_path = public as $$
  select my_restaurant_id() is not null
$$;
grant execute on function public.my_restaurant_id(), public.is_restaurant() to authenticated;

-- The login page asks first, so an OTP is never sent to a number that isn't a restaurant login.
create or replace function public.restaurant_phone_ok(p_phone text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from restaurant_logins l join food_restaurants r on r.id = l.restaurant_id
                  where l.phone = p_phone and l.active and r.status <> 'dropped')
$$;
revoke all on function public.restaurant_phone_ok(text) from public;
grant execute on function public.restaurant_phone_ok(text) to anon, authenticated;

-- phone-otp (server key): the auth user of a restaurant login made earlier, found by its email.
create or replace function public.restaurant_user_by_email(p_email text) returns uuid
language sql stable security definer set search_path = public as $$
  select id from auth.users where lower(email) = lower(p_email) limit 1
$$;
revoke all on function public.restaurant_user_by_email(text) from public, anon, authenticated;
grant execute on function public.restaurant_user_by_email(text) to service_role;

-- Owner: the numbers that may log in for a restaurant.
create or replace function public.admin_restaurant_logins(p_restaurant uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'phone', l.phone, 'name', l.name, 'active', l.active,
            'logged_in', l.user_id is not null, 'last_seen', l.last_seen) order by l.created_at), '[]')
          from restaurant_logins l where l.restaurant_id = p_restaurant);
end
$$;
create or replace function public.admin_add_restaurant_login(p_restaurant uuid, p_phone text, p_name text default '') returns void
language plpgsql security definer set search_path = public as $$
declare
  v_phone text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
  v_other text;
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  if v_phone !~ '^[6-9][0-9]{9}$' then raise exception 'Enter a valid 10-digit mobile number.'; end if;
  if not exists (select 1 from food_restaurants where id = p_restaurant) then raise exception 'Restaurant not found.'; end if;
  select btrim(r.name) into v_other from restaurant_logins l join food_restaurants r on r.id = l.restaurant_id
  where l.phone = v_phone and l.restaurant_id <> p_restaurant;
  if v_other is not null then raise exception 'This number is already a login of %.', v_other; end if;
  insert into restaurant_logins (restaurant_id, phone, name) values (p_restaurant, v_phone, left(btrim(coalesce(p_name, '')), 60))
  on conflict (phone) do update set active = true, name = coalesce(nullif(excluded.name, ''), restaurant_logins.name);
end
$$;
create or replace function public.admin_set_restaurant_login(p_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  update restaurant_logins set active = coalesce(p_active, false),
    user_id = case when coalesce(p_active, false) then user_id end   -- switched off: that phone is logged out
  where id = p_id;
end
$$;
revoke all on function public.admin_restaurant_logins(uuid), public.admin_add_restaurant_login(uuid, text, text),
  public.admin_set_restaurant_login(uuid, boolean) from public, anon;
grant execute on function public.admin_restaurant_logins(uuid), public.admin_add_restaurant_login(uuid, text, text),
  public.admin_set_restaurant_login(uuid, boolean) to authenticated;

/* ---------- the restaurant's steps on an order ---------- */

alter table public.food_orders
  add column if not exists restaurant_status text not null default '',
  add column if not exists restaurant_accepted_at timestamptz,
  add column if not exists restaurant_ready_by timestamptz,      -- when the restaurant said the food will be ready
  add column if not exists restaurant_ready_at timestamptz,      -- when it tapped "Food ready"
  add column if not exists restaurant_note text not null default '';
alter table public.food_orders drop constraint if exists food_orders_restaurant_status_check;
alter table public.food_orders add constraint food_orders_restaurant_status_check
  check (restaurant_status in ('', 'accepted', 'rejected', 'ready'));
-- Customers can't read these (update 074: a new column stays hidden until granted).

alter table public.food_restaurants add column if not exists closed_by_restaurant boolean not null default false;

-- The customer said yes (or 2 calls went unanswered), or the desk / rider already gave it to the restaurant.
create or replace function public.food_customer_confirmed(p_order uuid, p_status text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_status in ('confirmed', 'picked', 'delivered')
      or exists (select 1 from delivery_events e where e.kind = 'food' and e.order_id = p_order
                  and e.event in ('customer_ok', 'customer_skip'))
$$;
revoke all on function public.food_customer_confirmed(uuid, text) from public, anon, authenticated;

create or replace function public.restaurant_seen() returns void
language sql security definer set search_path = public as $$
  update restaurant_logins set last_seen = now()
  where user_id = auth.uid() and active and (last_seen is null or last_seen < now() - interval '1 minute')
$$;
revoke all on function public.restaurant_seen() from public, anon, authenticated;

-- The restaurant page: its name and today's numbers.
create or replace function public.restaurant_home() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
  r food_restaurants;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  perform restaurant_seen();
  select * into r from food_restaurants where id = v_id;
  return jsonb_build_object(
    'id', r.id, 'name', btrim(r.name), 'area', r.area, 'status', r.status,
    'open', r.status = 'live', 'closed_by_restaurant', r.closed_by_restaurant,
    'prep_minutes', coalesce(r.prep_minutes, 20), 'pay_when', r.pay_when,
    'today_orders', (select count(*) from food_orders f where f.restaurant_id = v_id and f.status = 'delivered'
                      and (f.created_at at time zone 'Asia/Kolkata')::date = v_today),
    'today_money', (select coalesce(sum(coalesce(f.restaurant_bill, f.menu_total)), 0) from food_orders f
                     where f.restaurant_id = v_id and f.status = 'delivered' and (f.created_at at time zone 'Asia/Kolkata')::date = v_today),
    'week_orders', (select count(*) from food_orders f where f.restaurant_id = v_id and f.status = 'delivered'
                     and (f.created_at at time zone 'Asia/Kolkata')::date > v_today - 7),
    'week_money', (select coalesce(sum(coalesce(f.restaurant_bill, f.menu_total)), 0) from food_orders f
                    where f.restaurant_id = v_id and f.status = 'delivered' and (f.created_at at time zone 'Asia/Kolkata')::date > v_today - 7));
end
$$;

-- Its orders of the last 20 hours, once the customer is confirmed. No customer details, no customer price.
create or replace function public.restaurant_orders() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', f.id, 'no', f.order_number, 'status', f.status, 'restaurant_status', f.restaurant_status,
      'created_at', f.created_at, 'accepted_at', f.restaurant_accepted_at, 'ready_by', f.restaurant_ready_by,
      'ready_at', f.restaurant_ready_at, 'picked_at', f.picked_at, 'cancelled', f.status = 'cancelled',
      'note', f.note, 'restaurant_note', f.restaurant_note,
      'bill', coalesce(f.restaurant_bill, f.menu_total), 'menu_total', f.menu_total, 'packing_fee', f.packing_fee,
      'rider_name', f.rider_name, 'rider_phone', coalesce(f.rider_phone, ''),
      'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'variant', i.variant, 'qty', i.qty, 'diet', i.diet,
                  'price', i.menu_price) order by i.name), '[]')
                from food_order_items i where i.order_id = f.id and not coalesce(i.from_store, false))
    ) order by f.created_at desc), '[]')
    from food_orders f
    where f.restaurant_id = v_id and f.created_at > now() - interval '20 hours'
      and food_customer_confirmed(f.id, f.status)
  );
end
$$;

create or replace function public.restaurant_accept(p_order_id uuid, p_minutes int default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
  o food_orders;
  v_min int;
  v_ready timestamptz;
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  select * into o from food_orders where id = p_order_id and restaurant_id = v_id for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status = 'cancelled' then raise exception 'This order was cancelled.'; end if;
  if o.status in ('picked', 'delivered') then raise exception 'This order is picked up already.'; end if;
  if not food_customer_confirmed(o.id, o.status) then raise exception 'The customer is not confirmed yet.'; end if;
  if o.restaurant_status in ('accepted', 'ready') then
    return jsonb_build_object('restaurant_status', o.restaurant_status, 'ready_by', o.restaurant_ready_by);
  end if;
  v_min := least(greatest(coalesce(p_minutes, (select prep_minutes from food_restaurants where id = v_id), 20), 5), 120);
  v_ready := now() + make_interval(mins => v_min);
  update food_orders set restaurant_status = 'accepted', restaurant_accepted_at = now(), restaurant_ready_by = v_ready,
    restaurant_note = '',
    status = case when status = 'placed' then 'confirmed' else status end,
    confirmed_at = coalesce(confirmed_at, now()),
    -- The rider leaves so they reach the restaurant about when the food is ready.
    leave_at = greatest(now(), v_ready - make_interval(mins => coalesce((select food_leave_minutes from store_settings where id = 1), 10)))
  where id = o.id;
  perform restaurant_seen();
  return jsonb_build_object('restaurant_status', 'accepted', 'ready_by', v_ready);
end
$$;

create or replace function public.restaurant_reject(p_order_id uuid, p_reason text default '') returns void
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
  o food_orders;
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  select * into o from food_orders where id = p_order_id and restaurant_id = v_id for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status not in ('placed', 'confirmed') then raise exception 'This order can''t be changed now.'; end if;
  if o.restaurant_status = 'ready' then raise exception 'You marked this order ready already.'; end if;
  -- The order is not cancelled here: the rider or the owner calls the customer and cancels it (or finds a way).
  update food_orders set restaurant_status = 'rejected', restaurant_note = left(btrim(coalesce(p_reason, '')), 200)
  where id = o.id;
end
$$;

create or replace function public.restaurant_ready(p_order_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
  o food_orders;
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  select * into o from food_orders where id = p_order_id and restaurant_id = v_id for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status = 'cancelled' then raise exception 'This order was cancelled.'; end if;
  if o.restaurant_status = 'ready' then return; end if;
  if o.restaurant_status <> 'accepted' then raise exception 'Accept the order first.'; end if;
  update food_orders set restaurant_status = 'ready', restaurant_ready_at = now() where id = o.id;
end
$$;

-- Its dishes, to turn on / off (sold out). Prices are changed through the owner (phase 2).
create or replace function public.restaurant_menu() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'section', m.section, 'name', m.name, 'diet', m.diet,
            'price', m.price, 'variants', m.variants, 'photo', m.photo, 'available', m.available)
            order by m.section, m.sort, m.name), '[]')
          from food_menu_items m where m.restaurant_id = v_id);
end
$$;

create or replace function public.restaurant_set_dish(p_dish uuid, p_available boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  update food_menu_items set available = coalesce(p_available, false) where id = p_dish and restaurant_id = v_id;
  if not found then raise exception 'Dish not found.'; end if;
end
$$;

-- Close the shop for now / open it again. A restaurant the owner paused (or that isn't live yet) can't open itself.
create or replace function public.restaurant_set_open(p_open boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
  r food_restaurants;
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  select * into r from food_restaurants where id = v_id for update;
  if coalesce(p_open, false) then
    if r.status = 'paused' and r.closed_by_restaurant then
      update food_restaurants set status = 'live', closed_by_restaurant = false where id = v_id;
    elsif r.status <> 'live' then
      raise exception 'Jholzo has paused your restaurant. Please call Jholzo.';
    end if;
  elsif r.status = 'live' then
    update food_restaurants set status = 'paused', closed_by_restaurant = true where id = v_id;
  end if;
  select * into r from food_restaurants where id = v_id;
  return jsonb_build_object('open', r.status = 'live', 'closed_by_restaurant', r.closed_by_restaurant);
end
$$;

-- An owner's pause (Food Desk) is not the restaurant's: switching the status by hand clears the restaurant's mark.
create or replace function public.food_restaurants_closed_mark() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status and coalesce(my_restaurant_id(), '00000000-0000-0000-0000-000000000000'::uuid) <> new.id then
    new.closed_by_restaurant := false;
  end if;
  return new;
end
$$;
drop trigger if exists food_restaurants_closed_mark on public.food_restaurants;
create trigger food_restaurants_closed_mark before update of status on public.food_restaurants
  for each row execute function public.food_restaurants_closed_mark();

revoke all on function public.restaurant_home(), public.restaurant_orders(), public.restaurant_accept(uuid, int),
  public.restaurant_reject(uuid, text), public.restaurant_ready(uuid), public.restaurant_menu(),
  public.restaurant_set_dish(uuid, boolean), public.restaurant_set_open(boolean) from public, anon;
grant execute on function public.restaurant_home(), public.restaurant_orders(), public.restaurant_accept(uuid, int),
  public.restaurant_reject(uuid, text), public.restaurant_ready(uuid), public.restaurant_menu(),
  public.restaurant_set_dish(uuid, boolean), public.restaurant_set_open(boolean) to authenticated;

/* ---------- the Partner app: ring the restaurant ---------- */

-- The Partner app saves its Firebase token for a restaurant login too.
create or replace function public.save_partner_token(p_token text, p_app_version text default '')
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please log in again.'; end if;
  if not (is_staff() or is_restaurant()) then raise exception 'Delivery partners only.'; end if;
  if coalesce(length(p_token), 0) not between 20 and 4096 or p_token ~ '\s' then raise exception 'Bad token.'; end if;
  insert into device_tokens (token, phone, user_id, platform, env, app_version, app, updated_at)
  values (p_token, '', auth.uid(), 'android', 'prod', left(coalesce(p_app_version, ''), 20), 'partner', now())
  on conflict (token) do update set phone = '', user_id = excluded.user_id, platform = 'android', env = 'prod',
    app_version = excluded.app_version, app = 'partner', updated_at = now();
end
$$;
revoke all on function public.save_partner_token(text, text) from public, anon;
grant execute on function public.save_partner_token(text, text) to authenticated;

-- What the Partner app rings for. A restaurant login: its confirmed orders not accepted yet ring like a call
-- (taken = false); accepted ones close the call screen. Riders and the owner: as in update 073.
create or replace function public.partner_alerts() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_admin boolean := is_admin();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_rest uuid;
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
  return (
    select coalesce(jsonb_agg(x.j order by x.t), '[]') from (
      select o.created_at as t, jsonb_build_object(
        'id', o.id, 'no', o.order_number, 'name', o.customer_name, 'area', o.area, 'date', o.delivery_date, 'status', o.status,
        'kind', 'grocery') as j
      from orders o
      where o.delivery_date >= v_today
        and ((v_admin and o.status in ('placed', 'confirmed'))
             or (o.status = 'confirmed' and (o.rider_id = auth.uid() or (o.rider_id is null and coalesce(o.dispatch, '') = ''))))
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
        and (v_admin or f.rider_id = auth.uid() or f.rider_id is null)
    ) x
  );
end
$$;

-- The call screen's button. A restaurant login: Accept with its usual ready time. Riders: as in update 073.
create or replace function public.partner_food_take(p_order_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  o food_orders;
begin
  if not is_staff() and is_restaurant() then
    perform restaurant_accept(p_order_id, null);
    select * into o from food_orders where id = p_order_id;
    return jsonb_build_object('status', o.status, 'rider_name', 'you');
  end if;
  if not is_staff() then raise exception 'Delivery partners only.'; end if;
  select * into o from food_orders where id = p_order_id for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status in ('delivered', 'cancelled') then raise exception 'This order is already %.', o.status; end if;
  if o.rider_id is not null and o.rider_id <> auth.uid() then
    raise exception '% has already taken this order.', coalesce(nullif(btrim(o.rider_name), ''), 'Another rider');
  end if;
  if o.rider_id is null then perform food_set_rider(o.id, auth.uid()); end if;
  select * into o from food_orders where id = p_order_id;
  return jsonb_build_object('status', o.status, 'rider_name', o.rider_name);
end
$$;

-- Wake the restaurant's phones once the customer is confirmed (push-notify finds its logins' Partner apps).
create or replace function public.restaurant_alert(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/push-notify',
    body := jsonb_build_object('restaurant', p_order),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
exception when others then
  null;
end
$$;
revoke all on function public.restaurant_alert(uuid) from public, anon, authenticated;

create or replace function public.restaurant_alert_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'delivery_events' then
    if new.kind = 'food' and new.event in ('customer_ok', 'customer_skip') then perform restaurant_alert(new.order_id); end if;
  elsif new.status = 'confirmed' and old.status = 'placed' and new.restaurant_status = '' then
    perform restaurant_alert(new.id);   -- the desk or a rider gave it to the restaurant without the customer step
  end if;
  return new;
exception when others then
  return new;
end
$$;
drop trigger if exists delivery_events_restaurant_alert on public.delivery_events;
create trigger delivery_events_restaurant_alert after insert on public.delivery_events
  for each row execute function public.restaurant_alert_event();
drop trigger if exists food_orders_restaurant_alert on public.food_orders;
create trigger food_orders_restaurant_alert after update of status on public.food_orders
  for each row execute function public.restaurant_alert_event();

/* ---------- riders see what the restaurant did ---------- */

create or replace function public.partner_food_orders()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_desk boolean := is_admin() or is_desk();
begin
  if not (is_staff() or v_desk) then raise exception 'Delivery partners only.'; end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id, 'no', o.order_number, 'status', o.status, 'stage', o.rider_stage, 'created_at', o.created_at,
      'assigned_at', o.assigned_at, 'confirmed_at', o.confirmed_at, 'leave_at', o.leave_at,
      'to_restaurant_at', o.to_restaurant_at, 'at_restaurant_at', o.at_restaurant_at,
      'picked_at', o.picked_at, 'arriving_at', o.arriving_at, 'delivered_at', o.delivered_at,
      'restaurant', o.restaurant_name, 'pickup_address', coalesce(nullif(btrim(fr.address), ''), o.restaurant_address),
      'pickup_area', coalesce(fr.area, ''), 'pickup_phone', coalesce(nullif(fr.phone, ''), fr.whatsapp, ''),
      'pickup_map', coalesce(fr.maps_link, ''), 'pickup_lat', fr.lat, 'pickup_lng', fr.lng,
      'prep_minutes', fr.prep_minutes, 'pay_when', coalesce(fr.pay_when, ''), 'restaurant_upi', coalesce(fr.upi_id, ''),
      'name', o.customer_name, 'phone', o.customer_phone, 'address', o.address, 'area', o.area, 'lat', o.lat, 'lng', o.lng,
      'distance_km', o.distance_km, 'note', o.note, 'payment', o.payment_method, 'total', o.total,
      'menu_total', o.menu_total, 'packing_fee', o.packing_fee, 'restaurant_paid', o.restaurant_paid,
      'restaurant_bill', coalesce(o.restaurant_bill, o.menu_total), 'restaurant_gst', coalesce(fr.gst_percent, 0),
      -- Update 115: the restaurant app.
      'restaurant_app', exists (select 1 from restaurant_logins l where l.restaurant_id = o.restaurant_id and l.active and l.user_id is not null),
      'restaurant_status', o.restaurant_status, 'restaurant_ready_by', o.restaurant_ready_by,
      'restaurant_ready_at', o.restaurant_ready_at, 'restaurant_note', o.restaurant_note,
      'customer_confirmed_at', (select min(e.at) from delivery_events e where e.kind = 'food' and e.order_id = o.id
                                  and e.event in ('customer_ok', 'customer_skip')),
      'mine', coalesce(o.rider_id = auth.uid(), false), 'rider_id', o.rider_id, 'rider_name', o.rider_name,
      'store_items_total', o.store_items_total,
      'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'variant', i.variant, 'qty', i.qty, 'diet', i.diet,
                  'from_store', i.from_store) order by i.from_store, i.name), '[]')
                from food_order_items i where i.order_id = o.id)
    ) order by o.created_at), '[]')
    from food_orders o
    left join food_restaurants fr on fr.id = o.restaurant_id
    where o.created_at > now() - interval '20 hours'
      and (o.status in ('placed', 'confirmed', 'picked')
           or (o.status = 'delivered' and o.rider_id = auth.uid()))
  );
end
$$;

notify pgrst, 'reload schema';

-- Check: restaurant logins so far (add numbers in Admin → Food → Restaurants → a restaurant).
select r.name as restaurant, l.phone, l.active, l.user_id is not null as logged_in
from public.restaurant_logins l join public.food_restaurants r on r.id = l.restaurant_id order by r.name;
