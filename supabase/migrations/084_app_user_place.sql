-- 084: where each app user is, in Admin → App → App users. When a customer turns on "Use current location" (or
-- puts the pin on their door at checkout), the app sends that point once; the owner sees the place, how sure the
-- phone was (GPS ± metres), the distance from the store and a map link. Only the latest point is kept per phone.
-- Run once in Supabase → SQL Editor, after 069. Safe to run again; nothing is deleted.

alter table public.app_installs
  add column if not exists place_lat double precision,
  add column if not exists place_lng double precision,
  add column if not exists place_accuracy_m int,
  add column if not exists place_label text not null default '',
  add column if not exists place_how text not null default '',      -- 'gps' (current location) or 'pin' (moved by hand)
  add column if not exists place_km numeric(6, 1),                  -- road distance from the store (straight line × 1.3)
  add column if not exists place_at timestamptz;

-- The app calls this; it only changes its own phone's row (the id the app made, from the login that made it).
create or replace function public.app_place(p_install_id uuid, p_lat double precision, p_lng double precision,
  p_accuracy int default null, p_label text default '', p_how text default 'gps')
returns void
language plpgsql security definer set search_path = public as $$
declare
  s record;
  v_km numeric;
begin
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then return; end if;
  select lat, lng into s from store_settings limit 1;
  if s.lat is not null and s.lng is not null then
    v_km := round((2 * 6371 * asin(sqrt(
      power(sin(radians(p_lat - s.lat) / 2), 2) +
      cos(radians(s.lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - s.lng) / 2), 2))) * 1.3)::numeric, 1);
  end if;
  update app_installs set
    place_lat = p_lat, place_lng = p_lng,
    place_accuracy_m = case when p_accuracy between 0 and 100000 then p_accuracy end,
    place_label = left(trim(coalesce(p_label, '')), 120),
    place_how = case when p_how = 'pin' then 'pin' else 'gps' end,
    place_km = v_km, place_at = now()
  where id = p_install_id and (user_id is null or user_id = auth.uid() or auth.uid() is null);
end
$$;
revoke all on function public.app_place(uuid, double precision, double precision, int, text, text) from public;
grant execute on function public.app_place(uuid, double precision, double precision, int, text, text) to anon, authenticated;

notify pgrst, 'reload schema';

select count(*) filter (where place_at is not null) as phones_with_place, count(*) as phones from public.app_installs;
