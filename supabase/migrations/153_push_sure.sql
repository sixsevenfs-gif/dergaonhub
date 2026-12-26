-- Update 153: scheduled notifications that finish by themselves, and room for months of them.
--  * 200 can wait at once (40 before), up to 130 days ahead (60 before).
--  * push-notify writes down each phone it has reached (push_done). If it stops half way, or Firebase / Apple is busy, the
--    timer asks again and only the phones still missing get it (a hard stop can repeat it on the last 40 at most).
--  * It keeps trying for 3 hours after the time (before: 5 asks, about 10 minutes, and never once it had started).
-- Run once in Supabase → SQL Editor, after 152, then deploy push-notify. Safe to run again.

create table if not exists public.push_done (
  campaign uuid not null references public.push_campaigns (id) on delete cascade,
  token text not null,
  ok boolean not null,          -- false: this phone can't get it (the app was removed)
  primary key (campaign, token)
);
alter table public.push_done enable row level security;   -- no policy: only push-notify
revoke all on public.push_done from public, anon, authenticated;
grant all on public.push_done to service_role;
alter table public.push_campaigns add column if not exists beat_at timestamptz;   -- last sign of life while sending

create or replace function public.push_campaign_schedule_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status <> 'scheduled' then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'scheduled' and new.send_at is not distinct from old.send_at then return new; end if;
  if new.send_at is null then raise exception 'Choose the date and time to send it.'; end if;
  if new.send_at < now() + interval '1 minute' then raise exception 'Choose a time at least 2 minutes from now.'; end if;
  if new.send_at > now() + interval '130 days' then raise exception 'Choose a time within the next 130 days.'; end if;
  if (select count(*) from push_campaigns where status = 'scheduled' and id <> new.id) >= 200 then
    raise exception 'You can schedule at most 200 notifications. Cancel one, or wait until one is sent.';
  end if;
  new.tries := 0;
  new.kicked_at := null;
  return new;
end
$$;

-- The phones still to reach, read at the moment of sending: a customer who installed the app a minute ago is in it.
create or replace function public.push_campaign_people(p_campaign uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('token', t.token, 'platform', t.platform, 'env', t.env, 'name', coalesce(nullif(i.name, ''), nullif(c.name, ''), ''))), '[]')
    from push_campaigns p
    cross join lateral push_campaign_targets(p.audience, p.phones) t
    join device_tokens d on d.token = t.token
    left join lateral (select push_first_name(a.name) as name from app_installs a where d.phone <> '' and a.phone = d.phone and push_first_name(a.name) <> '' order by a.last_seen_at desc limit 1) i on true
    left join lateral (select push_first_name(x.name) as name from customers x where d.phone <> '' and x.phone = d.phone limit 1) c on true
   where p.id = p_campaign and not exists (select 1 from push_done n where n.campaign = p.id and n.token = t.token)
$$;
revoke all on function public.push_campaign_people(uuid) from public, anon, authenticated;
grant execute on function public.push_campaign_people(uuid) to service_role;

-- The end of one round. p_left phones could not be reached this time (busy, or out of time): the timer asks again in
-- 2 minutes, up to 6 rounds, or for 2 hours 45 minutes while nobody at all was reached. Then it is "sent", with the numbers.
create or replace function public.push_campaign_round(p_campaign uuid, p_left int, p_error text default '') returns text
language plpgsql security definer set search_path = public as $$
declare
  c push_campaigns%rowtype;
  v_ok int;
  v_no int;
begin
  select * into c from push_campaigns where id = p_campaign for update;
  if c.id is null or c.status not in ('queued', 'sending') then return coalesce(c.status, ''); end if;
  select count(*) filter (where ok), count(*) filter (where not ok) into v_ok, v_no from push_done where campaign = p_campaign;
  if p_left > 0 and c.send_at is not null and now() < c.send_at + interval '165 minutes' and (c.tries < 6 or v_ok = 0) then
    update push_campaigns set status = 'queued', kicked_at = now(), targeted = v_ok + v_no + p_left, sent = v_ok, failed = v_no + p_left, error = left(coalesce(p_error, ''), 300) where id = p_campaign;
    return 'queued';
  end if;
  update push_campaigns set status = case when v_ok = 0 and p_left > 0 then 'failed' else 'sent' end, targeted = v_ok + v_no + p_left, sent = v_ok, failed = v_no + p_left,
    error = case when coalesce(p_error, '') <> '' then left('Some did not go: ' || p_error, 300) else '' end, finished_at = now() where id = p_campaign;
  delete from push_done where campaign = p_campaign;
  return 'sent';
end
$$;
revoke all on function public.push_campaign_round(uuid, int, text) from public, anon, authenticated;
grant execute on function public.push_campaign_round(uuid, int, text) to service_role;

create or replace function public.push_send_due() returns int
language plpgsql security definer set search_path = public as $$
declare
  c record;
  n int := 0;
begin
  -- Started and then silent for 3 minutes (stopped half way): the phones still missing get it now.
  update push_campaigns set status = 'queued', kicked_at = null
  where status = 'sending' and send_at is not null and coalesce(beat_at, kicked_at) < now() - interval '3 minutes';
  -- 3 hours late: no more. One that reached some phones is "sent", with the real numbers.
  update push_campaigns p set status = case when d.ok > 0 then 'sent' else 'failed' end, sent = d.ok,
    error = case when d.ok > 0 then 'Stopped before the last phones' else 'Missed: the time passed more than 3 hours ago. ' || coalesce(p.error, '') end, finished_at = now()
  from (select q.id, (select count(*) from push_done x where x.campaign = q.id and x.ok) as ok from push_campaigns q where q.status in ('scheduled', 'queued')) d
  where d.id = p.id and p.status in ('scheduled', 'queued') and p.send_at is not null and p.send_at < now() - interval '3 hours';
  -- Its time has come.
  update push_campaigns set status = 'queued', tries = 0, kicked_at = null
  where status = 'scheduled' and send_at <= now();
  -- Ask push-notify (again after 2 minutes, while it hasn't started on it).
  for c in
    select id from push_campaigns
    where status = 'queued' and send_at is not null
      and (kicked_at is null or kicked_at < now() - interval '2 minutes')
    order by send_at
    for update skip locked
  loop
    update push_campaigns set tries = tries + 1, kicked_at = now(), beat_at = null where id = c.id;
    perform net.http_post(
      url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/push-notify',
      body := jsonb_build_object('scheduled', c.id),
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
    n := n + 1;
  end loop;
  return n;
end
$$;
revoke all on function public.push_send_due() from public, anon, authenticated;

notify pgrst, 'reload schema';
select public.push_timer_status() as scheduled_notifications_timer;   -- should say: on
