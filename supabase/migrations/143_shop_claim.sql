-- Update 143: the shop picks its own items (jholzo.com/seller → "All items").
--  * All items: every grocery item in the app that no shop has yet, except the sabzi supplier's vegetables, Home &
--    Kitchen, and Eggs, Meat & Fish. With the app's price (customers see it anyway) and the MRP when there is one.
--  * "This is my item" (after "Are you sure?") puts it in the shop's own list; "This is not my item" takes it out.
--    Both are in the log the owner sees (Admin → Ranjit Store).
-- Run once in Supabase → SQL Editor, after 142. Safe to run again.

alter table public.shop_log drop constraint if exists shop_log_kind_check;
alter table public.shop_log add constraint shop_log_kind_check
  check (kind in ('price', 'stock', 'request', 'added', 'rejected', 'owner_price', 'claim', 'unclaim'));

-- Items a shop may claim: in the app, nobody's yet, not vegetables / kitchen / meat.
create or replace function public.shop_claimable(p products) returns boolean
language sql stable security definer set search_path = public as $$
  select p.status = 'active' and not coalesce(p.food_addon, false)
     and coalesce(p.category_id, '') not in ('home', 'meat')
     and not exists (select 1 from supplier_products s where s.product_id = p.id)
     and not exists (select 1 from shop_products s where s.product_id = p.id)
     and not (p.category_id = 'vegetables' and p.name !~* '(apple|seb|coconut|nariyal|grape|angoor|guava|amrood|orange|santra|pineapple|ananas|pomegranate|anar|banana|kela|papaya|mango|watermelon|kiwi|pear|litchi|chiku|dates)')
$$;
revoke all on function public.shop_claimable(products) from public, anon, authenticated;

create or replace function public.shop_catalog() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v text := my_shop();
begin
  if v is null then raise exception 'Only a Jholzo shop login can open this.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'size', p.size, 'category', coalesce(c.name, 'Other'),
      'photo', p.photo_url, 'price', p.price, 'mrp', p.compare_price) order by c.sort nulls last, p.name, p.size), '[]')
    from products p left join categories c on c.id = p.category_id
    where shop_claimable(p));
end
$$;
revoke all on function public.shop_catalog() from public, anon;
grant execute on function public.shop_catalog() to authenticated;

create or replace function public.shop_claim(p_product uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v text := my_shop();
  p products;
begin
  if v is null then raise exception 'Only a Jholzo shop login can do this.'; end if;
  select * into p from products where id = p_product for update;
  if p.id is null or not shop_claimable(p) then raise exception 'This item can''t be added. Reload the page.'; end if;
  insert into shop_products (product_id, shop_id, auto_price, mrp)
  values (p.id, v, p.category_id = 'vegetables', case when p.category_id = 'vegetables' then p.compare_price else coalesce(p.compare_price, p.price) end);
  insert into shop_log (shop_id, product_id, item, kind, by_name) values (v, p.id, p.name || ' · ' || p.size, 'claim', (select name from shops where id = v));
end
$$;
create or replace function public.shop_unclaim(p_product uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v text := my_shop();
  p products;
begin
  if v is null then raise exception 'Only a Jholzo shop login can do this.'; end if;
  delete from shop_products where product_id = p_product and shop_id = v;
  if not found then raise exception 'This item is not in your list.'; end if;
  select * into p from products where id = p_product;
  insert into shop_log (shop_id, product_id, item, kind, by_name) values (v, p_product, p.name || ' · ' || p.size, 'unclaim', (select name from shops where id = v));
end
$$;
revoke all on function public.shop_claim(uuid), public.shop_unclaim(uuid) from public, anon;
grant execute on function public.shop_claim(uuid), public.shop_unclaim(uuid) to authenticated;

notify pgrst, 'reload schema';
