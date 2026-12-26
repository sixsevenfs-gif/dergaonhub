-- 154: the manager sees only what came from the manager's first day on.
--
-- The first day is manager_books.start_day (the day the manager's Hisaab starts; the owner can move it in Admin -> Manager).
-- Orders, order history, numbers, customers' past orders, help requests, refunds, Jholzo Money, expenses, the activity
-- log and rider days from before that day do not leave the database for a manager. Nothing changes for the owner, the
-- riders or the customers: for them manager_since() is "always".
-- Still shown whatever its day: an order that is not finished yet, and what a rider is owed (the old days are not listed).
--
-- Safe to run again. Run it again after any update that makes one of the functions below anew.

create or replace function public.manager_from() returns date
language sql stable security definer set search_path = public as $$
  select case when is_manager() and not is_owner() then (select start_day from manager_books where id = 1) end
$$;
create or replace function public.manager_since() returns timestamptz
language sql stable security definer set search_path = public as $$
  select coalesce(manager_from()::timestamp at time zone 'Asia/Kolkata', '-infinity'::timestamptz)
$$;
revoke all on function public.manager_from() from public;
revoke all on function public.manager_since() from public;
grant execute on function public.manager_from(), public.manager_since() to anon, authenticated, service_role;

-- One person of the Rider pay board: the amounts stay whole, the days and payments listed start at the first day.
create or replace function public.pay_since(j jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_from date := manager_from();
begin
  if v_from is null then return j; end if;
  return j || jsonb_build_object(
    'log', (select coalesce(jsonb_agg(x order by x ->> 'day'), '[]') from jsonb_array_elements(j -> 'log') x where (x ->> 'day')::date >= v_from),
    'petrol_log', (select coalesce(jsonb_agg(x order by x ->> 'day'), '[]') from jsonb_array_elements(j -> 'petrol_log') x where (x ->> 'day')::date >= v_from),
    'payments', (select coalesce(jsonb_agg(x order by x ->> 'paid_on' desc), '[]') from jsonb_array_elements(j -> 'payments') x where (x ->> 'paid_on')::date >= v_from),
    'all_orders', (select coalesce(sum((x ->> 'orders')::int), 0) from jsonb_array_elements(j -> 'log') x where (x ->> 'day')::date >= v_from));
end
$$;
revoke all on function public.pay_since(jsonb) from public, anon, authenticated;

-- Tables a manager can read directly.
do $do$
declare
  t record;
begin
  for t in select * from (values
  ('orders', $r$created_at >= (select manager_since()) or delivery_date >= (select manager_from()) or status in ('placed', 'confirmed') or placed_by = (select auth.uid())$r$),
  ('food_orders', $r$created_at >= (select manager_since()) or status in ('placed', 'confirmed', 'picked') or placed_by = (select auth.uid())$r$),
  ('order_items', $r$(select manager_since()) = '-infinity' or exists (select 1 from orders o where o.id = order_id)$r$),
  ('order_item_costs', $r$(select manager_since()) = '-infinity' or exists (select 1 from order_items i where i.id = order_item_id)$r$),
  ('order_messages', $r$created_at >= (select manager_since())$r$),
  ('order_removed_items', $r$(select manager_since()) = '-infinity' or exists (select 1 from orders o where o.id = order_id)$r$),
  ('order_shop_bills', $r$(select manager_since()) = '-infinity' or exists (select 1 from orders o where o.id = order_id)$r$),
  ('deleted_orders', $r$placed_at >= (select manager_since())$r$),
  ('deleted_food_orders', $r$placed_at >= (select manager_since())$r$),
  ('complaints', $r$created_at >= (select manager_since()) or placed_by = (select auth.uid())$r$),
  ('wallet_entries', $r$created_at >= (select manager_since())$r$),
  ('wallet_gifts', $r$created_at >= (select manager_since())$r$),
  ('wallet_gift_moves', $r$created_at >= (select manager_since())$r$),
  ('rider_returns', $r$created_at >= (select manager_since())$r$),
  ('food_payouts', $r$created_at >= (select manager_since())$r$),
  ('daily_expenses', $r$date >= coalesce((select manager_from()), '-infinity'::date)$r$),
  ('support_tickets', $r$greatest(created_at, last_message_at) >= (select manager_since()) or placed_by = (select auth.uid())$r$),
  ('support_messages', $r$(select manager_since()) = '-infinity' or exists (select 1 from support_tickets t where t.id = ticket_id)$r$),
  ('order_ratings', $r$created_at >= (select manager_since())$r$)
  ) v(tab, rule) where to_regclass('public.' || tab) is not null loop
    execute format('drop policy if exists "manager from the first day" on public.%I', t.tab);
    execute format('create policy "manager from the first day" on public.%I as restrictive for select to authenticated using (%s)', t.tab, t.rule);
  end loop;
end $do$;

-- Functions that read past the table rules: the same limit is put inside each one.
do $do$
declare
  t record;
  f record;
  v text;
begin
  for t in select * from (values
  ('admin_activity_list', $o$where (p_before is null or x.id < p_before)$o$, $n$where x.at >= (select manager_since()) and (p_before is null or x.id < p_before)$n$),
  ('admin_activity_list', $o$from admin_activity x group by x.actor_id$o$, $n$from admin_activity x where x.at >= (select manager_since()) group by x.actor_id$n$),
  ('admin_customer', $o$where w.customer_id = c.id order by$o$, $n$where w.customer_id = c.id and w.created_at >= (select manager_since()) order by$n$),
  ('admin_customer', $o$from orders o where o.customer_id = c.id),$o$, $n$from orders o where o.customer_id = c.id and o.created_at >= (select manager_since())),$n$),
  ('admin_customer', $o$where x.customer_id = c.id or x.orderer_id = c.id order by$o$, $n$where (x.customer_id = c.id or x.orderer_id = c.id) and x.created_at >= (select manager_since()) order by$n$),
  ('admin_customer', $o$from food_orders f where f.customer_phone = c.phone),$o$, $n$from food_orders f where f.customer_phone = c.phone and f.created_at >= (select manager_since())),$n$),
  ('admin_customer', $o$from food_orders x where x.customer_phone = c.phone order by$o$, $n$from food_orders x where x.customer_phone = c.phone and x.created_at >= (select manager_since()) order by$n$),
  ('admin_customer', $o$from support_tickets x where x.customer_phone = c.phone order by$o$, $n$from support_tickets x where x.customer_phone = c.phone and greatest(x.created_at, x.last_message_at) >= (select manager_since()) order by$n$),
  ('admin_customer', $o$from complaints y where y.customer_phone = c.phone order by$o$, $n$from complaints y where y.customer_phone = c.phone and y.created_at >= (select manager_since()) order by$n$),
  ('admin_customer', $o$where o.customer_id = c.id and o.address <> '' group by$o$, $n$where o.customer_id = c.id and o.address <> '' and o.created_at >= (select manager_since()) group by$n$),
  ('admin_customers', $o$from orders o where o.customer_id = c.id) g$o$, $n$from orders o where o.customer_id = c.id and o.created_at >= (select manager_since())) g$n$),
  ('admin_customers', $o$from food_orders fo where fo.customer_phone = c.phone) f$o$, $n$from food_orders fo where fo.customer_phone = c.phone and fo.created_at >= (select manager_since())) f$n$),
  ('admin_customers_months', $o$from orders o where o.customer_id = c.id) g$o$, $n$from orders o where o.customer_id = c.id and o.created_at >= (select manager_since())) g$n$),
  ('admin_customers_months', $o$from food_orders fo where fo.customer_phone = c.phone) f$o$, $n$from food_orders fo where fo.customer_phone = c.phone and fo.created_at >= (select manager_since())) f$n$),
  ('admin_customer_orders', $o$from orders y where y.customer_id = c.id or y.orderer_id = c.id order by$o$, $n$from orders y where (y.customer_id = c.id or y.orderer_id = c.id) and y.created_at >= (select manager_since()) order by$n$),
  ('admin_customer_orders', $o$from food_orders y where y.customer_phone = c.phone order by$o$, $n$from food_orders y where y.customer_phone = c.phone and y.created_at >= (select manager_since()) order by$n$),
  ('admin_blocked_customers', $o$from orders o where o.status = 'cancelled' and$o$, $n$from orders o where o.created_at >= (select manager_since()) and o.status = 'cancelled' and$n$),
  ('admin_blocked_customers', $o$from food_orders f where f.status = 'cancelled' and$o$, $n$from food_orders f where f.created_at >= (select manager_since()) and f.status = 'cancelled' and$n$),
  ('admin_deliveries', $o$return (select coalesce(jsonb_agg(x order by$o$, $n$p_from := greatest(p_from, manager_from());
  return (select coalesce(jsonb_agg(x order by$n$),
  ('admin_sales', $o$with o as (
$o$, $n$p_from := greatest(p_from, manager_from());
  with o as (
$n$),
  ('admin_food_sales', $o$with o as (
$o$, $n$p_from := greatest(p_from, manager_from());
  with o as (
$n$),
  ('admin_delivery_log', $o$return jsonb_build_object(
    'orders'$o$, $n$p_from := greatest(p_from, manager_from());
  return jsonb_build_object(
    'orders'$n$),
  ('books_orders', $o$return coalesce((
$o$, $n$p_from := greatest(p_from, manager_from());
  return coalesce((
$n$),
  ('book_compare_days', $o$perform set_config('jholzo.auto_tick', 'on', true);$o$, $n$p_from := greatest(p_from, manager_from());
  perform set_config('jholzo.auto_tick', 'on', true);$n$),
  ('mbook_deliveries', $o$where day between p_from and p_to$o$, $n$where day between greatest(p_from, manager_from()) and p_to$n$),
  ('desk_numbers', $o$v_from timestamptz := p_from::timestamp$o$, $n$v_from timestamptz := greatest(p_from, manager_from())::timestamp$n$),
  ('desk_order_history', $o$v_from timestamptz := p_from::timestamp$o$, $n$v_from timestamptz := greatest(p_from, manager_from())::timestamp$n$),
  ('admin_support_report', $o$v_from timestamptz := p_from::timestamp$o$, $n$v_from timestamptz := greatest(p_from, manager_from())::timestamp$n$),
  ('admin_support_report', $o$from support_tickets where status = 'open')$o$, $n$from support_tickets where status = 'open' and greatest(created_at, last_message_at) >= (select manager_since()))$n$),
  ('admin_support_report', $o$from support_tickets where status = 'pending')$o$, $n$from support_tickets where status = 'pending' and greatest(created_at, last_message_at) >= (select manager_since()))$n$),
  ('admin_delivery_times', $o$return jsonb_build_object(
    'food'$o$, $n$if v_day < manager_from() then v_from := 'infinity'; end if;
  return jsonb_build_object(
    'food'$n$),
  ('admin_delivery_times', $o$where o.delivery_date = v_day$o$, $n$where isfinite(v_from) and o.delivery_date = v_day$n$),
  ('admin_rider_detail', $o$v_to := v_from + interval '1 day';$o$, $n$v_to := v_from + interval '1 day';
  if v_day < manager_from() then v_from := 'infinity'; end if;$n$),
  ('admin_rider_detail', $o$and o.delivery_date = v_day$o$, $n$and isfinite(v_from) and o.delivery_date = v_day$n$),
  ('admin_food_payouts', $o$from food_orders where status = 'delivered' group by$o$, $n$from food_orders where status = 'delivered' and created_at >= (select manager_since()) group by$n$),
  ('admin_food_payouts', $o$from food_payouts group by restaurant_id$o$, $n$from food_payouts where created_at >= (select manager_since()) group by restaurant_id$n$),
  ('admin_ops_log', $o$where (coalesce(p_who_kind, '') = ''$o$, $n$where e.at >= (select manager_since()) and (coalesce(p_who_kind, '') = ''$n$),
  ('admin_order_story', $o$    ) t);
$o$, $n$    ) t where t.created_at >= (select manager_since()) or t.status in ('placed', 'confirmed', 'picked'));
$n$),
  ('admin_refunds', $o$where refunded_at is not null order by$o$, $n$where refunded_at is not null and refunded_at >= (select manager_since()) order by$n$),
  ('support_counts', $o$from support_tickets)$o$, $n$from support_tickets where greatest(created_at, last_message_at) >= (select manager_since()))$n$),
  ('desk_support_get', $o$select * into t from support_tickets where id = p_id;$o$, $n$select * into t from support_tickets where id = p_id and greatest(created_at, last_message_at) >= (select manager_since());$n$),
  ('desk_support_get', $o$from orders where customer_phone = t.customer_phone or ordered_by_phone = t.customer_phone),$o$, $n$from orders where (customer_phone = t.customer_phone or ordered_by_phone = t.customer_phone) and created_at >= (select manager_since())),$n$),
  ('desk_support_get', $o$'food_orders', (select count(*) from food_orders where customer_phone = t.customer_phone)$o$, $n$'food_orders', (select count(*) from food_orders where customer_phone = t.customer_phone and created_at >= (select manager_since()))$n$),
  ('desk_support_get', $o$'requests', (select count(*) from support_tickets where customer_phone = t.customer_phone)$o$, $n$'requests', (select count(*) from support_tickets where customer_phone = t.customer_phone and greatest(created_at, last_message_at) >= (select manager_since()))$n$),
  ('desk_support_get', $o$from support_tickets where customer_phone = t.customer_phone),
      'app'$o$, $n$from support_tickets where customer_phone = t.customer_phone and greatest(created_at, last_message_at) >= (select manager_since())),
      'app'$n$),
  ('desk_support_get', $o$where customer_phone = t.customer_phone or ordered_by_phone = t.customer_phone order by$o$, $n$where (customer_phone = t.customer_phone or ordered_by_phone = t.customer_phone) and created_at >= (select manager_since()) order by$n$),
  ('desk_support_get', $o$where customer_phone = t.customer_phone order by$o$, $n$where customer_phone = t.customer_phone and created_at >= (select manager_since()) order by$n$),
  ('desk_food_orders', $o$where (p_id is null or f.id = p_id)$o$, $n$where (f.created_at >= (select manager_since()) or f.status in ('placed', 'confirmed', 'picked'))
        and (p_id is null or f.id = p_id)$n$),
  ('partner_orders', $o$where o.delivery_date = p_date and o.status <> 'cancelled'$o$, $n$where o.delivery_date = p_date and (o.delivery_date >= coalesce(manager_from(), o.delivery_date) or o.status = 'confirmed') and o.status <> 'cancelled'$n$),
  ('get_order', $o$where upper(o.order_number) = upper(p_order_number)$o$, $n$where upper(o.order_number) = upper(p_order_number)
    and (o.created_at >= (select manager_since()) or o.delivery_date >= manager_from() or o.status in ('placed', 'confirmed')
         or is_my_order(o.placed_by, o.ordered_by_phone, o.customer_phone))$n$),
  ('admin_pay_board', $o$pay_person_json(p.id) || pay_petrol_json(p.id)$o$, $n$pay_since(pay_person_json(p.id) || pay_petrol_json(p.id))$n$),
  ('admin_ratings_summary', $o$where r.seen_at is null and$o$, $n$where r.created_at >= (select manager_since()) and r.seen_at is null and$n$),
  ('admin_ratings_summary', $o$where r.kind = 'food' and$o$, $n$where r.created_at >= (select manager_since()) and r.kind = 'food' and$n$),
  ('admin_ratings_summary', $o$where r.rider_stars is not null and$o$, $n$where r.created_at >= (select manager_since()) and r.rider_stars is not null and$n$),
  ('admin_ratings', $o$where (coalesce(p_kind, '') = '' or x.kind = p_kind)$o$, $n$where x.created_at >= (select manager_since()) and (coalesce(p_kind, '') = '' or x.kind = p_kind)$n$),
  ('towns_orders', $o$from %1$I.food_orders f order by$o$, $n$from %1$I.food_orders f where f.created_at >= (select public.manager_since()) order by$n$),
  ('towns_orders', $o$from %1$I.orders o order by$o$, $n$from %1$I.orders o where o.created_at >= (select public.manager_since()) order by$n$)
  ) v(fn, old, new) loop
    for f in select oid from pg_proc where pronamespace = 'public'::regnamespace and proname = t.fn loop
      v := pg_get_functiondef(f.oid);
      if strpos(v, t.new) > 0 then continue; end if;
      if strpos(v, t.old) = 0 then raise exception '154: % is not as expected (%)', t.fn, t.old; end if;
      execute replace(v, t.old, t.new);
    end loop;
  end loop;
end $do$;

notify pgrst, 'reload schema';
