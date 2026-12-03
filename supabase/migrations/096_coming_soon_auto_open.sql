-- 096: the Coming soon page ends by itself at the launch time (Admin → App → App status → Coming soon → date).
-- Before, it stayed until the owner switched it off. Now both apps open on their own within about a minute of
-- the launch time (they read launch_on every minute while the page shows). To keep it longer, move the date.
-- Run once in Supabase → SQL Editor, after 089. Safe to run again.

create or replace function public.launch_on(s public.store_settings)
returns boolean
language sql stable as $$
  select s.launch_switch
    and (s.launch_at is null or now() < s.launch_at)
    and case s.launch_for
      when 'android' then not public.request_from_iphone()
      when 'ios' then public.request_from_iphone()
      else true
    end
$$;

grant execute on function public.launch_on(public.store_settings) to anon, authenticated;

notify pgrst, 'reload schema';

-- Check: true now (before the launch time), false after it.
select launch_at, launch_on(s) as coming_soon_shows_now from public.store_settings s where id = 1;
