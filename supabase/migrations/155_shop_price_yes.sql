-- 155: a shop's new price (Ranjit Store, updates 142 and 143) waits for the owner's yes.
--
-- 1. shop_set_cost (the shop's page) only writes down what the shop asks for. The buying price, the MRP on the shop's
--    list and the app's price stay as they are until the owner says yes in Admin -> Ranjit Store.
-- 2. admin_shop_decide: the owner's yes or no. Yes on a packed item changes the shop's price (and MRP) only; the app's
--    price stays unless the owner writes a new one in the same step. Yes on a loose item (fruit, sugar) moves the app's
--    price by the rule, as before.
-- Stock (in stock / finished) still works at once: a finished item must not be sold.
-- Run once, after 143. Safe to run again.

alter table public.shop_products add column if not exists ask_cost numeric(10,2);
alter table public.shop_products add column if not exists ask_mrp numeric(10,2);
alter table public.shop_products add column if not exists ask_at timestamptz;
alter table public.shop_products add column if not exists refused_cost numeric(10,2);   -- the last price the owner said no to

alter table public.shop_log drop constraint if exists shop_log_kind_check;
alter table public.shop_log add constraint shop_log_kind_check
  check (kind in ('price', 'stock', 'request', 'added', 'rejected', 'owner_price', 'claim', 'unclaim', 'ask', 'refused'));

/* ---------- the shop's page ---------- */

create or replace function public.shop_home() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v text := my_shop();
begin
  if v is null then raise exception 'Only a Jholzo shop login can open this.'; end if;
  return jsonb_build_object(
    'shop', (select name from shops where id = v),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'size', p.size, 'category', coalesce(c.name, 'Other'),
        'photo', p.photo_url, 'mrp', sp.mrp, 'cost', pc.cost, 'loose', sp.auto_price, 'in_stock', p.available, 'cost_at', sp.cost_at,
        'ask_cost', sp.ask_cost, 'ask_mrp', sp.ask_mrp, 'refused_cost', sp.refused_cost)
        order by c.sort nulls last, p.name, p.size), '[]')
      from shop_products sp join products p on p.id = sp.product_id and p.status = 'active'
      left join categories c on c.id = p.category_id left join product_costs pc on pc.product_id = p.id
      where sp.shop_id = v),
    'requests', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'size', size, 'mrp', mrp, 'cost', cost, 'photo', photo,
        'status', status, 'owner_note', owner_note, 'created_at', created_at) order by created_at desc), '[]')
      from (select * from shop_requests where shop_id = v order by created_at desc limit 40) q));
end
$$;
revoke all on function public.shop_home() from public, anon;
grant execute on function public.shop_home() to authenticated;

-- Returns { ok, waiting }: waiting false when the shop wrote the price it already has (an older ask is then taken back).
create or replace function public.shop_set_cost(p_product uuid, p_cost numeric, p_mrp numeric default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v text := my_shop();
  sp shop_products;
  v_name text;
  v_old numeric;
  v_mrp numeric;
begin
  if v is null then raise exception 'Only a Jholzo shop login can do this.'; end if;
  if p_cost is null or p_cost <= 0 or p_cost > 100000 then raise exception 'Write your price in rupees.'; end if;
  if p_mrp is not null and (p_mrp <= 0 or p_mrp > 100000) then raise exception 'Check the MRP.'; end if;
  select * into sp from shop_products where product_id = p_product and shop_id = v for update;
  if sp.product_id is null then raise exception 'This item is not in your list.'; end if;
  select cost into v_old from product_costs where product_id = p_product;
  if v_old > 0 and (p_cost > v_old * 3 or p_cost < v_old / 3) then
    raise exception 'That is very different from your old price (₹%). Check it, or call Jholzo.', round(v_old);
  end if;
  if p_mrp is not null and p_cost > p_mrp then raise exception 'Your price can''t be more than the MRP.'; end if;
  v_mrp := case when p_mrp is distinct from sp.mrp then p_mrp end;
  if p_cost is not distinct from v_old and v_mrp is null then
    update shop_products set ask_cost = null, ask_mrp = null, ask_at = null, refused_cost = null where product_id = p_product;
    return jsonb_build_object('ok', true, 'waiting', false);
  end if;
  if sp.ask_cost is not distinct from p_cost and sp.ask_mrp is not distinct from v_mrp then
    return jsonb_build_object('ok', true, 'waiting', true);      -- asked already: not twice in the log
  end if;
  update shop_products set ask_cost = p_cost, ask_mrp = v_mrp, ask_at = now(), refused_cost = null where product_id = p_product;
  select name || ' · ' || size into v_name from products where id = p_product;
  insert into shop_log (shop_id, product_id, item, kind, old_value, new_value, by_name)
  values (v, p_product, v_name, 'ask', v_old, p_cost, (select name from shops where id = v));
  return jsonb_build_object('ok', true, 'waiting', true);
end
$$;
revoke all on function public.shop_set_cost(uuid, numeric, numeric) from public, anon;
grant execute on function public.shop_set_cost(uuid, numeric, numeric) to authenticated;

/* ---------- the owner ---------- */

create or replace function public.admin_shop_board(p_shop text default 'ranjit') returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  return jsonb_build_object(
    'may_decide', is_owner(),
    'shop', (select jsonb_build_object('id', id, 'name', name, 'markup', markup_loose,
       'login', (select jsonb_build_object('email', u.email, 'last', u.last_sign_in_at) from riders r join auth.users u on u.id = r.user_id where r.shop_id = s.id and r.role = 'shop' and r.active limit 1))
       from shops s where id = p_shop),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'size', p.size, 'category', coalesce(c.name, 'Other'), 'photo', p.photo_url,
        'price', p.price, 'compare', p.compare_price, 'mrp', sp.mrp, 'cost', pc.cost, 'loose', sp.auto_price, 'in_stock', p.available,
        'cost_at', sp.cost_at, 'new', sp.cost_at is not null and (sp.seen_at is null or sp.cost_at > sp.seen_at),
        'ask_cost', sp.ask_cost, 'ask_mrp', sp.ask_mrp, 'ask_at', sp.ask_at,
        'ask_rule', case when sp.ask_cost is not null and sp.auto_price then least(shop_rule_price(sp.ask_cost, p_shop), coalesce(sp.ask_mrp, sp.mrp)::int) end,
        'rule', case when pc.cost is not null then shop_rule_price(pc.cost, p_shop) end) order by c.sort nulls last, p.name, p.size), '[]')
      from shop_products sp join products p on p.id = sp.product_id and p.status = 'active'
      left join categories c on c.id = p.category_id left join product_costs pc on pc.product_id = p.id
      where sp.shop_id = p_shop),
    'requests', (select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc), '[]')
      from (select * from shop_requests where shop_id = p_shop and (status = 'waiting' or decided_at > now() - interval '7 days') order by created_at desc limit 80) q),
    'log', (select coalesce(jsonb_agg(to_jsonb(l) order by l.at desc), '[]') from (select * from shop_log where shop_id = p_shop order by at desc limit 60) l),
    'categories', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by sort nulls last, name), '[]') from categories));
end
$$;
revoke all on function public.admin_shop_board(text) from public, anon;
grant execute on function public.admin_shop_board(text) to authenticated;

-- p_cost: the asked price the owner saw (the shop may have changed it since). p_price: a new price for customers, or
-- null: a packed item keeps its price, a loose one follows the rule.
create or replace function public.admin_shop_decide(p_product uuid, p_yes boolean, p_cost numeric, p_price integer default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  sp shop_products;
  p products;
  v_old numeric;
  v_mrp numeric;
  v_price int := p_price;
  v_item text;
begin
  if not is_owner() then raise exception 'Only the owner can say yes or no to a shop''s price.'; end if;
  select * into sp from shop_products where product_id = p_product for update;
  if sp.ask_cost is null then raise exception 'This price is already done.'; end if;
  if sp.ask_cost is distinct from p_cost then raise exception 'The shop changed this price again. Look once more.'; end if;
  select * into p from products where id = p_product;
  v_item := p.name || ' · ' || p.size;
  select cost into v_old from product_costs where product_id = p_product;
  if not coalesce(p_yes, false) then
    update shop_products set ask_cost = null, ask_mrp = null, ask_at = null, refused_cost = sp.ask_cost where product_id = p_product;
    insert into shop_log (shop_id, product_id, item, kind, old_value, new_value, by_name) values (sp.shop_id, p_product, v_item, 'refused', v_old, sp.ask_cost, 'Owner');
    return;
  end if;
  v_mrp := coalesce(sp.ask_mrp, sp.mrp);
  if v_price is null and sp.auto_price then v_price := least(shop_rule_price(sp.ask_cost, sp.shop_id), v_mrp::int); end if;
  if v_price is not null and v_price <= 0 then raise exception 'Write the price for customers.'; end if;
  if v_price > v_mrp then raise exception 'The price can''t be more than the MRP (₹%).', v_mrp; end if;
  insert into product_costs (product_id, cost) values (p_product, sp.ask_cost)
  on conflict (product_id) do update set cost = excluded.cost, updated_at = now();
  update shop_products set mrp = v_mrp, cost_at = now(), seen_at = now(), ask_cost = null, ask_mrp = null, ask_at = null, refused_cost = null where product_id = p_product;
  -- Orders not delivered yet whose item is not bought yet: the rider pays today's price.
  insert into order_item_costs (order_item_id, cost)
  select oi.id, sp.ask_cost from order_items oi join orders o on o.id = oi.order_id and o.status in ('placed', 'confirmed')
   where oi.product_id = p_product and not oi.picked
  on conflict (order_item_id) do update set cost = excluded.cost;
  if v_price is distinct from p.price and v_price is not null then
    update products set price = v_price, compare_price = case when v_mrp > v_price then v_mrp::int end, updated_at = now() where id = p_product;
    insert into shop_log (shop_id, product_id, item, kind, old_value, new_value, by_name) values (sp.shop_id, p_product, v_item, 'owner_price', p.price, v_price, 'Owner');
  end if;
  insert into shop_log (shop_id, product_id, item, kind, old_value, new_value, by_name) values (sp.shop_id, p_product, v_item, 'price', v_old, sp.ask_cost, 'Owner said yes');
end
$$;
revoke all on function public.admin_shop_decide(uuid, boolean, numeric, integer) from public, anon;
grant execute on function public.admin_shop_decide(uuid, boolean, numeric, integer) to authenticated;

-- The number on Admin's menu: prices and new items waiting for the owner.
create or replace function public.admin_shop_waiting() returns integer
language sql stable security definer set search_path = public as $$
  select case when is_admin() then
    (select count(*) from shop_products where ask_cost is not null)::int + (select count(*) from shop_requests where status = 'waiting')::int
  else 0 end
$$;
revoke all on function public.admin_shop_waiting() from public, anon;
grant execute on function public.admin_shop_waiting() to authenticated;

notify pgrst, 'reload schema';
