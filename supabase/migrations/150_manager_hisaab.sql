-- Update 150: the manager's own Hisaab, the profit of every order, and what the owner sees of the manager.
--  * The manager's books start at zero on a day the owner chooses (1 January 2027), apart from the owner's Hisaab:
--    nothing of the owner's company balance is in them, and nothing of them is in the owner's.
--  * Profit of an order = what the customer paid − the restaurant's bill (or what the groceries cost) − what the rider
--    gets for this order (per order + petrol, from Pay). Salaries, bags, SMS and other costs are written as expenses.
--  * Balance = the last balance written + profit of the orders delivered since + money put in − expenses − taken out.
--  * The owner sees all of it, each thing the manager did with its time, when the panel was open, and what was left undone.
-- Run once in Supabase → SQL Editor, after 149. Safe to run again.
-- With more than one town (update 147), afterwards:  select * from town_tools.sync('bokakhat');

alter table public.managers add column if not exists last_seen timestamptz;

create table if not exists public.manager_books (
  id int primary key default 1 check (id = 1),
  start_day date not null default date '2027-01-01'
);
insert into public.manager_books (id) values (1) on conflict (id) do nothing;

create table if not exists public.manager_entries (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('balance', 'in', 'expense', 'out')),   -- balance: the balance written, counting starts again here
  amount numeric(12, 2) not null check (amount >= 0 and amount <= 10000000),
  day date not null,
  title text not null default '' check (char_length(title) <= 120),
  note text not null default '' check (char_length(note) <= 300),
  pay_id uuid unique,                    -- a rider's salary written in Pay: goes when that payment is undone
  by_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists manager_entries_day_idx on public.manager_entries (day);

-- When the panel was open, day by day.
create table if not exists public.manager_days (
  phone text not null,
  day date not null,
  first_seen timestamptz not null,
  last_seen timestamptz not null,
  minutes numeric(6, 1) not null default 0,
  primary key (phone, day)
);
alter table public.manager_books enable row level security;
alter table public.manager_entries enable row level security;
alter table public.manager_days enable row level security;
-- No policies: only the functions below.
revoke all on public.manager_books, public.manager_entries, public.manager_days from public, anon, authenticated;

/* ---------- the profit of an order ---------- */

create or replace function public.manager_orders(p_from timestamptz, p_to timestamptz)
returns table (kind text, id uuid, no text, at timestamptz, day date, name text, place text, total numeric, cost numeric, rider numeric, profit numeric, no_cost int, status text)
language sql stable security definer set search_path = public as $$
  with done as (
    select 'food'::text as kind, f.id, f.order_number as no, f.delivered_at as at, f.customer_name as name, f.restaurant_name as place, f.total::numeric as total,
           coalesce(f.restaurant_bill, f.menu_total, 0)
             + coalesce((select sum(coalesce(c.cost * i.qty, i.line_total)) from food_order_items i left join product_costs c on c.product_id = i.product_id where i.order_id = f.id and i.from_store), 0) as cost,
           coalesce((select count(*) from food_order_items i left join product_costs c on c.product_id = i.product_id where i.order_id = f.id and i.from_store and c.cost is null), 0)::int as no_cost,
           f.distance_km, 'delivered'::text as status
      from food_orders f where f.status = 'delivered' and f.delivered_at >= p_from and f.delivered_at < p_to
    union all
    -- Cancelled after the restaurant was paid: that money is lost.
    select 'food', f.id, f.order_number, coalesce(f.cancelled_at, f.created_at), f.customer_name, f.restaurant_name, 0, f.restaurant_paid, 0, null, 'cancelled'
      from food_orders f where f.status = 'cancelled' and coalesce(f.restaurant_paid, 0) > 0 and coalesce(f.cancelled_at, f.created_at) >= p_from and coalesce(f.cancelled_at, f.created_at) < p_to
    union all
    select 'grocery', o.id, o.order_number, o.completed_at, o.customer_name, 'Grocery', o.total - coalesce(o.refunded_amount, 0),
           x.cost, x.no_cost, o.distance_km, 'delivered'
      from orders o
      cross join lateral (select coalesce(sum(coalesce(k.cost * i.quantity, c.cost * i.quantity, i.line_total)), 0) as cost,
                                 count(*) filter (where k.cost is null and c.cost is null)::int as no_cost
                            from order_items i left join order_item_costs k on k.order_item_id = i.id left join product_costs c on c.product_id = i.product_id
                           where i.order_id = o.id) x
     where o.status = 'completed' and o.completed_at >= p_from and o.completed_at < p_to),
  r as (
    select d.*, coalesce((select round(p.per_order + p.petrol_per_km * coalesce(d.distance_km, 4), 2)
                            from book_deliveries b join pay_rates p on p.person_id = b.person_id and p.from_day <= b.day
                           where b.order_id = d.id and b.order_kind = d.kind and d.status = 'delivered' order by p.from_day desc limit 1), 0) as rider
      from done d)
  select r.kind, r.id, r.no, r.at, (r.at at time zone 'Asia/Kolkata')::date, r.name, r.place, r.total, r.cost, r.rider, r.total - r.cost - r.rider, r.no_cost, r.status from r
$$;
revoke all on function public.manager_orders(timestamptz, timestamptz) from public, anon, authenticated;

/* ---------- the Hisaab page ---------- */

create or replace function public.manager_hisaab(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_start date := (select start_day from manager_books where id = 1);
  v_from date := greatest(p_from, v_start);
  v_to date := least(p_to, v_today);
  v_set manager_entries;
  v_since timestamptz;
  v_balance numeric;
  v jsonb;
begin
  if not is_admin() then raise exception 'Only the owner or the manager can see this.'; end if;
  if p_to - p_from > 366 then raise exception 'Choose at most one year.'; end if;
  -- The balance now, whatever days are shown.
  select * into v_set from manager_entries where kind = 'balance' and day >= v_start order by created_at desc limit 1;
  v_since := coalesce(v_set.created_at, v_start::timestamp at time zone 'Asia/Kolkata');
  v_balance := coalesce(v_set.amount, 0)
    + coalesce((select sum(o.profit) from manager_orders(v_since, now()) o), 0)
    + coalesce((select sum(case kind when 'in' then amount else -amount end) from manager_entries
                 where kind <> 'balance' and day >= v_start and (v_set.id is null or created_at > v_set.created_at)), 0);
  with o as materialized (select * from manager_orders(v_from::timestamp at time zone 'Asia/Kolkata', (v_to + 1)::timestamp at time zone 'Asia/Kolkata') where v_from <= v_to),
  e as (select * from manager_entries where day between v_from and v_to),
  placed as (
    select 'food' as kind, (created_at at time zone 'Asia/Kolkata')::date as day, status = 'cancelled' as gone from food_orders
     where v_from <= v_to and created_at >= v_from::timestamp at time zone 'Asia/Kolkata' and created_at < (v_to + 1)::timestamp at time zone 'Asia/Kolkata'
    union all
    select 'grocery', (created_at at time zone 'Asia/Kolkata')::date, status = 'cancelled' from orders
     where v_from <= v_to and created_at >= v_from::timestamp at time zone 'Asia/Kolkata' and created_at < (v_to + 1)::timestamp at time zone 'Asia/Kolkata'),
  days as (select g::date as day from generate_series(v_from, v_to, interval '1 day') g),
  k as (select * from (values ('food'), ('grocery')) t(kind)),
  parts as (
    select d.day, k.kind, (select count(*) from placed p where p.day = d.day and p.kind = k.kind)::int as came,
           (select count(*) from placed p where p.day = d.day and p.kind = k.kind and p.gone)::int as cancelled,
           count(o.id) filter (where o.status = 'delivered')::int as delivered, coalesce(sum(o.total), 0) as sales, coalesce(sum(o.cost), 0) as cost,
           coalesce(sum(o.rider), 0) as rider, coalesce(sum(o.profit), 0) as profit
      from days d cross join k left join o on o.day = d.day and o.kind = k.kind group by d.day, k.kind),
  spent as (select day, sum(amount) as amount from e where kind = 'expense' group by day)
  select jsonb_build_object('today', v_today, 'start_day', v_start, 'started', v_today >= v_start, 'balance', round(v_balance, 2),
    'balance_set', case when v_set.id is null then null else jsonb_build_object('amount', v_set.amount, 'at', v_set.created_at) end,
    'no_cost_products', (select count(*) from products p where p.status = 'active' and not exists (select 1 from product_costs c where c.product_id = p.id)),
    'days', (select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'expenses', coalesce(s.amount, 0),
        'food', (select to_jsonb(p) - 'day' - 'kind' from parts p where p.day = d.day and p.kind = 'food'),
        'grocery', (select to_jsonb(p) - 'day' - 'kind' from parts p where p.day = d.day and p.kind = 'grocery')) order by d.day desc), '[]')
      from days d left join spent s on s.day = d.day),
    'orders', case when v_to - v_from <= 31 then (select coalesce(jsonb_agg(to_jsonb(o) order by o.at desc), '[]') from o) else '[]' end,
    'entries', (select coalesce(jsonb_agg(to_jsonb(e) order by e.created_at desc), '[]') from e)) into v;
  return v;
end
$$;

create or replace function public.manager_entry_add(p_kind text, p_amount numeric, p_day date, p_title text, p_note text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v uuid;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not is_admin() then raise exception 'Only the owner or the manager can do this.'; end if;
  if p_kind not in ('balance', 'in', 'expense', 'out') then raise exception 'Choose what this is.'; end if;
  if p_amount is null or p_amount < 0 or (p_amount = 0 and p_kind <> 'balance') then raise exception 'Write the amount.'; end if;
  if p_kind = 'expense' and btrim(coalesce(p_title, '')) = '' then raise exception 'Write what it was for.'; end if;
  if coalesce(p_day, v_today) > v_today then raise exception 'Pick today or a day before.'; end if;
  if coalesce(p_day, v_today) < (select start_day from manager_books where id = 1) then
    raise exception 'This Hisaab starts on %.', to_char((select start_day from manager_books where id = 1), 'FMDD Mon YYYY');
  end if;
  insert into manager_entries (kind, amount, day, title, note, by_name)
  values (p_kind, p_amount, case when p_kind = 'balance' then v_today else coalesce(p_day, v_today) end, left(btrim(coalesce(p_title, '')), 120), left(btrim(coalesce(p_note, '')), 300), coalesce(activity_actor() ->> 'name', ''))
  returning id into v;
  return v;
end
$$;

create or replace function public.manager_entry_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner or the manager can do this.'; end if;
  if exists (select 1 from manager_entries where id = p_id and pay_id is not null) then raise exception 'This is a salary from Rider pay. Undo it there.'; end if;
  delete from manager_entries where id = p_id;
end
$$;

-- A rider's salary the manager pays is an expense here by itself. Per order money and petrol are already in the profit.
create or replace function public.pay_to_manager_book() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    delete from manager_entries where pay_id = old.id;
    return old;
  end if;
  if new.kind = 'salary' and is_manager() and not is_owner() and new.paid_on >= (select start_day from manager_books where id = 1) then
    insert into manager_entries (kind, amount, day, title, note, pay_id, by_name)
    values ('expense', new.amount, new.paid_on, left('Salary: ' || coalesce((select name from book_people where id = new.person_id), 'rider'), 120), new.note, new.id, coalesce(activity_actor() ->> 'name', ''))
    on conflict (pay_id) do nothing;
  end if;
  return new;
end
$$;
revoke all on function public.pay_to_manager_book() from public, anon, authenticated;
drop trigger if exists pay_to_manager_book on public.pay_payments;
create trigger pay_to_manager_book after insert or delete on public.pay_payments for each row execute function public.pay_to_manager_book();

/* ---------- what the manager did ---------- */

-- The activity log (update 072) misses these; written only for a manager.
create or replace function public.manager_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  r jsonb := coalesce(n, o);
  a jsonb;
  v_label text;
  v_changes jsonb;
begin
  begin
    if auth.uid() is null or not is_manager() or is_owner() or (r ->> 'pay_id') is not null then return coalesce(new, old); end if;
    a := activity_actor();
    v_label := case tg_table_name
      when 'product_costs' then (select btrim(name || ' ' || coalesce(size, '')) from products where id = (r ->> 'product_id')::uuid)
      when 'pay_payments' then (select name from book_people where id = (r ->> 'person_id')::uuid)
      when 'renewals' then r ->> 'name'
      else r ->> 'title' end;
    select coalesce(jsonb_object_agg(k, jsonb_build_array(o -> k, n -> k)), '{}') into v_changes
      from unnest(case tg_table_name when 'product_costs' then array['cost'] when 'pay_payments' then array['kind', 'amount'] when 'renewals' then array['last_paid', 'amount', 'next_due'] else array['kind', 'amount'] end) k
     where o -> k is distinct from n -> k;
    if tg_op = 'UPDATE' and v_changes = '{}' then return new; end if;
    insert into admin_activity (actor_id, actor_role, actor_name, area, entity, entity_id, label, action, changes)
    values (auth.uid(), 'manager', coalesce(a ->> 'name', 'Manager'), case tg_table_name when 'product_costs' then 'catalog' else 'money' end, tg_table_name,
            coalesce(r ->> 'id', r ->> 'product_id', ''), coalesce(v_label, ''), lower(tg_op), v_changes);
  exception when others then null;   -- the log never stops the work
  end;
  return coalesce(new, old);
end
$$;
revoke all on function public.manager_log() from public, anon, authenticated;
do $$
declare
  t text;
begin
  foreach t in array array['product_costs', 'pay_payments', 'renewals', 'manager_entries'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop trigger if exists manager_log on public.%I', t);
    execute format('create trigger manager_log after insert or update or delete on public.%I for each row execute function public.manager_log()', t);
  end loop;
end
$$;

-- The panel calls this every minute while it is on the screen.
create or replace function public.manager_seen() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_phone text := (select phone from managers where user_id = auth.uid() and active);
begin
  if v_phone is null then return; end if;
  update managers set last_seen = now() where phone = v_phone;
  insert into manager_days as d (phone, day, first_seen, last_seen) values (v_phone, (now() at time zone 'Asia/Kolkata')::date, now(), now())
  on conflict (phone, day) do update set minutes = least(1440, d.minutes + case when now() - d.last_seen <= interval '150 seconds' then round((extract(epoch from now() - d.last_seen) / 60)::numeric, 1) else 0 end), last_seen = now();
end
$$;

/* ---------- Admin → Manager: the owner only ---------- */

create or replace function public.owner_manager_report(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_to date := least(p_to, (now() at time zone 'Asia/Kolkata')::date);
begin
  if not is_owner() then raise exception 'Owner only.'; end if;
  if p_to - p_from > 100 then raise exception 'Choose at most 100 days.'; end if;
  return jsonb_build_object('today', v_today, 'start_day', (select start_day from manager_books where id = 1),
    'managers', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'phone', phone, 'active', active, 'logged_in', user_id is not null, 'last_seen', last_seen) order by created_at), '[]') from managers),
    -- What waits right now.
    'undone', jsonb_build_object(
      'no_rider', (select count(*) from food_orders where status = 'placed' and rider_id is null and created_at < now() - interval '10 minutes')
                + (select count(*) from orders where status in ('placed', 'confirmed') and dispatch = '' and rider_id is null and created_at < now() - interval '10 minutes'),
      'late_open', (select count(*) from food_orders where status in ('placed', 'confirmed', 'picked') and created_at < now() - interval '90 minutes'),
      'help', (select count(*) from support_tickets where status = 'open' and created_at < now() - interval '3 hours'),
      'complaints', (select count(*) from complaints where status = 'open' and created_at < now() - interval '24 hours'),
      'bills', (select coalesce(jsonb_agg(name order by next_due), '[]') from renewals where active and next_due < v_today),
      'grocery_closed', (select paused from store_settings where id = 1), 'food_closed', (select not food_on from store_settings where id = 1)),
    'days', (select coalesce(jsonb_agg(x.j order by x.day desc), '[]') from (
      select g::date as day, jsonb_build_object('day', g::date,
        'first_seen', (select min(first_seen) from manager_days where day = g::date), 'last_seen', (select max(last_seen) from manager_days where day = g::date),
        'minutes', (select coalesce(sum(minutes), 0) from manager_days where day = g::date),
        'actions', (select count(*) from admin_activity where actor_role = 'manager' and at >= g::date::timestamp at time zone 'Asia/Kolkata' and at < (g::date + 1)::timestamp at time zone 'Asia/Kolkata'),
        'came', (select count(*) from food_orders where created_at >= g::date::timestamp at time zone 'Asia/Kolkata' and created_at < (g::date + 1)::timestamp at time zone 'Asia/Kolkata')
              + (select count(*) from orders where created_at >= g::date::timestamp at time zone 'Asia/Kolkata' and created_at < (g::date + 1)::timestamp at time zone 'Asia/Kolkata'),
        'food_late', (select count(*) from food_orders where status = 'delivered' and delivered_at - created_at > interval '90 minutes' and created_at >= g::date::timestamp at time zone 'Asia/Kolkata' and created_at < (g::date + 1)::timestamp at time zone 'Asia/Kolkata'),
        'waited', (select count(*) from food_orders where status <> 'cancelled' and coalesce(assigned_at, now()) - created_at > interval '10 minutes' and created_at >= g::date::timestamp at time zone 'Asia/Kolkata' and created_at < (g::date + 1)::timestamp at time zone 'Asia/Kolkata'),
        'cancelled', (select count(*) from food_orders where status = 'cancelled' and created_at >= g::date::timestamp at time zone 'Asia/Kolkata' and created_at < (g::date + 1)::timestamp at time zone 'Asia/Kolkata')
                   + (select count(*) from orders where status = 'cancelled' and created_at >= g::date::timestamp at time zone 'Asia/Kolkata' and created_at < (g::date + 1)::timestamp at time zone 'Asia/Kolkata')) as j
      from generate_series(p_from, v_to, interval '1 day') g) x));
end
$$;

-- Everything a manager changed, newest first; the same rows as Activity log.
create or replace function public.owner_manager_activity(p_day date default null, p_before bigint default null, p_limit int default 100) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'Owner only.'; end if;
  return jsonb_build_object('rows', (select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc), '[]') from (
      select * from admin_activity where actor_role = 'manager' and (p_before is null or id < p_before)
         and (p_day is null or (at >= p_day::timestamp at time zone 'Asia/Kolkata' and at < (p_day + 1)::timestamp at time zone 'Asia/Kolkata'))
       order by id desc limit least(greatest(p_limit, 1), 200)) x),
    'names', jsonb_build_object('people', (select coalesce(jsonb_object_agg(user_id, name), '{}') from riders),
      'restaurants', (select coalesce(jsonb_object_agg(id, name), '{}') from food_restaurants), 'categories', (select coalesce(jsonb_object_agg(id, name), '{}') from categories)));
end
$$;

-- The day the manager's Hisaab starts. Nothing written is lost; days before it are not counted.
create or replace function public.owner_manager_start(p_day date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'Owner only.'; end if;
  if p_day is null then raise exception 'Pick a day.'; end if;
  update manager_books set start_day = p_day where id = 1;
end
$$;

revoke all on function public.manager_hisaab(date, date), public.manager_entry_add(text, numeric, date, text, text), public.manager_entry_delete(uuid), public.manager_seen(),
  public.owner_manager_report(date, date), public.owner_manager_activity(date, bigint, int), public.owner_manager_start(date) from public, anon;
grant execute on function public.manager_hisaab(date, date), public.manager_entry_add(text, numeric, date, text, text), public.manager_entry_delete(uuid), public.manager_seen(),
  public.owner_manager_report(date, date), public.owner_manager_activity(date, bigint, int), public.owner_manager_start(date) to authenticated;

notify pgrst, 'reload schema';
