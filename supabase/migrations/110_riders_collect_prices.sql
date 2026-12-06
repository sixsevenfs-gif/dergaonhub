-- 110: one login per person can do both jobs. A Rider login can also open the price collector page (/collect).
-- Before, a person who collects prices and sometimes delivers needed two logins (one "Price collector", one "Rider"),
-- because the rider page lets in only Riders. Now make everyone who may deliver a "Rider" (Admin → Settings → Team);
-- they can still collect prices with the same login. "Price collector" stays for people who never deliver.
-- Run once in Supabase → SQL Editor, after 109. Safe to run again.

create or replace function public.is_collector() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from riders where user_id = auth.uid() and active and role in ('collector', 'rider'))
$$;
grant execute on function public.is_collector() to anon, authenticated;

notify pgrst, 'reload schema';
