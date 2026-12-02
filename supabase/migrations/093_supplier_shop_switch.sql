-- 093: the sabzi supplier's "Shop open / Shop closed" switch, and the supplier's price on the rider page.
-- 1. jholzo.com/supplier → one big switch. Closed: every supplier item goes Out of stock in the apps. Open: the
--    items that were in stock when the shop closed come back (an item the supplier had marked out stays out).
--    While closed, single items can't be switched (open the shop first). The owner can use it too (Admin).
-- 2. The rider page (and the Partner app, which shows it) always shows what to pay the supplier for each sabzi
--    item, even with "Riders buy the items at the shop" off: it moves with the supplier's rate (update 091).
--    Other items still show no prices to riders while that switch is off, as before (update 048).
-- Run once in Supabase → SQL Editor, after 091. Safe to run again.

create table if not exists public.supplier_shop (
  id int primary key default 1 check (id = 1),
  open boolean not null default true,
  changed_at timestamptz not null default now(),
  changed_by text not null default '',
  kept uuid[] not null default '{}'          -- items in stock when the shop closed, back in stock when it opens
);
insert into public.supplier_shop (id) values (1) on conflict (id) do nothing;
alter table public.supplier_shop enable row level security;
drop policy if exists "owner reads supplier shop" on public.supplier_shop;
create policy "owner reads supplier shop" on public.supplier_shop for select using (is_admin());

alter table public.supplier_price_log drop constraint if exists supplier_price_log_kind_check;
alter table public.supplier_price_log add constraint supplier_price_log_kind_check
  check (kind in ('rate', 'stock', 'markup', 'rule', 'shop'));

create or replace function public.supplier_shop_state() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_admin() or is_supplier()) then raise exception 'Only the Jholzo supplier can see this.'; end if;
  return (select jsonb_build_object('open', open, 'changed_at', changed_at, 'changed_by', changed_by) from supplier_shop where id = 1);
end
$$;
revoke execute on function public.supplier_shop_state() from public, anon;
grant execute on function public.supplier_shop_state() to authenticated;

create or replace function public.supplier_set_shop(p_open boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  sh supplier_shop;
  v_n int := 0;
begin
  if not (is_admin() or is_supplier()) then raise exception 'Only the Jholzo supplier can do this.'; end if;
  select * into sh from supplier_shop where id = 1 for update;
  if coalesce(p_open, true) = sh.open then
    return jsonb_build_object('open', sh.open, 'changed', 0);
  end if;
  if not coalesce(p_open, true) then
    -- Closing: remember what is in stock now, then switch every supplier item off.
    update supplier_shop set kept = coalesce((
        select array_agg(p.id) from supplier_products sp join products p on p.id = sp.product_id where p.available), '{}'),
      open = false, changed_at = now(), changed_by = supplier_actor_name()
     where id = 1;
    update products p set available = false, updated_at = now()
      from supplier_products sp where sp.product_id = p.id and p.available;
    get diagnostics v_n = row_count;
  else
    -- Opening: the items that were in stock come back.
    update products p set available = true, updated_at = now()
      from supplier_products sp where sp.product_id = p.id and p.id = any (sh.kept) and not p.available;
    get diagnostics v_n = row_count;
    update supplier_shop set kept = '{}', open = true, changed_at = now(), changed_by = supplier_actor_name() where id = 1;
  end if;
  insert into supplier_price_log (by_name, item, kind, in_stock)
  values (supplier_actor_name(), case when p_open then 'Shop opened' else 'Shop closed' end, 'shop', coalesce(p_open, true));
  return jsonb_build_object('open', coalesce(p_open, true), 'changed', v_n);
end
$$;
revoke execute on function public.supplier_set_shop(boolean) from public, anon;
grant execute on function public.supplier_set_shop(boolean) to authenticated;

-- Single items while the shop is closed: not for the supplier (open the shop first); same as update 091 otherwise.
create or replace function public.supplier_set_stock(p_name text, p_in_stock boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_n int;
begin
  if not (is_admin() or is_supplier()) then raise exception 'Only the Jholzo supplier can change stock.'; end if;
  if not is_admin() and not coalesce((select open from supplier_shop where id = 1), true) then
    raise exception 'The shop is closed. Tap "Open shop" first.';
  end if;
  update products p set available = coalesce(p_in_stock, true), updated_at = now()
    from supplier_products sp
   where sp.product_id = p.id and p.status = 'active' and lower(p.name) = lower(trim(p_name))
     and p.available is distinct from coalesce(p_in_stock, true);
  get diagnostics v_n = row_count;
  if v_n > 0 then
    insert into supplier_price_log (by_name, item, kind, in_stock) values (supplier_actor_name(), trim(p_name), 'stock', coalesce(p_in_stock, true));
  end if;
end
$$;
revoke execute on function public.supplier_set_stock(text, boolean) from public, anon;
grant execute on function public.supplier_set_stock(text, boolean) to authenticated;

-- 2. What the rider pays for an item (updates 043, 048): sabzi items always carry the supplier's price.
create or replace function public.shop_price_of(p_item order_items) returns jsonb
language sql stable security definer set search_path = public as $$
  select case
    when is_admin() or riders_buy() then jsonb_build_object(
      'buy_price', coalesce((select c.cost from order_item_costs c where c.order_item_id = p_item.id),
                            (select c.cost from product_costs c where c.product_id = p_item.product_id)),
      'mrp', coalesce((select p.compare_price from products p where p.id = p_item.product_id), p_item.price_snapshot),
      'sabzi', exists (select 1 from supplier_products sp where sp.product_id = p_item.product_id))
    when exists (select 1 from supplier_products sp where sp.product_id = p_item.product_id) then jsonb_build_object(
      'buy_price', coalesce((select c.cost from order_item_costs c where c.order_item_id = p_item.id),
                            (select c.cost from product_costs c where c.product_id = p_item.product_id)),
      'mrp', null, 'sabzi', true)
    else jsonb_build_object('buy_price', null, 'mrp', null, 'sabzi', false)
  end
$$;
revoke execute on function public.shop_price_of(order_items) from public, anon, authenticated;

notify pgrst, 'reload schema';
