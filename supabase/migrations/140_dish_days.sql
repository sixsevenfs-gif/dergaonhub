-- Update 140: a dish for some days of the week only ("Pav Bhaji only on Sundays").
--  * food_menu_items.days: 0 = Sunday … 6 = Saturday, by India's date. Empty = every day, as before.
--  * On other days the dish shows as not available, with "Only on Sundays." in its description, in every app
--    version and on the website, and an order with it from an old cart is refused.
--  * The Available switch still works on top of it: off means off on its days too.
-- Set in Admin → Food → Restaurants → Menu → the dish. Run once in Supabase → SQL Editor. Safe to run again.

alter table public.food_menu_items add column if not exists days smallint[];
alter table public.food_menu_items drop constraint if exists food_menu_items_days_ok;
alter table public.food_menu_items add constraint food_menu_items_days_ok check (days is null or (days <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[] and cardinality(days) between 1 and 7));

-- Is the dish made today (or on the day of p_at)?
create or replace function public.dish_day_ok(p_days smallint[], p_at timestamptz default now()) returns boolean
language sql stable set search_path = public as $$
  select p_days is null or extract(dow from p_at at time zone 'Asia/Kolkata')::smallint = any (p_days)
$$;

-- "Only on Sundays." / "Only on Saturdays and Sundays." / '' for every day. Monday first.
create or replace function public.dish_days_text(p_days smallint[]) returns text
language sql immutable set search_path = public as $$
  select case when p_days is null or cardinality(p_days) >= 7 or cardinality(p_days) = 0 then ''
    else 'Only on ' || coalesce(nullif(array_to_string(a[1:n - 1], ', '), '') || ' and ', '') || a[n] || '.' end
  from (select array_agg(x.name order by x.o) a, count(*)::int n
          from (select distinct (array['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'])[d + 1] as name, (d + 6) % 7 as o from unnest(p_days) d) x) z
$$;

-- The menu the apps read, and the order itself: the same function with only this condition added.
do $$
declare
  f record;
  v text;
begin
  select p.oid, pg_get_functiondef(p.oid) def into strict f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'food_live';
  if position('dish_day_ok' in f.def) = 0 then
    v := replace(replace(f.def, '''available'', m.available,', '''available'', m.available and public.dish_day_ok(m.days),'),
      '''description'', m.description,', '''description'', btrim(concat_ws('' '', nullif(btrim(m.description), ''''), nullif(public.dish_days_text(m.days), ''''))),');
    if v not like '%m.available and public.dish_day_ok(m.days),%' or v not like '%dish_days_text(m.days)%' then raise exception 'food_live is not as expected'; end if;
    execute v;
  end if;
  select p.oid, pg_get_functiondef(p.oid) def into strict f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'place_food_order';
  if position('dish_day_ok' in f.def) = 0 then
    v := replace(f.def, 'and restaurant_id = r.id and available and btrim(name) <> ''''', 'and restaurant_id = r.id and available and public.dish_day_ok(days) and btrim(name) <> ''''');
    if v not like '%public.dish_day_ok(days)%' then raise exception 'place_food_order is not as expected'; end if;
    execute v;
  end if;
end
$$;

grant execute on function public.dish_day_ok(smallint[], timestamptz), public.dish_days_text(smallint[]) to anon, authenticated;
notify pgrst, 'reload schema';
