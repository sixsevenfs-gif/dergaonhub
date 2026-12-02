-- 094: a "Viewer" login (Admin → Settings → Team → role Viewer): sees the dashboard like the order desk does
-- (Home, orders, products, top items, food orders and restaurants) plus the App part, and changes nothing by itself:
-- a change made there goes to the owner as a request (Admin → Approvals) and happens only when the owner approves.
-- How it is kept read-only, in the database itself (not just hidden buttons):
--   * every request a Viewer makes runs in a read-only transaction (PostgREST pre-request hook below), so any
--     insert, update or delete, even inside a function, fails;
--   * the Viewer gets the order desk's reading rights only inside such a read-only transaction; without it,
--     nothing (so if the hook were ever missing, a Viewer could not write as the desk either).
-- Never for a Viewer: buy prices and profit, Hisaab, Jholzo Money, payouts, settings, the team, the activity log,
-- WhatsApp, sending notifications, deleting. Edge functions that spend money (WhatsApp, broadcasts) check
-- is_staff / is_admin, which a Viewer is not.
-- Run once in Supabase → SQL Editor, after 093. Safe to run again.

alter table public.riders drop constraint if exists riders_role_check;
alter table public.riders add constraint riders_role_check check (role in ('rider', 'executive', 'collector', 'supplier', 'viewer'));

create or replace function public.is_viewer() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from riders where user_id = auth.uid() and active and role = 'viewer')
$$;
grant execute on function public.is_viewer() to anon, authenticated;

-- A Viewer reading inside a read-only transaction.
create or replace function public.viewer_reading() returns boolean
language sql stable security definer set search_path = public as $$
  select is_viewer() and coalesce(current_setting('transaction_read_only', true), 'off') = 'on'
$$;
grant execute on function public.viewer_reading() to anon, authenticated;

-- The order desk's rights (update 032), and a Viewer's reading.
create or replace function public.is_desk() returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or is_executive() or viewer_reading()
$$;

-- Every API request: a Viewer's is made read-only. Anyone else: nothing changes. Never fails a request.
create or replace function public.viewer_read_only() returns void
language plpgsql security definer set search_path = public as $$
declare
  v boolean := false;
begin
  begin
    v := is_viewer();
  exception when others then
    v := false;
  end;
  -- The one thing a Viewer may write: a change request for the owner to approve (below).
  if v and coalesce(current_setting('request.path', true), '') <> '/rpc/viewer_request_change' then
    perform set_config('transaction_read_only', 'on', true);
  end if;
end
$$;
grant execute on function public.viewer_read_only() to anon, authenticated;

-- Turn the hook on (only if no other pre-request hook is set; then this stops and changes nothing).
do $$
declare
  cur text;
begin
  select substring(c from position('=' in c) + 1) into cur
    from pg_roles r, unnest(coalesce(r.rolconfig, '{}')) c
   where r.rolname = 'authenticator' and c like 'pgrst.db_pre_request=%';
  if cur is not null and cur <> 'public.viewer_read_only' then
    raise exception 'Another pre-request hook (%) is already set. Nothing was changed; ask before running this.', cur;
  end if;
  execute 'alter role authenticator set pgrst.db_pre_request = ''public.viewer_read_only''';
end
$$;


-- Change requests: what a Viewer asked to change (the page's own call, replayed by the owner's Admin on Approve).
create table if not exists public.change_requests (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  by_id uuid not null default auth.uid(),
  by_name text not null default '',
  fn text not null,
  args jsonb not null default '[]',
  label text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'failed')),
  resolved_at timestamptz,
  note text not null default ''
);
create index if not exists change_requests_pending on public.change_requests (at desc) where status = 'pending';
alter table public.change_requests enable row level security;
drop policy if exists "owner manages change requests" on public.change_requests;
create policy "owner manages change requests" on public.change_requests for all using (is_admin()) with check (is_admin());
drop policy if exists "viewer reads own change requests" on public.change_requests;
create policy "viewer reads own change requests" on public.change_requests for select using (is_viewer() and by_id = auth.uid());

create or replace function public.viewer_request_change(p_fn text, p_args jsonb, p_label text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if not is_viewer() then raise exception 'Not allowed.'; end if;
  if p_fn not in ('updateProduct', 'setProductAvailable', 'confirmOrder', 'cancelOrder', 'assignRider', 'setPaused',
                  'saveAppControl', 'saveBanner', 'deleteBanner', 'sendPush', 'schedulePush', 'saveComingSoon',
                  'setFoodStatus', 'assignFoodRider') then
    raise exception 'Only the owner can change this.';
  end if;
  if octet_length(coalesce(p_args, '[]'::jsonb)::text) > 900000 then raise exception 'Too big.'; end if;
  if (select count(*) from change_requests where by_id = auth.uid() and status = 'pending') >= 50 then
    raise exception 'Many changes are already waiting for the owner.';
  end if;
  insert into change_requests (by_name, fn, args, label)
  values (coalesce((select nullif(trim(name), '') from riders where user_id = auth.uid()), 'Viewer'), p_fn,
          coalesce(p_args, '[]'::jsonb), left(coalesce(p_label, ''), 300))
  returning id into v_id;
  return v_id;
end
$$;
revoke execute on function public.viewer_request_change(text, jsonb, text) from public, anon;
grant execute on function public.viewer_request_change(text, jsonb, text) to authenticated;

-- App part: what the owner's App pages read, a Viewer may read too.
drop policy if exists "viewer reads app installs" on public.app_installs;
create policy "viewer reads app installs" on public.app_installs for select using (viewer_reading());
drop policy if exists "viewer reads push campaigns" on public.push_campaigns;
create policy "viewer reads push campaigns" on public.push_campaigns for select using (viewer_reading());
drop policy if exists "viewer reads banners" on public.app_banners;
create policy "viewer reads banners" on public.app_banners for select using (viewer_reading());


-- admin_app_overview (as in 069_support_app_users.sql; a Viewer may read it too)
create or replace function public.admin_app_overview()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_from timestamptz := (select app_count_from from store_settings where id = 1);
begin
  if not (is_admin() or viewer_reading()) then raise exception 'Not allowed.'; end if;
  return jsonb_build_object(
    'devices', (select jsonb_build_object(
        'total', count(*), 'android', count(*) filter (where platform = 'android'), 'ios', count(*) filter (where platform = 'ios'),
        'logged_in', count(*) filter (where logged_in), 'new_7d', count(*) filter (where first_seen_at > now() - interval '7 days'))
      from app_installs where env = 'prod' and not is_test and (v_from is null or first_seen_at >= v_from)),
    'versions', (select coalesce(jsonb_agg(jsonb_build_object('platform', platform, 'version', version, 'phones', phones)
        order by platform, phones desc), '[]')
      from (select platform, coalesce(nullif(app_version, ''), '?') as version, count(*) as phones
            from app_installs where env = 'prod' and not is_test and last_seen_at > now() - interval '30 days' group by 1, 2) v),
    'campaigns', (select jsonb_build_object('count_30d', count(*), 'sent_30d', coalesce(sum(sent), 0), 'failed_30d', coalesce(sum(failed), 0))
      from push_campaigns where created_at > now() - interval '30 days'),
    'last_campaign', (select to_jsonb(c) from (select title, body, created_at, sent, failed, audience, status
      from push_campaigns order by created_at desc limit 1) c),
    'banners', (select jsonb_build_object('total', count(*),
        'live', count(*) filter (where active and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now())),
        'grocery', count(*) filter (where place in ('grocery', 'both') and active and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now())),
        'food', count(*) filter (where place in ('food', 'both') and active and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now())))
      from app_banners)
  );
end
$$;

-- admin_app_users (as in 069_support_app_users.sql; a Viewer may read it too)
create or replace function public.admin_app_users() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_from timestamptz := (select app_count_from from store_settings where id = 1);
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not (is_admin() or viewer_reading()) then raise exception 'Not allowed.'; end if;
  return (with i as (select * from app_installs where env = 'prod' and not is_test and (v_from is null or first_seen_at >= v_from)),
               l as (select g.* from app_logins g join app_installs a on a.id = g.install_id
                     where a.env = 'prod' and not a.is_test and (v_from is null or g.at >= v_from))
  select jsonb_build_object(
    'count_from', v_from,
    'tg_app_users', (select tg_app_users from store_settings where id = 1),
    'installs', (select count(*) from i),
    'android', (select count(*) from i where platform = 'android'),
    'ios', (select count(*) from i where platform = 'ios'),
    'logged_in', (select count(*) from i where logged_in),
    'customers', (select count(distinct phone) from l),
    'today', (select count(*) from i where (first_seen_at at time zone 'Asia/Kolkata')::date = v_today),
    'new_7d', (select count(*) from i where first_seen_at > now() - interval '7 days'),
    'active_today', (select count(*) from i where (last_seen_at at time zone 'Asia/Kolkata')::date = v_today),
    'active_7d', (select count(*) from i where last_seen_at > now() - interval '7 days'),
    'logins_today', (select count(*) from l where (at at time zone 'Asia/Kolkata')::date = v_today),
    'test', (select count(*) from app_installs where is_test),
    'dev', (select count(*) from app_installs where env = 'dev'),
    'before', (select count(*) from app_installs where v_from is not null and first_seen_at < v_from),
    'by_day', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'installs', n, 'customers', c) order by d), '[]') from (
        select s.d::date as d,
          (select count(*) from i where (i.first_seen_at at time zone 'Asia/Kolkata')::date = s.d::date) as n,
          (select count(distinct l.phone) from l where (l.at at time zone 'Asia/Kolkata')::date = s.d::date
             and not exists (select 1 from app_logins e where e.phone = l.phone and e.at < l.at)) as c
        from generate_series(v_today - 29, v_today, interval '1 day') as s(d)) x),
    'versions', (select coalesce(jsonb_agg(jsonb_build_object('platform', platform, 'version', v, 'n', n) order by platform, n desc), '[]')
                 from (select platform, coalesce(nullif(app_version, ''), '?') as v, count(*) as n from i
                       where last_seen_at > now() - interval '30 days' group by 1, 2) x)
  ));
end
$$;

-- push_timer_status (as in 078_scheduled_push.sql; a Viewer may read it too)
create or replace function public.push_timer_status() returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v boolean;
begin
  if not (is_admin() or viewer_reading()) and auth.uid() is not null then raise exception 'Owner only.'; end if;
  if to_regclass('cron.job') is null then return 'missing'; end if;
  execute 'select active from cron.job where jobname = $1 limit 1' into v using 'jholzo-push-scheduled';
  return case when v is null then 'missing' when v then 'on' else 'off' end;
end
$$;

-- push_audience_size (as in 083_partner_push.sql; a Viewer may read it too)
create or replace function public.push_audience_size(p_audience text, p_phones text[] default '{}')
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_admin() or viewer_reading()) then raise exception 'Owner only.'; end if;
  return jsonb_build_object(
    'audience', (select count(*) from push_campaign_targets(p_audience, p_phones)),
    'android', (select count(*) from device_tokens where app = 'customer' and platform = 'android'),
    'ios', (select count(*) from device_tokens where app = 'customer' and platform = 'ios'),
    'logged_in', (select count(*) from device_tokens where app = 'customer' and phone <> ''),
    'partner_apps', (select count(*) from device_tokens where app = 'partner'));
end
$$;

-- Team: as in update 091, with the Viewer.
create or replace function public.admin_add_rider(p_email text, p_name text, p_phone text, p_role text default 'rider') returns void
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if not is_admin() then raise exception 'Admins only.'; end if;
  if coalesce(p_role, 'rider') not in ('rider', 'executive', 'collector', 'supplier', 'viewer') then
    raise exception 'Choose Rider, Executive, Price collector, Sabzi supplier or Viewer.';
  end if;
  select id into v_id from auth.users where lower(email) = lower(trim(p_email));
  if v_id is null then
    raise exception 'No login with this email yet. First create it in Supabase → Authentication → Users → Add user.';
  end if;
  if exists (select 1 from admins where user_id = v_id) then raise exception 'This is the owner login.'; end if;
  insert into riders (user_id, name, phone, role) values (v_id, trim(p_name), coalesce(trim(p_phone), ''), coalesce(p_role, 'rider'))
  on conflict (user_id) do update set name = excluded.name, phone = excluded.phone, role = excluded.role, active = true;
end
$$;
revoke execute on function public.admin_add_rider(text, text, text, text) from public, anon;
grant execute on function public.admin_add_rider(text, text, text, text) to authenticated;

notify pgrst, 'reload config';
notify pgrst, 'reload schema';
