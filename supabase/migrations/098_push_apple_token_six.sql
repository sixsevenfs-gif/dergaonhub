-- 098: iPhone notifications stop failing with "Apple 429 TooManyProviderTokenUpdates", and 6 notifications can be
-- scheduled at once (was 5).
-- Why they failed: push-notify signs a fresh Apple key token whenever it starts, and it sent to 20 phones at once,
-- each signing its own. Apple allows a new token only about once every 20 minutes, so it refused the iPhones
-- (Android goes through Firebase and was fine). Now the token is kept here and every run of push-notify uses the
-- same one for 45 minutes. Only push-notify (the server key) reads or writes this table.
-- Run once in Supabase → SQL Editor, after 078. Then deploy push-notify again. Safe to run again.

create table if not exists public.push_apple_token (
  id int primary key default 1 check (id = 1),
  token text not null default '',
  made_at timestamptz not null default 'epoch'
);
insert into public.push_apple_token (id) values (1) on conflict (id) do nothing;
alter table public.push_apple_token enable row level security;
-- No policies: only the service role (push-notify) can use it.
revoke all on public.push_apple_token from anon, authenticated;

-- The owner's rules for a scheduled one: a time from 2 minutes to 60 days ahead, and at most 6 waiting.
create or replace function public.push_campaign_schedule_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status <> 'scheduled' then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'scheduled' and new.send_at is not distinct from old.send_at then return new; end if;
  if new.send_at is null then raise exception 'Choose the date and time to send it.'; end if;
  if new.send_at < now() + interval '1 minute' then raise exception 'Choose a time at least 2 minutes from now.'; end if;
  if new.send_at > now() + interval '60 days' then raise exception 'Choose a time within the next 60 days.'; end if;
  if (select count(*) from push_campaigns where status = 'scheduled' and id <> new.id) >= 6 then
    raise exception 'You can schedule at most 6 notifications. Cancel one, or wait until one is sent.';
  end if;
  new.tries := 0;
  new.kicked_at := null;
  return new;
end
$$;

notify pgrst, 'reload schema';

select (select count(*) from public.push_campaigns where status = 'scheduled') as scheduled_now;
