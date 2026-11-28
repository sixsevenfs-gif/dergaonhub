-- 083: the Partner app rings for a new order even when it is closed, and safer app notifications.
--  1. The Partner app (version 1.2) saves its own Firebase token (save_partner_token). A new food order, a new
--     grocery order for the riders, or a grocery order given to a rider sends that phone a silent, high-priority
--     message; it wakes the app, which looks for orders and rings (the call screen for food). Before, the app
--     only asked every few seconds, and many phones stop that when the app is swiped away.
--  2. Customer notifications (offers, "All customers", counts in the admin) never go to the Partner app.
--  3. pg_net (what lets the database call push-notify) is switched on if it was off; without it no order update
--     ever left the database.
-- Run once in Supabase → SQL Editor, after 082. Safe to run again; nothing is deleted.
-- Then deploy push-notify again (the command is at the top of supabase/functions/push-notify/index.ts).
-- The check at the end shows whether the database can reach push-notify and what it answered lately.

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
end
$$;

/* ---------- 1. which app a token belongs to ---------- */

alter table public.device_tokens add column if not exists app text not null default 'customer';
alter table public.device_tokens drop constraint if exists device_tokens_app_check;
alter table public.device_tokens add constraint device_tokens_app_check check (app in ('customer', 'partner'));
create index if not exists device_tokens_partner on public.device_tokens (user_id) where app = 'partner';

-- The Partner app calls this after the rider logs in, and again now and then so the token stays fresh.
create or replace function public.save_partner_token(p_token text, p_app_version text default '')
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please log in again.'; end if;
  if not is_staff() then raise exception 'Delivery partners only.'; end if;
  if coalesce(length(p_token), 0) not between 20 and 4096 or p_token ~ '\s' then raise exception 'Bad token.'; end if;
  insert into device_tokens (token, phone, user_id, platform, env, app_version, app, updated_at)
  values (p_token, '', auth.uid(), 'android', 'prod', left(coalesce(p_app_version, ''), 20), 'partner', now())
  on conflict (token) do update set phone = '', user_id = excluded.user_id, platform = 'android', env = 'prod',
    app_version = excluded.app_version, app = 'partner', updated_at = now();
end
$$;
revoke all on function public.save_partner_token(text, text) from public, anon;
grant execute on function public.save_partner_token(text, text) to authenticated;

-- The customer apps' tokens stay customer tokens (a token is one app on one phone; this only keeps it tidy).
create or replace function public.save_device_token(p_token text, p_phone text default '', p_platform text default 'android',
  p_env text default 'prod', p_app_version text default '')
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_phone text := case when coalesce(p_phone, '') ~ '^[0-9]{10}$' and owns_phone(p_phone) then p_phone else '' end;
begin
  if auth.uid() is null then raise exception 'Please reload the app.'; end if;
  if coalesce(length(p_token), 0) not between 20 and 4096 or p_token ~ '\s' then raise exception 'Bad token.'; end if;
  insert into device_tokens (token, phone, user_id, platform, env, app_version, app, updated_at)
  values (p_token, v_phone, auth.uid(), case when p_platform = 'ios' then 'ios' else 'android' end,
          case when p_env = 'dev' then 'dev' else 'prod' end, left(coalesce(p_app_version, ''), 20), 'customer', now())
  on conflict (token) do update set phone = excluded.phone, user_id = excluded.user_id, platform = excluded.platform,
    env = excluded.env, app_version = excluded.app_version, app = 'customer', updated_at = now();
end
$$;
revoke all on function public.save_device_token(text, text, text, text, text) from public, anon;
grant execute on function public.save_device_token(text, text, text, text, text) to authenticated;

/* ---------- 2. offers and counts: customer apps only ---------- */

create or replace function public.push_campaign_targets(p_audience text, p_phones text[] default '{}')
returns table (token text, platform text, env text)
language sql stable security definer set search_path = public as $$
  select d.token, d.platform, d.env from device_tokens d
  where d.app = 'customer' and case p_audience
    when 'all' then true
    when 'android' then d.platform = 'android'
    when 'ios' then d.platform = 'ios'
    when 'grocery' then d.phone <> '' and exists (select 1 from orders o where o.status <> 'cancelled'
                         and (o.customer_phone = d.phone or o.ordered_by_phone = d.phone))
    when 'food' then d.phone <> '' and exists (select 1 from food_orders f where f.status <> 'cancelled' and f.customer_phone = d.phone)
    when 'customers' then d.phone <> '' and exists (select 1 from customers c where c.phone = d.phone and not c.blocked)
    when 'phones' then d.phone <> '' and d.phone = any (p_phones)
    when 'maintenance' then (d.user_id is not null and ('u:' || d.user_id::text) = any (p_phones)) or (d.phone <> '' and d.phone = any (p_phones))
    else false
  end
$$;
revoke all on function public.push_campaign_targets(text, text[]) from public, anon, authenticated;

create or replace function public.push_audience_size(p_audience text, p_phones text[] default '{}')
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  return jsonb_build_object(
    'audience', (select count(*) from push_campaign_targets(p_audience, p_phones)),
    'android', (select count(*) from device_tokens where app = 'customer' and platform = 'android'),
    'ios', (select count(*) from device_tokens where app = 'customer' and platform = 'ios'),
    'logged_in', (select count(*) from device_tokens where app = 'customer' and phone <> ''),
    'partner_apps', (select count(*) from device_tokens where app = 'partner'));
end
$$;
revoke all on function public.push_audience_size(text, text[]) from public, anon;
grant execute on function public.push_audience_size(text, text[]) to authenticated;

/* ---------- 3. wake the Partner app for new orders ---------- */

-- Tells push-notify which order changed; push-notify finds the riders (and the owner) who should hear it, the same
-- ones partner_alerts() shows it to, and wakes their Partner apps. Never stops the order itself.
create or replace function public.partner_alert_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_event text;
begin
  if tg_table_name = 'food_orders' then
    -- A new food order, or one a rider gave back: every rider's phone rings again.
    if new.status in ('placed', 'confirmed') and new.rider_id is null then
      v_event := case when tg_op = 'INSERT' then 'new' when old.rider_id is not null then 'free' end;
    end if;
  elsif new.status in ('placed', 'confirmed') then
    if tg_op = 'INSERT' then
      v_event := 'new';                                                       -- the owner; riders too when cash (confirmed)
    elsif new.status = 'confirmed' and old.status is distinct from 'confirmed' then
      v_event := 'confirmed';                                                 -- now the riders can take it
    elsif new.status = 'confirmed' and new.rider_id is not null and new.rider_id is distinct from old.rider_id then
      v_event := 'rider';                                                     -- given to one rider
    end if;
  end if;
  if v_event is null then return new; end if;
  perform net.http_post(
    url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/push-notify',
    body := jsonb_build_object('partner', tg_table_name, 'id', new.id, 'event', v_event),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
  return new;
exception when others then
  return new;
end
$$;
drop trigger if exists orders_partner_alert on public.orders;
create trigger orders_partner_alert after insert or update of status, rider_id on public.orders
  for each row execute function public.partner_alert_event();
drop trigger if exists food_orders_partner_alert on public.food_orders;
create trigger food_orders_partner_alert after insert or update of rider_id on public.food_orders
  for each row execute function public.partner_alert_event();

notify pgrst, 'reload schema';

/* ---------- check ---------- */

-- pg_net should say true. Then the last answers from push-notify (status 200 = it ran; read "content" for what it
-- sent: {"sent":1,...}, or the reason when nothing went out). Empty answers: no order changed in the last 6 hours.
select (select count(*) > 0 from pg_extension where extname = 'pg_net') as pg_net_on,
       (select count(*) from public.device_tokens where app = 'customer' and platform = 'android') as android_phones,
       (select count(*) from public.device_tokens where app = 'customer' and platform = 'ios') as iphones,
       (select count(*) from public.device_tokens where app = 'customer' and phone <> '') as logged_in_phones,
       (select count(*) from public.device_tokens where app = 'partner') as partner_apps;
