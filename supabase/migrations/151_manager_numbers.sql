-- Update 151: the manager writes the profit by hand, the numbers of the orders in one place, and the whole order history.
--  * Balance = the last balance written + profit written + money put in − expenses − taken out. What the orders earned is
--    still counted by itself and shown next to it, but nothing goes into the balance until the manager writes it.
--  * An expense is paid from the company balance, or from the manager's own pocket: then it does not touch the balance.
--  * Notes: anything to remember, the important ones on top. The owner reads them too.
--  * desk_numbers(): for any days, how many food and grocery orders came, and what is inside their sales: markup, delivery,
--    platform fee, packing, GST; goods, margin, delivery, packaging.
--  * desk_order_history(): every order, food or grocery, with its items, what was removed, its charges, why it was
--    cancelled, and each step with its time and who did it.
-- Run once in Supabase → SQL Editor, after 150 (and 136). Safe to run again. If 150 is ever run again, run this after it.
-- With more than one town (update 147), afterwards:  select * from town_tools.sync('bokakhat');

alter table public.manager_entries drop constraint if exists manager_entries_kind_check;
alter table public.manager_entries add constraint manager_entries_kind_check check (kind in ('balance', 'profit', 'in', 'expense', 'out'));
alter table public.manager_entries add column if not exists own boolean not null default false;   -- an expense from the own pocket

create table if not exists public.manager_notes (
  id uuid primary key default gen_random_uuid(),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  important boolean not null default false,
  by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.manager_notes enable row level security;
-- No policies: only the functions below.
revoke all on public.manager_notes from public, anon, authenticated;

create or replace function public.manager_hisaab(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_start date := (select start_day from manager_books where id = 1);
  v_from date := greatest(p_from, v_start);
  v_to date := least(p_to, v_today);
  v_set manager_entries;
  v_balance numeric;
  v jsonb;
begin
  if not is_admin() then raise exception 'Only the owner or the manager can see this.'; end if;
  if p_to - p_from > 366 then raise exception 'Choose at most one year.'; end if;
  -- The balance now, whatever days are shown.
  select * into v_set from manager_entries where kind = 'balance' and day >= v_start order by created_at desc limit 1;
  v_balance := coalesce(v_set.amount, 0)
    + coalesce((select sum(case when kind in ('in', 'profit') then amount when own then 0 else -amount end) from manager_entries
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
  spent as (select day, sum(amount) filter (where kind = 'expense') as amount, sum(amount) filter (where kind = 'expense' and own) as own, sum(amount) filter (where kind = 'profit') as profit from e group by day)
  select jsonb_build_object('today', v_today, 'start_day', v_start, 'started', v_today >= v_start, 'balance', round(v_balance, 2),
    -- How the balance is made, since it was last written (or since the first day).
    'made', (select jsonb_build_object('start', coalesce(v_set.amount, 0), 'profit', coalesce(sum(amount) filter (where kind = 'profit'), 0), 'put_in', coalesce(sum(amount) filter (where kind = 'in'), 0),
        'company', coalesce(sum(amount) filter (where kind = 'expense' and not own), 0), 'taken', coalesce(sum(amount) filter (where kind = 'out'), 0))
      from manager_entries where kind <> 'balance' and day >= v_start and (v_set.id is null or created_at > v_set.created_at)),
    'own_total', (select coalesce(sum(amount), 0) from manager_entries where kind = 'expense' and own and day >= v_start),
    'balance_set', case when v_set.id is null then null else jsonb_build_object('amount', v_set.amount, 'at', v_set.created_at) end,
    'no_cost_products', (select count(*) from products p where p.status = 'active' and not exists (select 1 from product_costs c where c.product_id = p.id)),
    'days', (select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'expenses', coalesce(s.amount, 0), 'own', coalesce(s.own, 0), 'written', coalesce(s.profit, 0),
        'food', (select to_jsonb(p) - 'day' - 'kind' from parts p where p.day = d.day and p.kind = 'food'),
        'grocery', (select to_jsonb(p) - 'day' - 'kind' from parts p where p.day = d.day and p.kind = 'grocery')) order by d.day desc), '[]')
      from days d left join spent s on s.day = d.day),
    'orders', case when v_to - v_from <= 31 then (select coalesce(jsonb_agg(to_jsonb(o) order by o.at desc), '[]') from o) else '[]' end,
    'entries', (select coalesce(jsonb_agg(to_jsonb(e) order by e.created_at desc), '[]') from e)) into v;
  return v;
end
$$;

drop function if exists public.manager_entry_add(text, numeric, date, text, text);
create or replace function public.manager_entry_add(p_kind text, p_amount numeric, p_day date, p_title text, p_note text default '', p_own boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v uuid;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not is_admin() then raise exception 'Only the owner or the manager can do this.'; end if;
  if p_kind not in ('profit', 'balance', 'in', 'expense', 'out') then raise exception 'Choose what this is.'; end if;
  if p_amount is null or p_amount < 0 or (p_amount = 0 and p_kind <> 'balance') then raise exception 'Write the amount.'; end if;
  if p_kind = 'expense' and btrim(coalesce(p_title, '')) = '' then raise exception 'Write what it was for.'; end if;
  if coalesce(p_day, v_today) > v_today then raise exception 'Pick today or a day before.'; end if;
  if coalesce(p_day, v_today) < (select start_day from manager_books where id = 1) then
    raise exception 'This Hisaab starts on %.', to_char((select start_day from manager_books where id = 1), 'FMDD Mon YYYY');
  end if;
  insert into manager_entries (kind, amount, day, title, note, own, by_name)
  values (p_kind, p_amount, case when p_kind = 'balance' then v_today else coalesce(p_day, v_today) end, left(btrim(coalesce(p_title, '')), 120), left(btrim(coalesce(p_note, '')), 300), p_kind = 'expense' and coalesce(p_own, false), coalesce(activity_actor() ->> 'name', ''))
  returning id into v;
  return v;
end
$$;

/* ---------- notes ---------- */

create or replace function public.manager_notes_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner or the manager can see this.'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(n) order by n.important desc, n.updated_at desc), '[]') from manager_notes n);
end
$$;

-- p_id null: a new note.
create or replace function public.manager_note_save(p_id uuid, p_body text, p_important boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v uuid := p_id;
begin
  if not is_admin() then raise exception 'Only the owner or the manager can do this.'; end if;
  if btrim(coalesce(p_body, '')) = '' then raise exception 'Write the note.'; end if;
  if char_length(btrim(p_body)) > 2000 then raise exception 'This note is too long. Make two notes.'; end if;
  if v is null then
    insert into manager_notes (body, important, by_name) values (btrim(p_body), coalesce(p_important, false), coalesce(activity_actor() ->> 'name', '')) returning id into v;
  else
    update manager_notes set body = btrim(p_body), important = coalesce(p_important, false), updated_at = now() where id = v;
    if not found then raise exception 'This note was deleted.'; end if;
  end if;
  return v;
end
$$;

create or replace function public.manager_note_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner or the manager can do this.'; end if;
  delete from manager_notes where id = p_id;
end
$$;

/* ---------- the numbers: orders that came on these days ---------- */

create or replace function public.desk_numbers(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_from timestamptz := p_from::timestamp at time zone 'Asia/Kolkata';
  v_to timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
begin
  if not is_admin() then raise exception 'Only the owner or the manager can see this.'; end if;
  if p_to - p_from > 366 then raise exception 'Choose at most one year.'; end if;
  return jsonb_build_object(
    'food', (select jsonb_build_object('came', count(*), 'delivered', count(*) filter (where d), 'cancelled', count(*) filter (where status = 'cancelled'),
        'open', count(*) filter (where status in ('placed', 'confirmed', 'picked')), 'sales', coalesce(sum(total) filter (where d), 0),
        'cost', coalesce(sum(coalesce(restaurant_bill, menu_total)) filter (where d), 0),
        'markup', coalesce(sum(items_total - store_items_total - menu_total - coalesce(discount, 0)) filter (where d), 0), 'discount', coalesce(sum(discount) filter (where d), 0),
        'delivery', coalesce(sum(delivery_fee) filter (where d), 0), 'platform', coalesce(sum(platform_fee) filter (where d), 0),
        'packing', coalesce(sum(packing_fee) filter (where d), 0), 'gst', coalesce(sum(gst) filter (where d), 0), 'drinks', coalesce(sum(store_items_total) filter (where d), 0))
      from (select *, status = 'delivered' as d from food_orders where created_at >= v_from and created_at < v_to) f),
    'grocery', (select jsonb_build_object('came', count(*), 'delivered', count(*) filter (where d), 'cancelled', count(*) filter (where status = 'cancelled'),
        'open', count(*) filter (where status in ('placed', 'confirmed')), 'sales', coalesce(sum(total) filter (where d), 0), 'items', coalesce(sum(subtotal) filter (where d), 0),
        'cost', coalesce(sum(x.cost) filter (where d), 0), 'margin', coalesce(sum(x.margin) filter (where d), 0), 'no_cost', coalesce(sum(x.no_cost) filter (where d), 0),
        'delivery', coalesce(sum(delivery_fee) filter (where d), 0), 'packaging', coalesce(sum(packaging_fee) filter (where d), 0),
        'extra', coalesce(sum(coalesce(express_fee, 0) + coalesce(gift_wrap_fee, 0)) filter (where d), 0), 'jholzo_money', coalesce(sum(coalesce(wallet_used, 0) + coalesce(invite_discount, 0)) filter (where d), 0))
      from (select *, status = 'completed' as d from orders where created_at >= v_from and created_at < v_to) o
      cross join lateral (select coalesce(sum(coalesce(k.cost, c.cost) * i.quantity), 0) as cost, coalesce(sum(i.line_total - coalesce(k.cost, c.cost) * i.quantity), 0) as margin,
                                 count(*) filter (where k.cost is null and c.cost is null) as no_cost
                            from order_items i left join order_item_costs k on k.order_item_id = i.id left join product_costs c on c.product_id = i.product_id where i.order_id = o.id) x));
end
$$;

/* ---------- the order history ---------- */

create or replace function public.desk_order_history(p_kind text, p_from date, p_to date, p_status text default 'all', p_q text default '', p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_from timestamptz := p_from::timestamp at time zone 'Asia/Kolkata';
  v_to timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
  v_q text := '%' || replace(replace(btrim(coalesce(p_q, '')), '%', ''), '_', '') || '%';
  v jsonb;
begin
  if not is_admin() then raise exception 'Only the owner or the manager can see this.'; end if;
  if p_kind = 'food' then
    with a as (select o.*, case when status = 'delivered' then 'done' when status = 'cancelled' then 'cancelled' else 'open' end as s from food_orders o
                where created_at >= v_from and created_at < v_to and (v_q = '%%' or order_number ilike v_q or customer_name ilike v_q or customer_phone ilike v_q or restaurant_name ilike v_q)),
    p as (select * from a where p_status = 'all' or s = p_status order by created_at desc offset greatest(p_offset, 0) limit 30)
    select jsonb_build_object('counts', (select jsonb_build_object('all', count(*), 'done', count(*) filter (where s = 'done'), 'cancelled', count(*) filter (where s = 'cancelled'), 'open', count(*) filter (where s = 'open')) from a),
      'rows', coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'no', p.order_number, 'at', p.created_at, 'state', p.s, 'name', p.customer_name, 'phone', p.customer_phone,
        'place', p.restaurant_name, 'address', concat_ws(', ', nullif(p.address, ''), nullif(p.area, '')), 'km', p.distance_km, 'pay', p.payment_method, 'note', p.note, 'reason', p.cancel_reason, 'rider', p.rider_name, 'total', p.total,
        'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i.name || case when i.variant <> '' then ' (' || i.variant || ')' else '' end, 'qty', i.qty, 'total', i.line_total, 'cost', i.menu_price * i.qty) order by i.name), '[]') from food_order_items i where i.order_id = p.id),
        'removed', '[]'::jsonb,
        'charges', jsonb_build_array(jsonb_build_array('Dishes', p.items_total), jsonb_build_array('Packing', p.packing_fee), jsonb_build_array('Delivery charge', p.delivery_fee), jsonb_build_array('Platform fee', p.platform_fee), jsonb_build_array('GST', p.gst), jsonb_build_array('Coupon', -coalesce(p.discount, 0))),
        'cost', coalesce(p.restaurant_bill, p.menu_total),
        'steps', (select coalesce(jsonb_agg(jsonb_build_object('at', t.at, 'step', t.step, 'who', t.actor_name, 'rider', t.rider_name) order by t.at, t.id), '[]') from order_steps t where t.kind = 'food' and t.order_id = p.id)) order by p.created_at desc), '[]')) into v from p;
  elsif p_kind = 'grocery' then
    with a as (select o.*, case when status = 'completed' then 'done' when status = 'cancelled' then 'cancelled' else 'open' end as s from orders o
                where created_at >= v_from and created_at < v_to and (v_q = '%%' or order_number ilike v_q or customer_name ilike v_q or customer_phone ilike v_q)),
    p as (select * from a where p_status = 'all' or s = p_status order by created_at desc offset greatest(p_offset, 0) limit 30)
    select jsonb_build_object('counts', (select jsonb_build_object('all', count(*), 'done', count(*) filter (where s = 'done'), 'cancelled', count(*) filter (where s = 'cancelled'), 'open', count(*) filter (where s = 'open')) from a),
      'rows', coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'no', p.order_number, 'at', p.created_at, 'state', p.s, 'name', p.customer_name, 'phone', p.customer_phone,
        'place', 'Grocery', 'address', p.address, 'km', p.distance_km, 'pay', p.payment_method, 'note', p.note, 'reason', p.cancel_reason, 'rider', (select r.name from riders r where r.user_id = coalesce(p.delivered_by, p.rider_id)), 'total', p.total,
        'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i.name_snapshot, 'qty', i.quantity, 'total', i.line_total, 'cost', coalesce(k.cost, c.cost) * i.quantity) order by i.name_snapshot), '[]')
                    from order_items i left join order_item_costs k on k.order_item_id = i.id left join product_costs c on c.product_id = i.product_id where i.order_id = p.id),
        'removed', (select coalesce(jsonb_agg(jsonb_build_object('name', m.name_snapshot, 'qty', m.quantity, 'total', m.line_total, 'at', m.removed_at,
                      'who', coalesce((select r.name from riders r where r.user_id = m.removed_by), (select g.name from managers g where g.user_id = m.removed_by), 'Owner')) order by m.removed_at), '[]') from order_removed_items m where m.order_id = p.id),
        'charges', jsonb_build_array(jsonb_build_array('Items', p.subtotal), jsonb_build_array('Delivery charge', p.delivery_fee), jsonb_build_array('Packaging charge', p.packaging_fee), jsonb_build_array('Express', p.express_fee), jsonb_build_array('Gift packing', p.gift_wrap_fee), jsonb_build_array('Jholzo Money and invite', -(coalesce(p.wallet_used, 0) + coalesce(p.invite_discount, 0)))),
        'cost', (select sum(coalesce(k.cost, c.cost) * i.quantity) from order_items i left join order_item_costs k on k.order_item_id = i.id left join product_costs c on c.product_id = i.product_id where i.order_id = p.id),
        'steps', (select coalesce(jsonb_agg(jsonb_build_object('at', t.at, 'step', t.step, 'who', t.actor_name, 'rider', t.rider_name) order by t.at, t.id), '[]') from order_steps t where t.kind = 'grocery' and t.order_id = p.id)) order by p.created_at desc), '[]')) into v from p;
  else
    raise exception 'Choose food or grocery.';
  end if;
  return v;
end
$$;

revoke all on function public.manager_hisaab(date, date), public.manager_entry_add(text, numeric, date, text, text, boolean), public.manager_notes_list(), public.manager_note_save(uuid, text, boolean), public.manager_note_delete(uuid), public.desk_numbers(date, date), public.desk_order_history(text, date, date, text, text, int) from public, anon;
grant execute on function public.manager_hisaab(date, date), public.manager_entry_add(text, numeric, date, text, text, boolean), public.manager_notes_list(), public.manager_note_save(uuid, text, boolean), public.manager_note_delete(uuid), public.desk_numbers(date, date), public.desk_order_history(text, date, date, text, text, int) to authenticated;

notify pgrst, 'reload schema';
