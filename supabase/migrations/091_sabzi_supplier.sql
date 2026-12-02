-- 091: the sabzi supplier (jholzo.com/supplier).
-- The supplier logs in on their phone and, for each vegetable, writes the rate THEY give Jholzo (₹ per kg, or per
-- piece) and marks it in / out of stock. From that rate the database works out Jholzo's buy price for every pack
-- (500 g, 1 kg…) and the customer price, with the owner's markup and rounded to a clean figure (₹5 steps; whole
-- rupees under ₹15). The supplier never sees or sets the markup or the customer price.
-- A new item from the supplier is only a request: it lands in Admin → Wholesale prices like a survey card.
-- Add the supplier in Admin → Settings → Team as "Sabzi supplier" (create their login in Supabase first).
-- Run once in Supabase → SQL Editor, after 090. Safe to run again; nothing is deleted.

-- 1. The role --------------------------------------------------------------------------------------------------
alter table public.riders drop constraint if exists riders_role_check;
alter table public.riders add constraint riders_role_check check (role in ('rider', 'executive', 'collector', 'supplier'));

create or replace function public.is_supplier() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from riders where user_id = auth.uid() and active and role = 'supplier')
$$;
grant execute on function public.is_supplier() to anon, authenticated;

create or replace function public.admin_add_rider(p_email text, p_name text, p_phone text, p_role text default 'rider') returns void
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if not is_admin() then raise exception 'Admins only.'; end if;
  if coalesce(p_role, 'rider') not in ('rider', 'executive', 'collector', 'supplier') then
    raise exception 'Choose Rider, Executive, Price collector or Sabzi supplier.';
  end if;
  select id into v_id from auth.users where lower(email) = lower(trim(p_email));
  if v_id is null then
    raise exception 'No login with this email yet. First create it in Supabase → Authentication → Users → Add user.';
  end if;
  if exists (select 1 from admins where user_id = v_id) then raise exception 'This is the owner login.'; end if;
  insert into riders (user_id, name, phone, role) values (v_id, trim(p_name), coalesce(trim(p_phone), ''), coalesce(p_role, 'rider'))
  on conflict (user_id) do update set name = excluded.name, phone = excluded.phone, role = excluded.role, active = true;
end
$$;
revoke execute on function public.admin_add_rider(text, text, text, text) from public, anon;
grant execute on function public.admin_add_rider(text, text, text, text) to authenticated;

-- 2. Which products the supplier handles, the owner's markup, and the log --------------------------------------
create table if not exists public.supplier_products (
  product_id uuid primary key references public.products on delete cascade,
  markup numeric(5,2) check (markup is null or (markup >= 0 and markup <= 100)),   -- null = the slab markup
  added_at timestamptz not null default now()
);
alter table public.supplier_products enable row level security;
drop policy if exists "owner manages supplier products" on public.supplier_products;
create policy "owner manages supplier products" on public.supplier_products for all using (is_admin()) with check (is_admin());

-- Markup on the buy price of one pack: cheap packs need more to cover packing and delivery, costly ones less so
-- the customer still gets a fair price. Pack cost under ₹30 / ₹30–60 / over ₹60.
alter table public.private_settings
  add column if not exists supplier_markup_low numeric(5,2) not null default 25,
  add column if not exists supplier_markup_mid numeric(5,2) not null default 20,
  add column if not exists supplier_markup_high numeric(5,2) not null default 12;
insert into public.private_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.supplier_price_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  by_id uuid default auth.uid(),
  by_name text not null default '',
  item text not null,
  kind text not null check (kind in ('rate', 'stock', 'markup', 'rule')),
  unit text not null default '',
  old_rate numeric(10,2),
  new_rate numeric(10,2),
  in_stock boolean,
  prices jsonb not null default '[]'      -- [{size, cost, old_price, new_price}]
);
create index if not exists supplier_price_log_at on public.supplier_price_log (at desc);
alter table public.supplier_price_log enable row level security;
drop policy if exists "owner reads supplier log" on public.supplier_price_log;
create policy "owner reads supplier log" on public.supplier_price_log for select using (is_admin());
revoke insert, update, delete on public.supplier_price_log from anon, authenticated;

-- 3. The maths -------------------------------------------------------------------------------------------------
-- How much of the rate unit one pack is: '500 g' → 0.5 (kg), '1 kg' → 1, '6 pc' → 6 (pc). Anything else is one pack.
create or replace function public.supplier_qty(p_size text) returns numeric
language plpgsql immutable as $$
declare
  m text[] := regexp_match(lower(coalesce(p_size, '')), '^\s*([0-9]+(?:\.[0-9]+)?)\s*(kg|kgs|g|gm|gms|gram|grams|pc|pcs|piece|pieces)\y');
begin
  if m is null or m[1]::numeric <= 0 then return 1; end if;
  if m[2] in ('g', 'gm', 'gms', 'gram', 'grams') then return m[1]::numeric / 1000; end if;
  return m[1]::numeric;
end
$$;

create or replace function public.supplier_unit(p_size text) returns text
language sql immutable as $$
  select case
    when lower(coalesce(p_size, '')) ~ '^\s*[0-9]+(\.[0-9]+)?\s*(kg|kgs|g|gm|gms|gram|grams)\y' then 'kg'
    when lower(coalesce(p_size, '')) ~ '^\s*[0-9]+(\.[0-9]+)?\s*(pc|pcs|piece|pieces)\y' then 'pc'
    else 'pack' end
$$;

-- Customer price from the buy price: + markup, then the nearest clean figure (₹1 under ₹15, ₹5 up to ₹200,
-- ₹10 above). Jholzo always keeps at least ₹2 on a pack; if rounding goes below that, the next step up.
create or replace function public.supplier_price(p_cost numeric, p_markup numeric) returns int
language plpgsql immutable as $$
declare
  t numeric := p_cost * (1 + coalesce(p_markup, 20) / 100);
  step int := case when t < 15 then 1 when t < 200 then 5 else 10 end;
  p numeric := round(t / step) * step;
  low numeric := p_cost + 2;
begin
  while p < low loop p := p + step; end loop;
  return greatest(p, 1)::int;
end
$$;

-- The markup for one pack: the owner's own number for that item, else the slab for its buy price.
create or replace function public.supplier_markup_for(p_product uuid, p_cost numeric) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select markup from supplier_products where product_id = p_product),
    (select case when p_cost < 30 then supplier_markup_low when p_cost <= 60 then supplier_markup_mid else supplier_markup_high end
       from private_settings where id = 1),
    20)
$$;
revoke execute on function public.supplier_markup_for(uuid, numeric) from public, anon, authenticated;

-- 4. What the supplier page reads ------------------------------------------------------------------------------
-- One row per vegetable (packs of the same name are one item: Onion 500 g and Onion 1 kg share one rate).
-- The owner also gets each pack's customer price, markup and the price the rule would give.
create or replace function public.supplier_items() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_owner boolean := is_admin();
begin
  if not (v_owner or is_supplier()) then raise exception 'Only the Jholzo supplier can open this.'; end if;
  return coalesce((
    select jsonb_agg(g order by g ->> 'name')
    from (
      select jsonb_build_object(
        'name', min(p.name),
        'photo', (array_agg(p.photo_url order by supplier_qty(p.size)))[1],
        'unit', min(supplier_unit(p.size)),
        'rate', (array_agg(round(c.cost / supplier_qty(p.size), 2) order by c.updated_at desc nulls last) filter (where c.cost is not null))[1],
        'in_stock', bool_and(p.available),
        'updated_at', max(c.updated_at),
        'packs', jsonb_agg(jsonb_build_object(
            'product_id', p.id, 'size', p.size, 'qty', supplier_qty(p.size), 'cost', c.cost, 'available', p.available)
          || case when v_owner then jsonb_build_object(
            'price', p.price, 'markup', sp.markup,
            'markup_used', case when c.cost is null then null else supplier_markup_for(p.id, c.cost) end,
            'rule_price', case when c.cost is null then null else supplier_price(c.cost, supplier_markup_for(p.id, c.cost)) end)
            else '{}'::jsonb end
          order by supplier_qty(p.size))
      ) g
      from supplier_products sp
      join products p on p.id = sp.product_id and p.status = 'active'
      left join product_costs c on c.product_id = p.id
      group by lower(p.name)
    ) x
  ), '[]'::jsonb);
end
$$;
revoke execute on function public.supplier_items() from public, anon;
grant execute on function public.supplier_items() to authenticated;

-- Who is acting, for the log.
create or replace function public.supplier_actor_name() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select nullif(trim(name), '') from riders where user_id = auth.uid()),
                  case when is_admin() then 'Owner' else 'Supplier' end)
$$;
revoke execute on function public.supplier_actor_name() from public, anon, authenticated;

-- Re-price every pack of one item from its buy price. Returns [{size, cost, old_price, new_price}].
create or replace function public.supplier_reprice(p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_price int;
  v_out jsonb := '[]'::jsonb;
begin
  for r in
    select p.id, p.size, p.price, c.cost from supplier_products sp
    join products p on p.id = sp.product_id and p.status = 'active'
    join product_costs c on c.product_id = p.id
    where lower(p.name) = lower(trim(p_name))
  loop
    v_price := supplier_price(r.cost, supplier_markup_for(r.id, r.cost));
    if v_price is distinct from r.price then
      update products set price = v_price,
             compare_price = case when compare_price is not null and compare_price <= v_price then null else compare_price end,
             updated_at = now()
       where id = r.id;
    end if;
    v_out := v_out || jsonb_build_object('size', r.size, 'cost', r.cost, 'old_price', r.price, 'new_price', v_price);
  end loop;
  return v_out;
end
$$;
revoke execute on function public.supplier_reprice(text) from public, anon, authenticated;

-- 5. What the supplier can do ----------------------------------------------------------------------------------
-- The new rate for one item (₹ per kg / per piece / per pack). Every pack of it gets its buy price and a new
-- customer price. A rate more than 3× or less than a third of the old one is refused for the supplier (a typing
-- slip like 500 for 50): the owner can still set it. Open orders whose item is not bought yet move to the new rate.
create or replace function public.supplier_set_rate(p_name text, p_rate numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_owner boolean := is_admin();
  r record;
  v_old numeric;
  v_unit text;
  v_n int := 0;
  v_prices jsonb;
begin
  if not (v_owner or is_supplier()) then raise exception 'Only the Jholzo supplier can change rates.'; end if;
  if p_rate is null or p_rate <= 0 or p_rate > 100000 then raise exception 'Enter the rate in rupees.'; end if;
  for r in
    select p.id, p.size, c.cost from supplier_products sp
    join products p on p.id = sp.product_id and p.status = 'active'
    left join product_costs c on c.product_id = p.id
    where lower(p.name) = lower(trim(p_name))
    order by c.updated_at desc nulls last
  loop
    if v_n = 0 then
      v_unit := supplier_unit(r.size);
      if r.cost is not null then v_old := round(r.cost / supplier_qty(r.size), 2); end if;
      if not v_owner and v_old > 0 and (p_rate > v_old * 3 or p_rate < v_old / 3) then
        raise exception 'That is very different from the old rate. Check it, or call Jholzo to change it.';
      end if;
    end if;
    insert into product_costs (product_id, cost) values (r.id, round(p_rate * supplier_qty(r.size), 2))
    on conflict (product_id) do update set cost = excluded.cost, updated_at = now();
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'Item not found. Reload the page.'; end if;
  -- Orders not delivered yet whose item is not bought yet: the rider pays the shop today's rate, so their buy
  -- price (what the partner page shows to pay, and the profit) moves to the new rate too.
  insert into order_item_costs (order_item_id, cost)
  select oi.id, c.cost from order_items oi
  join orders o on o.id = oi.order_id and o.status in ('placed', 'confirmed')
  join products p on p.id = oi.product_id and lower(p.name) = lower(trim(p_name))
  join supplier_products sp on sp.product_id = p.id
  join product_costs c on c.product_id = p.id
  where not oi.picked
  on conflict (order_item_id) do update set cost = excluded.cost;
  v_prices := supplier_reprice(p_name);
  insert into supplier_price_log (by_name, item, kind, unit, old_rate, new_rate, prices)
  values (supplier_actor_name(), trim(p_name), 'rate', v_unit, v_old, p_rate, v_prices);
  return jsonb_build_object('packs', v_n);
end
$$;
revoke execute on function public.supplier_set_rate(text, numeric) from public, anon;
grant execute on function public.supplier_set_rate(text, numeric) to authenticated;

create or replace function public.supplier_set_stock(p_name text, p_in_stock boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_n int;
begin
  if not (is_admin() or is_supplier()) then raise exception 'Only the Jholzo supplier can change stock.'; end if;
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

-- What riders pay the shop for each sabzi pack today (the partner page's "Sabzi rates"). Riders and the owner only.
create or replace function public.partner_sabzi_rates() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_admin() or is_rider()) then raise exception 'Only Jholzo riders can see this.'; end if;
  return coalesce((
    select jsonb_agg(g order by g ->> 'name')
    from (
      select jsonb_build_object(
        'name', min(p.name),
        'photo', (array_agg(p.photo_url order by supplier_qty(p.size)))[1],
        'in_stock', bool_and(p.available),
        'updated_at', max(c.updated_at),
        'packs', jsonb_agg(jsonb_build_object('size', p.size, 'cost', c.cost) order by supplier_qty(p.size))
      ) g
      from supplier_products sp
      join products p on p.id = sp.product_id and p.status = 'active'
      left join product_costs c on c.product_id = p.id
      group by lower(p.name)
    ) x
  ), '[]'::jsonb);
end
$$;
revoke execute on function public.partner_sabzi_rates() from public, anon;
grant execute on function public.partner_sabzi_rates() to authenticated;

-- 6. What the owner can do (Admin → Sabzi supplier) -------------------------------------------------------------
-- One item's own markup (null = back to the slab); its packs are re-priced at once.
create or replace function public.admin_supplier_markup(p_name text, p_markup numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_prices jsonb;
begin
  if not is_admin() then raise exception 'Admins only.'; end if;
  if p_markup is not null and (p_markup < 0 or p_markup > 100) then raise exception 'Markup must be 0 to 100%%.'; end if;
  update supplier_products sp set markup = p_markup
    from products p where p.id = sp.product_id and lower(p.name) = lower(trim(p_name));
  v_prices := supplier_reprice(p_name);
  insert into supplier_price_log (by_name, item, kind, new_rate, prices)
  values (supplier_actor_name(), trim(p_name), 'markup', p_markup, v_prices);
  return v_prices;
end
$$;
revoke execute on function public.admin_supplier_markup(text, numeric) from public, anon;
grant execute on function public.admin_supplier_markup(text, numeric) to authenticated;

-- Put the rule on every supplier item now (after changing the slabs, or the first time). Returns how many
-- packs changed price.
create or replace function public.admin_supplier_apply_rule() returns int
language plpgsql security definer set search_path = public as $$
declare
  n text;
  v_prices jsonb;
  v_changed int := 0;
begin
  if not is_admin() then raise exception 'Admins only.'; end if;
  for n in select distinct lower(p.name) from supplier_products sp join products p on p.id = sp.product_id loop
    v_prices := supplier_reprice(n);
    v_changed := v_changed + (select count(*) from jsonb_array_elements(v_prices) e where (e ->> 'old_price') is distinct from (e ->> 'new_price'));
  end loop;
  insert into supplier_price_log (by_name, item, kind) values (supplier_actor_name(), 'All items', 'rule');
  return v_changed;
end
$$;
revoke execute on function public.admin_supplier_apply_rule() from public, anon;
grant execute on function public.admin_supplier_apply_rule() to authenticated;

-- 7. New item requests: a survey card in Admin → Wholesale prices ----------------------------------------------
drop policy if exists "supplier adds survey" on public.survey_items;
create policy "supplier adds survey" on public.survey_items for insert with check (is_supplier() and created_by = auth.uid() and not done);
drop policy if exists "supplier reads own survey" on public.survey_items;
create policy "supplier reads own survey" on public.survey_items for select using (is_supplier() and created_by = auth.uid());
drop policy if exists "supplier deletes own survey" on public.survey_items;
create policy "supplier deletes own survey" on public.survey_items for delete using (is_supplier() and created_by = auth.uid() and not done);

drop policy if exists "supplier survey photos upload" on storage.objects;
create policy "supplier survey photos upload" on storage.objects for insert
  with check (bucket_id = 'survey' and is_supplier() and name like 'supplier/%');
drop policy if exists "supplier survey photos view" on storage.objects;
create policy "supplier survey photos view" on storage.objects for select
  using (bucket_id = 'survey' and is_supplier() and name like 'supplier/%');
drop policy if exists "supplier survey photos delete" on storage.objects;
create policy "supplier survey photos delete" on storage.objects for delete
  using (bucket_id = 'survey' and is_supplier() and name like 'supplier/%');

-- 8. Start with today's vegetables (not the fruits); the owner can add or remove items later ---------------------
insert into public.supplier_products (product_id)
select p.id from public.products p
where p.category_id = 'vegetables'
  and p.name !~* '(apple|seb|coconut|nariyal|grape|angoor|guava|amrood|orange|santra|pineapple|ananas|pomegranate|anar|banana|kela|papaya|mango|aam|watermelon|tarbooz|kiwi|pear|litchi|chiku)'
on conflict (product_id) do nothing;

-- Onion sells cheapest in the bazaar: keep it near the market price (7% ≈ ₹28 → ₹30 for 500 g).
update public.supplier_products sp set markup = 7
  from public.products p where p.id = sp.product_id and lower(p.name) = 'onion (pyaz)' and sp.markup is null;

notify pgrst, 'reload schema';
