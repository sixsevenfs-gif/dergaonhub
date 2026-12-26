-- 148: which restaurant shows first in the app (owner, 2026-12-24).
--  Until now food_live() sent the restaurants A to Z. The apps keep the order they are sent (open restaurants first), so
--  the owner can change it from Admin → Food → Restaurants without an app update.
--  Three parts: "top" (the owner's order), then everyone else A to Z as before, then "bottom" (the owner's order).
--  Nothing changes until the owner moves a restaurant. A new restaurant comes in the A to Z part.
--  It is a table of its own, so moving a restaurant does not touch the restaurants themselves.
-- Run once in Supabase → SQL Editor. Safe to run again. With more than one town (update 147), afterwards:
--   select * from town_tools.sync('bokakhat');

create table if not exists public.food_list_order (
  id int primary key default 1 check (id = 1),
  top uuid[] not null default '{}',
  bottom uuid[] not null default '{}',
  updated_at timestamptz not null default now()
);
-- No policies on purpose: only the functions below read and write it.
alter table public.food_list_order enable row level security;
revoke all on public.food_list_order from anon, authenticated;

-- Below 0: top. 0: the A to Z part. Above 0: bottom.
create or replace function public.food_list_place(p_id uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(array_position(o.top, p_id) - 100000, array_position(o.bottom, p_id)) from food_list_order o where o.id = 1), 0)
$$;
revoke all on function public.food_list_place(uuid) from public, anon, authenticated;

-- food_live() is changed in place: updates 140 and 141 changed other lines of it.
do $$
declare
  v text;
begin
  select pg_get_functiondef(p.oid) into strict v from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'food_live';
  if position('food_list_place' in v) = 0 then
    v := replace(v, 'jsonb_agg(x.j order by x.name)', 'jsonb_agg(x.j order by public.food_list_place((x.j->>''id'')::uuid), x.name)');
    if v not like '%order by public.food\_list\_place((x.j->>''id'')::uuid), x.name)%' then raise exception 'food_live is not as expected'; end if;
    execute v;
  end if;
end
$$;

-- What the Admin page shows: the restaurants in the app, in exactly the order the app is sent.
create or replace function public.food_list_order_read() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_desk() then raise exception 'Team only.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'part', case when x.place < 0 then 'top' when x.place > 0 then 'bottom' else 'az' end) order by x.n), '[]')
    from (select (r.j ->> 'id')::uuid as id, food_list_place((r.j ->> 'id')::uuid) as place, r.n
          from jsonb_array_elements(food_live() -> 'restaurants') with ordinality r(j, n)) x);
end
$$;
revoke all on function public.food_list_order_read() from public, anon;
grant execute on function public.food_list_order_read() to authenticated;

-- The owner's order. Restaurants switched off right now keep their part (they come after the ones named here).
create or replace function public.food_list_order_save(p_top uuid[], p_bottom uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  o food_list_order;
  v_shown uuid[];
  v_top uuid[];
  v_bottom uuid[];
  v_was text;
  v_now text;
begin
  if not (is_admin() or is_executive()) then raise exception 'Only the owner or an executive can change this.'; end if;
  insert into food_list_order (id) values (1) on conflict (id) do nothing;
  select * into o from food_list_order where id = 1 for update;
  v_shown := array(select (r ->> 'id')::uuid from jsonb_array_elements(food_live() -> 'restaurants') r);

  -- Each restaurant once, and only real ones.
  v_top := array(select x.id from (select u.id, min(u.n) as n from (
      select t.id, t.n from unnest(p_top) with ordinality t(id, n)
      union all select t.id, 100000 + t.n from unnest(o.top) with ordinality t(id, n) where t.id <> all (v_shown)) u group by u.id) x
    where exists (select 1 from food_restaurants r where r.id = x.id) order by x.n);
  v_bottom := array(select x.id from (select u.id, min(u.n) as n from (
      select t.id, 100000 + t.n as n from unnest(p_bottom) with ordinality t(id, n)
      union all select t.id, t.n from unnest(o.bottom) with ordinality t(id, n) where t.id <> all (v_shown)) u group by u.id) x
    where x.id <> all (v_top) and exists (select 1 from food_restaurants r where r.id = x.id) order by x.n);

  if v_top is distinct from o.top or v_bottom is distinct from o.bottom then
    update food_list_order set top = v_top, bottom = v_bottom, updated_at = now() where id = 1;
    -- One line in the activity log, with names.
    begin
      select concat_ws(' · ', 'Top: ' || nullif((select string_agg(btrim(r.name), ', ' order by array_position(o.top, r.id)) from food_restaurants r where r.id = any (o.top)), ''),
                              'Bottom: ' || nullif((select string_agg(btrim(r.name), ', ' order by array_position(o.bottom, r.id)) from food_restaurants r where r.id = any (o.bottom)), '')),
             concat_ws(' · ', 'Top: ' || nullif((select string_agg(btrim(r.name), ', ' order by array_position(v_top, r.id)) from food_restaurants r where r.id = any (v_top)), ''),
                              'Bottom: ' || nullif((select string_agg(btrim(r.name), ', ' order by array_position(v_bottom, r.id)) from food_restaurants r where r.id = any (v_bottom)), ''))
        into v_was, v_now;
      insert into admin_activity (actor_id, actor_role, actor_name, area, entity, entity_id, label, action, changes)
      values (auth.uid(), coalesce(activity_actor() ->> 'role', ''), coalesce(activity_actor() ->> 'name', ''), 'catalog', 'food_restaurants', '', 'order in the app', 'update',
              jsonb_build_object('list_order', jsonb_build_array(v_was, v_now)));
    exception when others then null;      -- the log never stops the change
    end;
  end if;
  return food_list_order_read();
end
$$;
revoke all on function public.food_list_order_save(uuid[], uuid[]) from public, anon;
grant execute on function public.food_list_order_save(uuid[], uuid[]) to authenticated;
