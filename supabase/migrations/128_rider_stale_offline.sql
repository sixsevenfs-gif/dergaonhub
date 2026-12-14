-- 128: a rider whose app has gone quiet is no longer counted as "online" for new orders.
--  Before: a rider stayed online until 15 minutes without a location fix (rider_tick), and new orders rang only
--  online riders. If the app was killed or the phone restarted, orders rang nobody for up to 15 minutes, and the
--  "when nobody is available, everyone rings" rule never kicked in, because the database still saw one online.
--  Now:
--   1. partner_ping(): the new Partner apps say "still here" on every refresh (also with no location permission).
--   2. A rider counts as available only with a sign from the app in the last 4 minutes (rider_available,
--      any_rider_available; push-notify does the same).
--   3. rider_tick (every minute) sets such a rider offline after 5 minutes instead of 15, and logs why.
-- Riders who never used the new app (uses_app = false) are not touched: they always ring, as before.
-- Safe to run again.

create or replace function public.partner_ping(p_version text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r riders;
begin
  if auth.uid() is null then raise exception 'Please log in again.'; end if;
  select * into r from riders where user_id = auth.uid();
  if r.user_id is null or not r.active then raise exception 'Delivery partners only.'; end if;
  update riders set last_seen = now(), uses_app = true,
    app_version = left(coalesce(nullif(p_version, ''), app_version), 20)
  where user_id = r.user_id;
  return jsonb_build_object('online', r.online);
end
$$;
revoke all on function public.partner_ping(text) from public, anon;
grant execute on function public.partner_ping(text) to authenticated;

-- A sign from the app in the last 4 minutes (a ping, a location, going online).
create or replace function public.rider_fresh(p_last_seen timestamptz, p_online_at timestamptz) returns boolean
language sql stable as $$
  select coalesce(p_last_seen, p_online_at) is not null and coalesce(p_last_seen, p_online_at) > now() - interval '4 minutes'
$$;

create or replace function public.rider_available(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from riders where user_id = p_user and active and role = 'rider'
                 and (not uses_app or (online and rider_fresh(last_seen, online_at))))
$$;
create or replace function public.any_rider_available() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from riders where active and role = 'rider'
                 and (not uses_app or (online and rider_fresh(last_seen, online_at))))
$$;
revoke all on function public.rider_available(uuid), public.any_rider_available() from public, anon;
grant execute on function public.rider_available(uuid), public.any_rider_available() to authenticated, service_role;

create or replace function public.rider_tick() returns void
language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  perform rider_ring_tick();
  for r in select user_id from riders where online and coalesce(last_seen, online_at, now()) < now() - interval '5 minutes' loop
    update riders set online = false where user_id = r.user_id;
    perform ops_log('rider', r.user_id, 'location_lost', '', null,
      'No signal from the app for 5 minutes (app closed, phone off or no internet): set offline.');
  end loop;
  delete from rider_locations where at < now() - interval '7 days';
end
$$;
revoke all on function public.rider_tick() from public, anon, authenticated;

notify pgrst, 'reload schema';
