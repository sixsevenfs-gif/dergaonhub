-- 092: choose which order messages go on WhatsApp, the "Order cancelled" message, and WhatsApp broadcasts.
-- 1. Admin → App → WhatsApp: a switch per automatic order message. The app already sends a free notification for
--    every step, so WhatsApp (₹0.115 a message) starts with only "Order confirmed" and "Order cancelled" on.
--    "On the way" and the delivered bill are off: the rider page then only marks the step, no WhatsApp.
-- 2. "Order cancelled" (template order_cancelled) goes out by itself when Jholzo cancels an order. Not when the
--    customer cancelled it, and not for an unpaid pay-now order that expired.
-- 3. Broadcasts (template messages to many numbers at once, sent by the wa-broadcast function): who to send to,
--    each number once per broadcast, and a do-not-send list.
-- Run once in Supabase → SQL Editor, after 091. Then deploy notify-whatsapp again and wa-broadcast (README).
-- Safe to run again; your switch choices stay as they are.

-- 1. Which order messages go on WhatsApp ---------------------------------------------------------------------------
alter table public.store_settings add column if not exists wa_kinds text[] not null default '{placed,cancelled}';

alter table public.order_messages drop constraint if exists order_messages_kind_check;
alter table public.order_messages add constraint order_messages_kind_check
  check (kind in ('placed', 'on_the_way', 'arriving', 'delivered', 'cancelled'));

create or replace function public.wa_kind_on(p_kind text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select whatsapp_auto and p_kind = any (wa_kinds) from store_settings where id = 1), false)
$$;
revoke execute on function public.wa_kind_on(text) from public, anon, authenticated;

create or replace function public.whatsapp_notify() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Pay-now UPI orders wait for the payment check; the owner sends that confirmation.
  if new.payment_method = 'upi_now' or not wa_kind_on('placed') then
    return new;
  end if;
  perform net.http_post(
    url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/notify-whatsapp',
    body := jsonb_build_object('order_id', new.id, 'kind', 'placed'),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
  return new;
exception when others then
  return new;
end
$$;
revoke execute on function public.whatsapp_notify() from public, anon, authenticated;

create or replace function public.whatsapp_notify_delivered() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status <> 'completed' or old.status = 'completed' or not wa_kind_on('delivered') then
    return new;
  end if;
  perform net.http_post(
    url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/notify-whatsapp',
    body := jsonb_build_object('order_id', new.id, 'kind', 'delivered'),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
  return new;
exception when others then
  return new;
end
$$;
revoke execute on function public.whatsapp_notify_delivered() from public, anon, authenticated;

-- 2. "Order cancelled" ----------------------------------------------------------------------------------------------
create or replace function public.whatsapp_notify_cancelled() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status <> 'cancelled' or old.status = 'cancelled' or not wa_kind_on('cancelled')
     or new.cancel_reason in ('Cancelled by customer', 'Expired')
     or (new.payment_method = 'upi_now' and coalesce(new.payment_status, '') <> 'paid') then
    return new;
  end if;
  perform net.http_post(
    url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/notify-whatsapp',
    body := jsonb_build_object('order_id', new.id, 'kind', 'cancelled'),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
  return new;
exception when others then
  return new;
end
$$;
revoke execute on function public.whatsapp_notify_cancelled() from public, anon, authenticated;

drop trigger if exists orders_whatsapp_cancelled on public.orders;
create trigger orders_whatsapp_cancelled after update of status on public.orders
  for each row execute function public.whatsapp_notify_cancelled();

-- 3. Broadcasts -----------------------------------------------------------------------------------------------------
create table if not exists public.wa_campaigns (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  template text not null check (template ~ '^[a-z0-9_]+$'),
  lang text not null default 'en',
  category text not null default 'marketing' check (category in ('marketing', 'utility')),
  header_image text not null default '',
  name_param boolean not null default true,       -- {{1}} is the person's first name
  params jsonb not null default '[]',              -- the other {{2}}, {{3}}… values, the same for everyone
  audience jsonb not null default '{}',
  total int not null default 0,
  sent int not null default 0,
  failed int not null default 0
);
alter table public.wa_campaigns enable row level security;
drop policy if exists "owner manages wa campaigns" on public.wa_campaigns;
create policy "owner manages wa campaigns" on public.wa_campaigns for all using (is_admin()) with check (is_admin());

create table if not exists public.wa_sends (
  campaign_id uuid not null references public.wa_campaigns on delete cascade,
  phone text not null check (phone ~ '^[0-9]{10}$'),
  name text not null default '',
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed')),
  error text not null default '',
  message_id text not null default '',
  at timestamptz,
  primary key (campaign_id, phone)
);
create index if not exists wa_sends_queued on public.wa_sends (campaign_id) where status = 'queued';
alter table public.wa_sends enable row level security;
drop policy if exists "owner reads wa sends" on public.wa_sends;
create policy "owner reads wa sends" on public.wa_sends for select using (is_admin());

-- Numbers that said no (tapped "Stop promotions", or asked): never in a broadcast.
create table if not exists public.wa_optouts (
  phone text primary key check (phone ~ '^[0-9]{10}$'),
  at timestamptz not null default now(),
  note text not null default ''
);
alter table public.wa_optouts enable row level security;
drop policy if exists "owner manages wa optouts" on public.wa_optouts;
create policy "owner manages wa optouts" on public.wa_optouts for all using (is_admin()) with check (is_admin());

-- Who a broadcast reaches. p_kind: 'logins' (every number that logged in with the OTP), 'ordered' (placed at least
-- one order that was not cancelled), 'inactive' (ordered before, nothing in the last p_days days).
-- p_skip_app: leave out numbers that have the app (they get the free app notification instead).
-- Never: the do-not-send list and blocked customers.
create or replace function public.wa_audience_list(p_kind text, p_days int, p_skip_app boolean)
returns table (phone text, name text)
language sql stable security definer set search_path = public as $$
  with ord as (
    select x.phone, max(x.at) as last_at from (
      select customer_phone as phone, created_at as at from orders where status <> 'cancelled'
      union all
      select ordered_by_phone, created_at from orders where status <> 'cancelled' and coalesce(ordered_by_phone, '') <> ''
    ) x where x.phone ~ '^[0-9]{10}$' group by x.phone
  ),
  base as (
    select distinct v.phone from verified_phones v where p_kind = 'logins'
    union
    select o.phone from ord o where p_kind = 'ordered'
    union
    select o.phone from ord o where p_kind = 'inactive' and o.last_at < now() - make_interval(days => greatest(coalesce(p_days, 30), 1))
  )
  select b.phone,
         coalesce((select nullif(trim(c.name), '') from customers c where c.phone = b.phone),
                  (select nullif(trim(i.name), '') from app_installs i where i.phone = b.phone order by i.last_seen_at desc limit 1), '')
  from base b
  where b.phone ~ '^[0-9]{10}$'
    and not exists (select 1 from wa_optouts w where w.phone = b.phone)
    and not exists (select 1 from customers c where c.phone = b.phone and coalesce((to_jsonb(c) ->> 'blocked')::boolean, false))
    and not (coalesce(p_skip_app, true) and exists (
      select 1 from app_installs i where i.phone = b.phone and not coalesce((to_jsonb(i) ->> 'is_test')::boolean, false)))
$$;
revoke execute on function public.wa_audience_list(text, int, boolean) from public, anon, authenticated;

-- How many a choice reaches (Admin shows the count and the cost before sending).
create or replace function public.admin_wa_audience(p_kind text, p_days int default 30, p_skip_app boolean default true) returns int
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Admins only.'; end if;
  if p_kind not in ('logins', 'ordered', 'inactive') then raise exception 'Choose who to send to.'; end if;
  return (select count(*) from wa_audience_list(p_kind, p_days, p_skip_app));
end
$$;
revoke execute on function public.admin_wa_audience(text, int, boolean) from public, anon;
grant execute on function public.admin_wa_audience(text, int, boolean) to authenticated;

-- The people a choice reaches, by name (Admin shows the list before sending).
create or replace function public.admin_wa_audience_people(p_kind text, p_days int default 30, p_skip_app boolean default true)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Admins only.'; end if;
  if p_kind not in ('logins', 'ordered', 'inactive') then raise exception 'Choose who to send to.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('phone', a.phone, 'name', a.name) order by a.name = '', lower(a.name), a.phone)
                   from wa_audience_list(p_kind, p_days, p_skip_app) a), '[]'::jsonb);
end
$$;
revoke execute on function public.admin_wa_audience_people(text, int, boolean) from public, anon;
grant execute on function public.admin_wa_audience_people(text, int, boolean) to authenticated;

-- Makes a broadcast with everyone it reaches queued. The wa-broadcast function then sends the queue.
create or replace function public.admin_wa_campaign(
  p_template text, p_lang text, p_category text, p_header text, p_name_param boolean, p_params jsonb,
  p_kind text, p_days int, p_skip_app boolean
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c wa_campaigns;
  n int;
begin
  if not is_admin() then raise exception 'Admins only.'; end if;
  if p_kind not in ('logins', 'ordered', 'inactive') then raise exception 'Choose who to send to.'; end if;
  if coalesce(trim(p_template), '') !~ '^[a-z0-9_]+$' then raise exception 'Write the template name as in WhatsApp Manager (small letters, _).'; end if;
  if jsonb_typeof(coalesce(p_params, '[]'::jsonb)) <> 'array' then raise exception 'Bad values.'; end if;
  if exists (select 1 from jsonb_array_elements_text(coalesce(p_params, '[]'::jsonb)) v where trim(v) = '') then
    raise exception 'Fill every value ({{2}}, {{3}}…).';
  end if;
  insert into wa_campaigns (template, lang, category, header_image, name_param, params, audience)
  values (trim(p_template), coalesce(nullif(trim(p_lang), ''), 'en'), coalesce(p_category, 'marketing'), coalesce(trim(p_header), ''),
          coalesce(p_name_param, true), coalesce(p_params, '[]'::jsonb),
          jsonb_build_object('kind', p_kind, 'days', p_days, 'skip_app', coalesce(p_skip_app, true)))
  returning * into c;
  insert into wa_sends (campaign_id, phone, name)
  select c.id, a.phone, a.name from wa_audience_list(p_kind, p_days, p_skip_app) a
  on conflict do nothing;
  get diagnostics n = row_count;
  update wa_campaigns set total = n where id = c.id;
  if n = 0 then
    delete from wa_campaigns where id = c.id;
    raise exception 'Nobody to send to with this choice.';
  end if;
  return jsonb_build_object('id', c.id, 'total', n);
end
$$;
revoke execute on function public.admin_wa_campaign(text, text, text, text, boolean, jsonb, text, int, boolean) from public, anon;
grant execute on function public.admin_wa_campaign(text, text, text, text, boolean, jsonb, text, int, boolean) to authenticated;

-- For the wa-broadcast function only (service key): take the next numbers to send, so two runs at once never send
-- the same number twice (a run that died leaves "sending" rows, taken again after 10 minutes), then count.
create or replace function public.wa_claim_sends(p_campaign uuid, p_limit int) returns setof public.wa_sends
language sql security definer set search_path = public as $$
  update wa_sends s set status = 'sending', at = now()
  where (s.campaign_id, s.phone) in (
    select w.campaign_id, w.phone from wa_sends w
    where w.campaign_id = p_campaign and (w.status = 'queued' or (w.status = 'sending' and w.at < now() - interval '10 minutes'))
    order by w.phone limit greatest(p_limit, 1) for update skip locked)
  returning s.*
$$;
revoke execute on function public.wa_claim_sends(uuid, int) from public, anon, authenticated;
grant execute on function public.wa_claim_sends(uuid, int) to service_role;

create or replace function public.wa_campaign_tally(p_campaign uuid) returns jsonb
language sql security definer set search_path = public as $$
  with t as (
    select count(*) filter (where status = 'sent') as sent, count(*) filter (where status = 'failed') as failed,
           count(*) filter (where status in ('queued', 'sending')) as left_
    from wa_sends where campaign_id = p_campaign
  ), u as (
    update wa_campaigns c set sent = t.sent, failed = t.failed from t where c.id = p_campaign returning c.id
  )
  select jsonb_build_object('sent', t.sent, 'failed', t.failed, 'left', t.left_) from t
$$;
revoke execute on function public.wa_campaign_tally(uuid) from public, anon, authenticated;
grant execute on function public.wa_campaign_tally(uuid) to service_role;

notify pgrst, 'reload schema';
