-- 116: the Jholzo Restaurant iPhone app (and later its Android twin), on top of update 115.
--   · The app saves its notification token (device_tokens.app = 'restaurant').
--   · A new order rings again every minute (up to 5 times in all) until the restaurant taps Accept or
--     "Can't make it", or the order is cancelled. iPhones get a Time-Sensitive notification with Jholzo's own sound.
--   · An order cancelled after the restaurant accepted it: "Cancelled, stop cooking".
--   · "Sold out for today": the dish comes back by itself at 6 AM.
--   · Money: the restaurant's bills, what riders paid at pickup, Jholzo's payouts and what is still to come.
--   · Shop details (read only) and "Delete my login" (Apple asks every app for it).
-- Run once in Supabase → SQL Editor, after 115. Then deploy push-notify again. Safe to run again.

/* ---------- notification tokens ---------- */

alter table public.device_tokens drop constraint if exists device_tokens_app_check;
alter table public.device_tokens add constraint device_tokens_app_check check (app in ('customer', 'partner', 'restaurant'));

create or replace function public.save_restaurant_token(p_token text, p_platform text default 'ios', p_env text default 'prod',
  p_app_version text default '') returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_restaurant() then raise exception 'Restaurant logins only.'; end if;
  if coalesce(length(p_token), 0) not between 20 and 4096 or p_token ~ '\s' then raise exception 'Bad token.'; end if;
  if p_platform not in ('ios', 'android') then raise exception 'Bad platform.'; end if;
  insert into device_tokens (token, phone, user_id, platform, env, app_version, app, updated_at)
  values (p_token, '', auth.uid(), p_platform, case when p_env = 'dev' then 'dev' else 'prod' end, left(coalesce(p_app_version, ''), 20), 'restaurant', now())
  on conflict (token) do update set phone = '', user_id = excluded.user_id, platform = excluded.platform, env = excluded.env,
    app_version = excluded.app_version, app = 'restaurant', updated_at = now();
end
$$;
revoke all on function public.save_restaurant_token(text, text, text, text) from public, anon;
grant execute on function public.save_restaurant_token(text, text, text, text) to authenticated;

-- Logged out on this phone: it stops getting this restaurant's orders.
create or replace function public.restaurant_forget_token(p_token text) returns void
language sql security definer set search_path = public as $$
  delete from device_tokens where token = p_token and app = 'restaurant' and user_id = auth.uid()
$$;
revoke all on function public.restaurant_forget_token(text) from public, anon;
grant execute on function public.restaurant_forget_token(text) to authenticated;

/* ---------- ring again until someone answers ---------- */

create table if not exists public.restaurant_rings (
  order_id uuid primary key references public.food_orders on delete cascade,
  rings int not null default 0,
  rang_at timestamptz not null default now()
);
alter table public.restaurant_rings enable row level security;
revoke all on public.restaurant_rings from anon, authenticated;

-- Each ring: counted here, then push-notify wakes the restaurant's phones ({restaurant, ring}).
create or replace function public.restaurant_alert(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ring int;
begin
  insert into restaurant_rings (order_id, rings, rang_at) values (p_order, 1, now())
  on conflict (order_id) do update set rings = restaurant_rings.rings + 1, rang_at = now()
  returning rings into v_ring;
  perform net.http_post(
    url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/push-notify',
    body := jsonb_build_object('restaurant', p_order, 'ring', v_ring),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
exception when others then
  null;
end
$$;
revoke all on function public.restaurant_alert(uuid) from public, anon, authenticated;

-- Every minute: orders that rang but nobody at the restaurant answered (5 rings in all, then the rider's call is the backup).
create or replace function public.restaurant_ring_tick() returns int
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  n int := 0;
begin
  for v_id in
    select f.id from food_orders f join restaurant_rings r on r.order_id = f.id
    where f.status in ('placed', 'confirmed') and f.restaurant_status = '' and f.created_at > now() - interval '3 hours'
      and r.rings between 1 and 4 and r.rang_at < now() - interval '55 seconds'
      and exists (select 1 from restaurant_logins l where l.restaurant_id = f.restaurant_id and l.active and l.user_id is not null)
  loop
    perform restaurant_alert(v_id);
    n := n + 1;
  end loop;
  return n;
end
$$;
revoke all on function public.restaurant_ring_tick() from public, anon, authenticated;

-- The restaurant accepted an order and then it was cancelled (customer, rider or owner): tell its phones at once.
create or replace function public.restaurant_cancel_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' and old.restaurant_status in ('accepted', 'ready') then
    perform net.http_post(
      url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/push-notify',
      body := jsonb_build_object('restaurant_cancel', new.id),
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  end if;
  return new;
exception when others then
  return new;
end
$$;
drop trigger if exists food_orders_restaurant_cancel on public.food_orders;
create trigger food_orders_restaurant_cancel after update of status on public.food_orders
  for each row execute function public.restaurant_cancel_event();

/* ---------- sold out for today ---------- */

alter table public.food_menu_items add column if not exists available_again_at timestamptz;

drop function if exists public.restaurant_set_dish(uuid, boolean);
-- p_today: sold out only for today, back by itself at 6 AM tomorrow (India time).
create or replace function public.restaurant_set_dish(p_dish uuid, p_available boolean, p_today boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  update food_menu_items set available = coalesce(p_available, false),
    available_again_at = case when not coalesce(p_available, false) and coalesce(p_today, false)
      then (((now() at time zone 'Asia/Kolkata')::date + 1) + time '06:00') at time zone 'Asia/Kolkata' end
  where id = p_dish and restaurant_id = v_id;
  if not found then raise exception 'Dish not found.'; end if;
end
$$;
revoke all on function public.restaurant_set_dish(uuid, boolean, boolean) from public, anon;
grant execute on function public.restaurant_set_dish(uuid, boolean, boolean) to authenticated;

create or replace function public.restaurant_menu() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'section', m.section, 'name', m.name, 'diet', m.diet,
            'description', m.description, 'price', m.price, 'variants', m.variants, 'photo', m.photo, 'available', m.available,
            'available_again_at', m.available_again_at, 'packing_fee', m.packing_fee)
            order by m.section, m.sort, m.name), '[]')
          from food_menu_items m where m.restaurant_id = v_id);
end
$$;

create or replace function public.food_dishes_back() returns int
language plpgsql security definer set search_path = public as $$
declare
  n int;
begin
  update food_menu_items set available = true, available_again_at = null
  where available_again_at is not null and available_again_at <= now();
  get diagnostics n = row_count;
  return n;
end
$$;
revoke all on function public.food_dishes_back() from public, anon, authenticated;

-- One timer for both (every minute).
create or replace function public.restaurant_tick() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform restaurant_ring_tick();
  perform food_dishes_back();
end
$$;
revoke all on function public.restaurant_tick() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'jholzo-restaurant';
    perform cron.schedule('jholzo-restaurant', '* * * * *', 'select public.restaurant_tick()');
  else
    raise notice 'pg_cron is not available here: turn it on in Supabase → Database → Extensions, then run this again.';
  end if;
end
$$;

/* ---------- money ---------- */

-- The restaurant's own account: its bills (update 114), what riders paid at pickup, Jholzo's payouts, what is left.
create or replace function public.restaurant_money(p_days int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_days int := least(greatest(coalesce(p_days, 30), 1), 120);
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  return (
    with d as (
      select f.id, f.order_number, (f.created_at at time zone 'Asia/Kolkata')::date as day, f.created_at,
             coalesce(f.restaurant_bill, f.menu_total) as bill, coalesce(f.restaurant_paid, 0) as at_pickup
      from food_orders f where f.restaurant_id = v_id and f.status = 'delivered'
    ), p as (
      select * from food_payouts where restaurant_id = v_id
    )
    select jsonb_build_object(
      'today', jsonb_build_object('orders', (select count(*) from d where day = v_today), 'bills', (select coalesce(sum(bill), 0) from d where day = v_today)),
      'week', jsonb_build_object('orders', (select count(*) from d where day > v_today - 7), 'bills', (select coalesce(sum(bill), 0) from d where day > v_today - 7)),
      'month', jsonb_build_object('orders', (select count(*) from d where day >= date_trunc('month', v_today)::date),
                                  'bills', (select coalesce(sum(bill), 0) from d where day >= date_trunc('month', v_today)::date)),
      'earned', (select coalesce(sum(bill), 0) from d),
      'paid_at_pickup', (select coalesce(sum(at_pickup), 0) from d),
      'paid_by_jholzo', (select coalesce(sum(amount), 0) from p),
      'owed', (select coalesce(sum(bill), 0) - coalesce(sum(at_pickup), 0) from d) - (select coalesce(sum(amount), 0) from p),
      'pay_when', (select pay_when from food_restaurants where id = v_id),
      'days', (select coalesce(jsonb_agg(jsonb_build_object('day', x.day, 'orders', x.n, 'bills', x.b) order by x.day desc), '[]')
               from (select day, count(*) as n, sum(bill) as b from d where day > v_today - v_days group by day) x),
      'orders', (select coalesce(jsonb_agg(jsonb_build_object('no', order_number, 'at', created_at, 'bill', bill, 'paid_at_pickup', at_pickup)
                  order by created_at desc), '[]') from d where day > v_today - v_days),
      'payouts', (select coalesce(jsonb_agg(jsonb_build_object('at', x.created_at, 'amount', x.amount, 'note', x.note) order by x.created_at desc), '[]')
                  from (select * from p order by created_at desc limit 30) x)
    )
  );
end
$$;
revoke all on function public.restaurant_money(int) from public, anon;
grant execute on function public.restaurant_money(int) to authenticated;

/* ---------- shop details (read only) ---------- */

create or replace function public.restaurant_profile() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
  r food_restaurants;
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  select * into r from food_restaurants where id = v_id;
  return jsonb_build_object(
    'name', btrim(r.name), 'owner_name', r.owner_name, 'phone', r.phone, 'whatsapp', r.whatsapp,
    'address', r.address, 'area', r.area, 'opens_at', r.opens_at, 'closes_at', r.closes_at, 'closed_on', r.closed_on,
    'prep_minutes', r.prep_minutes, 'cover_photo', r.cover_photo, 'cuisines', r.cuisines, 'food_type', r.food_type,
    'fssai_number', r.fssai_number, 'fssai_expiry', r.fssai_expiry, 'gst_number', r.gst_number, 'gst_percent', r.gst_percent,
    'upi_id', r.upi_id, 'pay_when', r.pay_when, 'agreement_signed', r.agreement_signed,
    'my_phone', (select phone from restaurant_logins where user_id = auth.uid() and active limit 1),
    'logins', (select coalesce(jsonb_agg(jsonb_build_object('phone', l.phone, 'name', l.name, 'logged_in', l.user_id is not null)
                 order by l.created_at), '[]') from restaurant_logins l where l.restaurant_id = v_id and l.active)
  );
end
$$;
revoke all on function public.restaurant_profile() from public, anon;
grant execute on function public.restaurant_profile() to authenticated;

-- "Delete my login": this phone's number stops being a login (the owner can add it again) and its tokens go.
create or replace function public.restaurant_delete_my_login() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_restaurant() then raise exception 'Restaurant logins only.'; end if;
  delete from device_tokens where user_id = auth.uid() and app in ('restaurant', 'partner');
  update restaurant_logins set active = false, user_id = null where user_id = auth.uid();
end
$$;
revoke all on function public.restaurant_delete_my_login() from public, anon;
grant execute on function public.restaurant_delete_my_login() to authenticated;

notify pgrst, 'reload schema';

-- Check: is the timer on?
select jobname, schedule, active from cron.job where jobname = 'jholzo-restaurant';
