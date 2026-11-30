-- 089: the Coming soon page (076) for one kind of phone only: all apps, Android only or iPhone only
-- (Admin → App → App status). The apps stay as they are: they still read `launch_on` from store_settings, and the
-- server now answers per phone. The iPhone app's requests say "CFNetwork … Darwin" in their User-Agent, the
-- Android app's say "okhttp", so:
--   launch_switch  the owner's on/off (this was the launch_on column)
--   launch_for     'all' | 'android' | 'ios'
--   launch_on      no longer a column: a computed field that is true only when the switch is on AND this phone
--                  is one of the chosen kind. Asking from a browser counts as "not an iPhone app".
-- Run once in Supabase → SQL Editor, after 076. Safe to run again; nothing is deleted.

do $$ begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'store_settings' and column_name = 'launch_on')
     and not exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'store_settings' and column_name = 'launch_switch') then
    alter table public.store_settings rename column launch_on to launch_switch;
  end if;
end $$;

alter table public.store_settings
  add column if not exists launch_switch boolean not null default false,
  add column if not exists launch_for text not null default 'all';

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'store_settings_launch_for_ok') then
    alter table public.store_settings add constraint store_settings_launch_for_ok check (launch_for in ('all', 'android', 'ios'));
  end if;
end $$;

-- True when the request comes from the Jholzo iPhone app (URLSession: "Jholzo/3 CFNetwork/… Darwin/…").
create or replace function public.request_from_iphone()
returns boolean
language sql stable as $$
  select coalesce(
    (nullif(current_setting('request.headers', true), '')::json ->> 'user-agent') ~* '(cfnetwork|darwin)',
    false)
$$;

-- What both apps read as `launch_on` (select=launch_on,...): the owner's switch, for the chosen phones only.
create or replace function public.launch_on(s public.store_settings)
returns boolean
language sql stable as $$
  select s.launch_switch and case s.launch_for
    when 'android' then not public.request_from_iphone()
    when 'ios' then public.request_from_iphone()
    else true
  end
$$;

grant execute on function public.request_from_iphone() to anon, authenticated;
grant execute on function public.launch_on(public.store_settings) to anon, authenticated;

notify pgrst, 'reload schema';

select launch_switch, launch_for, launch_at from public.store_settings where id = 1;
