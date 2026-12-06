-- 112: who delivered what, written by itself from each person's login.
-- Admin → Hisaab → Deliveries: for any dates (today, this month, from–to) every person's days worked, orders
-- delivered (grocery and food), cash collected and each order, with the time.
-- Each team login (Admin → Settings → Team) is linked once to its person in Hisaab → People (Babu's login → Babu).
-- From then on every order that login marks Delivered is ticked in Hisaab's day book for that person by itself
-- (orders the owner already ticked by hand stay as they are), so "days worked" keeps counting from what is there.
-- Linking also ticks that login's earlier deliveries that nobody ticked yet.
-- A day is an India date (midnight to midnight).
-- Run once in Supabase → SQL Editor, after 111. Safe to run again.

alter table public.book_people add column if not exists rider_id uuid unique references auth.users on delete set null;

-- Tick one delivered order for the person linked to the login that delivered it (never over a hand tick).
create or replace function public.book_auto_tick(p_kind text, p_order_id uuid, p_number text, p_rider uuid, p_at timestamptz)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_person uuid := (select id from book_people where rider_id = p_rider and p_rider is not null);
begin
  if v_person is null then return; end if;
  insert into book_deliveries (order_kind, order_id, order_number, day, person_id)
  values (p_kind, p_order_id, coalesce(p_number, ''), (coalesce(p_at, now()) at time zone 'Asia/Kolkata')::date, v_person)
  on conflict (order_kind, order_id) do nothing;
end
$$;
revoke execute on function public.book_auto_tick(text, uuid, text, uuid, timestamptz) from public, anon, authenticated;

create or replace function public.orders_book_tick() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'completed' and old.status is distinct from 'completed' and new.delivered_by is not null then
    perform book_auto_tick('grocery', new.id, new.order_number, new.delivered_by, new.completed_at);
  end if;
  return null;
exception when others then
  return null;   -- the day book must never stop a delivery
end
$$;
drop trigger if exists orders_book_tick on public.orders;
create trigger orders_book_tick after update of status on public.orders
  for each row execute function public.orders_book_tick();
revoke execute on function public.orders_book_tick() from public, anon, authenticated;

create or replace function public.food_orders_book_tick() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'delivered' and old.status is distinct from 'delivered' and new.delivered_by is not null then
    perform book_auto_tick('food', new.id, new.order_number, new.delivered_by, new.delivered_at);
  end if;
  return null;
exception when others then
  return null;
end
$$;
drop trigger if exists food_orders_book_tick on public.food_orders;
create trigger food_orders_book_tick after update of status on public.food_orders
  for each row execute function public.food_orders_book_tick();
revoke execute on function public.food_orders_book_tick() from public, anon, authenticated;

-- Link a team login to a Hisaab person (or unlink with null), and tick that login's earlier deliveries.
create or replace function public.book_link_rider(p_person uuid, p_rider uuid) returns int
language plpgsql security definer set search_path = public as $$
declare
  n int := 0;
  m int := 0;
begin
  if not is_admin() then raise exception 'Only the owner can do this.'; end if;
  update book_people set rider_id = null where rider_id = p_rider and p_rider is not null and id <> p_person;
  update book_people set rider_id = p_rider where id = p_person;
  if p_rider is null then return 0; end if;
  insert into book_deliveries (order_kind, order_id, order_number, day, person_id)
  select 'grocery', o.id, o.order_number, (coalesce(o.completed_at, o.created_at) at time zone 'Asia/Kolkata')::date, p_person
    from orders o where o.status = 'completed' and o.delivered_by = p_rider
  on conflict (order_kind, order_id) do nothing;
  get diagnostics n = row_count;
  insert into book_deliveries (order_kind, order_id, order_number, day, person_id)
  select 'food', f.id, f.order_number, (coalesce(f.delivered_at, f.created_at) at time zone 'Asia/Kolkata')::date, p_person
    from food_orders f where f.status = 'delivered' and f.delivered_by = p_rider
  on conflict (order_kind, order_id) do nothing;
  get diagnostics m = row_count;
  return n + m;
end
$$;
revoke execute on function public.book_link_rider(uuid, uuid) from public, anon;
grant execute on function public.book_link_rider(uuid, uuid) to authenticated;

-- Every delivered order of these India dates: who (Hisaab person, or the login when it isn't linked), when, money.
create or replace function public.admin_deliveries(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner can see this.'; end if;
  return (select coalesce(jsonb_agg(x order by x->>'at'), '[]') from (
    select jsonb_build_object(
      'kind', d.kind, 'number', d.num, 'day', d.dday, 'at', d.ts, 'total', d.total, 'payment', d.payment, 'cash', d.cash,
      'who_key', case when bd.person_id is not null then 'p:' || bd.person_id when lp.id is not null then 'p:' || lp.id else 'l:' || coalesce(d.rider::text, '') end,
      'who', coalesce(bp.name, lp.name, (select r.name from riders r where r.user_id = d.rider), 'Not known'),
      'login', coalesce((select r.name from riders r where r.user_id = d.rider), ''),
      'by_hand', bd.person_id is not null and (lp.id is null or bd.person_id <> lp.id)
    ) x
    from (
      select 'grocery'::text kind, o.id, o.order_number num, o.delivered_by rider, coalesce(o.completed_at, o.created_at) ts,
             (coalesce(o.completed_at, o.created_at) at time zone 'Asia/Kolkata')::date dday, o.total::numeric total,
             o.payment_method payment, case when o.payment_method = 'cash' then coalesce(nullif(o.cash_collected, 0), o.total) else 0 end::numeric cash
        from orders o where o.status = 'completed'
         and (coalesce(o.completed_at, o.created_at) at time zone 'Asia/Kolkata')::date between p_from and p_to
      union all
      select 'food', f.id, f.order_number, f.delivered_by, coalesce(f.delivered_at, f.created_at),
             (coalesce(f.delivered_at, f.created_at) at time zone 'Asia/Kolkata')::date, f.total::numeric,
             f.payment_method, case when f.payment_method = 'cash' then f.total else 0 end::numeric
        from food_orders f where f.status = 'delivered'
         and (coalesce(f.delivered_at, f.created_at) at time zone 'Asia/Kolkata')::date between p_from and p_to
    ) d
    left join book_deliveries bd on bd.order_kind = d.kind and bd.order_id = d.id
    left join book_people bp on bp.id = bd.person_id
    left join book_people lp on lp.rider_id = d.rider and d.rider is not null
  ) t);
end
$$;
revoke execute on function public.admin_deliveries(date, date) from public, anon;
grant execute on function public.admin_deliveries(date, date) to authenticated;

-- The team logins with their linked Hisaab person, for the link list on the Deliveries page.
create or replace function public.admin_rider_links() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner can see this.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('rider_id', r.user_id, 'name', r.name, 'role', r.role, 'active', r.active,
            'person_id', (select p.id from book_people p where p.rider_id = r.user_id)) order by r.active desc, r.name), '[]')
          from riders r where r.role in ('rider', 'collector'));
end
$$;
revoke execute on function public.admin_rider_links() from public, anon;
grant execute on function public.admin_rider_links() to authenticated;

notify pgrst, 'reload schema';
