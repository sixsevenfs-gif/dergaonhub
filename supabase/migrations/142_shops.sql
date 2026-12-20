-- Update 142: a grocery shop that supplies Jholzo (first: Ranjit Store) gets its own phone page, jholzo.com/seller.
--  * The shop sees ONLY its own items: photo, name, size, MRP, and what it charges Jholzo (it writes that itself), and
--    marks items in / out of stock. It never sees Jholzo's price or margin.
--  * Loose items (fruits, dal, eggs…, auto_price): Jholzo's price = the shop's price + the shop's markup (20%),
--    rounded like the sabzi rule. Packed items with an MRP: the owner sets the price; a new shop price shows up in
--    Admin as "price changed", with the margin.
--  * New item: photo, name, size, MRP, the shop's price. It waits in Admin → Ranjit Store until the owner approves it
--    (then it is a product, in the shop's list) or rejects it.
--  * Separate from the sabzi supplier (091): own tables and login role ('shop'), so neither sees the other's items.
-- Run once in Supabase → SQL Editor, after 091. Safe to run again.

do $$
declare v text;
begin
  select pg_get_constraintdef(oid) into v from pg_constraint where conname = 'riders_role_check';
  if v is not null and position('''shop''' in v) = 0 then
    alter table public.riders drop constraint riders_role_check;
    execute 'alter table public.riders add constraint riders_role_check ' || replace(v, ']))', ', ''shop''::text]))');
  end if;
end
$$;

create table if not exists public.shops (
  id text primary key,
  name text not null,
  markup_loose numeric(5,2) not null default 20 check (markup_loose between 0 and 100),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
insert into public.shops (id, name) values ('ranjit', 'Ranjit Store') on conflict (id) do nothing;
alter table public.riders add column if not exists shop_id text references public.shops on delete set null;

create table if not exists public.shop_products (
  product_id uuid primary key references public.products on delete cascade,
  shop_id text not null references public.shops on delete cascade,
  auto_price boolean not null default false,   -- loose item: Jholzo's price follows the shop's price
  mrp numeric(10,2) check (mrp is null or mrp > 0),
  cost_at timestamptz,                         -- when the shop last changed its price
  seen_at timestamptz,                         -- when the owner last looked at this item's price
  added_at timestamptz not null default now()
);
create index if not exists shop_products_shop on public.shop_products (shop_id);

create table if not exists public.shop_requests (
  id uuid primary key default gen_random_uuid(),
  shop_id text not null references public.shops on delete cascade,
  created_at timestamptz not null default now(),
  created_by uuid,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  size text not null default '' check (char_length(size) <= 30),
  mrp numeric(10,2) check (mrp is null or (mrp > 0 and mrp <= 100000)),
  cost numeric(10,2) not null check (cost > 0 and cost <= 100000),
  photo text not null default '',
  note text not null default '' check (char_length(note) <= 200),
  status text not null default 'waiting' check (status in ('waiting', 'added', 'rejected')),
  owner_note text not null default '',
  product_id uuid references public.products on delete set null,
  decided_at timestamptz
);
create index if not exists shop_requests_shop on public.shop_requests (shop_id, created_at desc);

create table if not exists public.shop_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  shop_id text not null,
  product_id uuid,
  item text not null default '',
  kind text not null check (kind in ('price', 'stock', 'request', 'added', 'rejected', 'owner_price')),
  old_value numeric(10,2),
  new_value numeric(10,2),
  in_stock boolean,
  by_name text not null default ''
);
create index if not exists shop_log_shop on public.shop_log (shop_id, at desc);

-- Nobody reads these tables directly: only the functions below.
alter table public.shops enable row level security;
alter table public.shop_products enable row level security;
alter table public.shop_requests enable row level security;
alter table public.shop_log enable row level security;
revoke all on public.shops, public.shop_products, public.shop_requests, public.shop_log from public, anon, authenticated;

-- The login's shop (null: not a shop login).
create or replace function public.my_shop() returns text
language sql stable security definer set search_path = public as $$
  select r.shop_id from riders r join shops s on s.id = r.shop_id and s.active
   where r.user_id = auth.uid() and r.active and r.role = 'shop' limit 1
$$;
grant execute on function public.my_shop() to authenticated;

-- Jholzo's price for a loose item from the shop's price (the sabzi rule's rounding, update 091).
create or replace function public.shop_rule_price(p_cost numeric, p_shop text) returns int
language sql stable security definer set search_path = public as $$
  select supplier_price(p_cost, coalesce((select markup_loose from shops where id = p_shop), 20))
$$;
revoke all on function public.shop_rule_price(numeric, text) from public, anon, authenticated;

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
        'photo', p.photo_url, 'mrp', sp.mrp, 'cost', pc.cost, 'loose', sp.auto_price, 'in_stock', p.available, 'cost_at', sp.cost_at)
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

-- The shop's price for one item (and the MRP printed on it). A price 3× or a third of the old one is refused (a
-- typing slip): the owner can still set it. A loose item gets its new Jholzo price at once.
create or replace function public.shop_set_cost(p_product uuid, p_cost numeric, p_mrp numeric default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v text := my_shop();
  sp shop_products;
  p products;
  v_old numeric;
  v_price int;
begin
  if v is null then raise exception 'Only a Jholzo shop login can do this.'; end if;
  if p_cost is null or p_cost <= 0 or p_cost > 100000 then raise exception 'Write your price in rupees.'; end if;
  if p_mrp is not null and (p_mrp <= 0 or p_mrp > 100000) then raise exception 'Check the MRP.'; end if;
  select * into sp from shop_products where product_id = p_product and shop_id = v for update;
  if sp.product_id is null then raise exception 'This item is not in your list.'; end if;
  select * into p from products where id = p_product;
  select cost into v_old from product_costs where product_id = p_product;
  if v_old > 0 and (p_cost > v_old * 3 or p_cost < v_old / 3) then
    raise exception 'That is very different from your old price (₹%). Check it, or call Jholzo.', round(v_old);
  end if;
  if p_mrp is not null and p_cost > p_mrp then raise exception 'Your price can''t be more than the MRP.'; end if;
  insert into product_costs (product_id, cost) values (p_product, p_cost)
  on conflict (product_id) do update set cost = excluded.cost, updated_at = now();
  update shop_products set cost_at = now(), mrp = coalesce(p_mrp, mrp) where product_id = p_product;
  -- Orders not delivered yet whose item is not bought yet: the rider pays today's price.
  insert into order_item_costs (order_item_id, cost)
  select oi.id, p_cost from order_items oi join orders o on o.id = oi.order_id and o.status in ('placed', 'confirmed')
   where oi.product_id = p_product and not oi.picked
  on conflict (order_item_id) do update set cost = excluded.cost;
  if sp.auto_price then
    v_price := shop_rule_price(p_cost, v);
    if p_mrp is not null or sp.mrp is not null then v_price := least(v_price, coalesce(p_mrp, sp.mrp)::int); end if;
    update products set price = v_price,
      compare_price = case when coalesce(p_mrp, sp.mrp) > v_price then coalesce(p_mrp, sp.mrp)::int end, updated_at = now()
     where id = p_product and price is distinct from v_price;
  end if;
  insert into shop_log (shop_id, product_id, item, kind, old_value, new_value, by_name)
  values (v, p_product, p.name || ' · ' || p.size, 'price', v_old, p_cost, (select name from shops where id = v));
  return jsonb_build_object('ok', true);
end
$$;
revoke all on function public.shop_set_cost(uuid, numeric, numeric) from public, anon;
grant execute on function public.shop_set_cost(uuid, numeric, numeric) to authenticated;

create or replace function public.shop_set_stock(p_product uuid, p_in_stock boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v text := my_shop();
  p products;
begin
  if v is null then raise exception 'Only a Jholzo shop login can do this.'; end if;
  if not exists (select 1 from shop_products where product_id = p_product and shop_id = v) then raise exception 'This item is not in your list.'; end if;
  update products set available = coalesce(p_in_stock, true), updated_at = now() where id = p_product and available is distinct from coalesce(p_in_stock, true)
  returning * into p;
  if p.id is not null then
    insert into shop_log (shop_id, product_id, item, kind, in_stock, by_name)
    values (v, p_product, p.name || ' · ' || p.size, 'stock', p.available, (select name from shops where id = v));
  end if;
end
$$;
revoke all on function public.shop_set_stock(uuid, boolean) from public, anon;
grant execute on function public.shop_set_stock(uuid, boolean) to authenticated;

-- A new item: waits for the owner. p_photo is the public address of the photo the page uploaded to
-- photos/shop-requests/<shop>/ (the approved product uses it as it is).
create or replace function public.shop_request_item(p_name text, p_size text, p_mrp numeric, p_cost numeric, p_photo text, p_note text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v text := my_shop();
  r uuid;
begin
  if v is null then raise exception 'Only a Jholzo shop login can do this.'; end if;
  if char_length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'Write the name of the item.'; end if;
  if p_cost is null or p_cost <= 0 then raise exception 'Write your price.'; end if;
  if p_mrp is not null and p_cost > p_mrp then raise exception 'Your price can''t be more than the MRP.'; end if;
  if coalesce(p_photo, '') !~ ('^https://[a-z0-9]+\.supabase\.co/storage/v1/object/public/photos/shop-requests/' || v || '/[A-Za-z0-9._-]+$') then raise exception 'Take a photo first.'; end if;
  if (select count(*) from shop_requests where shop_id = v and created_at > now() - interval '1 day') >= 60 then raise exception 'Too many items today. Call Jholzo.'; end if;
  insert into shop_requests (shop_id, created_by, name, size, mrp, cost, photo, note)
  values (v, auth.uid(), left(btrim(p_name), 80), left(btrim(coalesce(p_size, '')), 30), p_mrp, p_cost, p_photo, left(btrim(coalesce(p_note, '')), 200))
  returning id into r;
  insert into shop_log (shop_id, item, kind, new_value, by_name) values (v, btrim(p_name) || ' · ' || btrim(coalesce(p_size, '')), 'request', p_cost, (select name from shops where id = v));
  return r;
end
$$;
revoke all on function public.shop_request_item(text, text, numeric, numeric, text, text) from public, anon;
grant execute on function public.shop_request_item(text, text, numeric, numeric, text, text) to authenticated;

-- Its own photos only, in the public photos bucket (an approved one becomes the product photo as it is).
drop policy if exists "shop request photos" on storage.objects;
create policy "shop request photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and my_shop() is not null and name like 'shop-requests/' || my_shop() || '/%');

/* ---------- the owner ---------- */

create or replace function public.admin_shop_board(p_shop text default 'ranjit') returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  return jsonb_build_object(
    'shop', (select jsonb_build_object('id', id, 'name', name, 'markup', markup_loose,
       'login', (select jsonb_build_object('email', u.email, 'last', u.last_sign_in_at) from riders r join auth.users u on u.id = r.user_id where r.shop_id = s.id and r.role = 'shop' and r.active limit 1))
       from shops s where id = p_shop),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'size', p.size, 'category', coalesce(c.name, 'Other'), 'photo', p.photo_url,
        'price', p.price, 'compare', p.compare_price, 'mrp', sp.mrp, 'cost', pc.cost, 'loose', sp.auto_price, 'in_stock', p.available,
        'cost_at', sp.cost_at, 'new', sp.cost_at is not null and (sp.seen_at is null or sp.cost_at > sp.seen_at),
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

-- Add a waiting item to the app (it joins the shop's list) with the owner's price, or reject it.
create or replace function public.admin_shop_approve(p_request uuid, p_name text, p_size text, p_category text, p_price int, p_mrp numeric, p_loose boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  q shop_requests;
  v uuid;
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  select * into q from shop_requests where id = p_request for update;
  if q.id is null or q.status <> 'waiting' then raise exception 'This request is already done.'; end if;
  if not exists (select 1 from categories where id = p_category) then raise exception 'Pick a section.'; end if;
  if p_price is null or p_price <= 0 then raise exception 'Write the price for customers.'; end if;
  if p_mrp is not null and p_price > p_mrp then raise exception 'The price can''t be more than the MRP.'; end if;
  insert into products (name, size, category_id, keywords, price, compare_price, photo_url, available, status)
  values (left(btrim(coalesce(nullif(p_name, ''), q.name)), 80), left(btrim(coalesce(p_size, q.size)), 30), p_category, lower(btrim(coalesce(nullif(p_name, ''), q.name))),
          p_price, case when p_mrp > p_price then p_mrp::int end,
          q.photo, true, 'active')
  returning id into v;
  insert into product_costs (product_id, cost) values (v, q.cost) on conflict (product_id) do update set cost = excluded.cost;
  insert into shop_products (product_id, shop_id, auto_price, mrp, cost_at, seen_at) values (v, q.shop_id, coalesce(p_loose, false), p_mrp, now(), now());
  update shop_requests set status = 'added', product_id = v, decided_at = now() where id = q.id;
  insert into shop_log (shop_id, product_id, item, kind, new_value, by_name) values (q.shop_id, v, q.name || ' · ' || q.size, 'added', p_price, 'Owner');
  return v;
end
$$;
create or replace function public.admin_shop_reject(p_request uuid, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  update shop_requests set status = 'rejected', owner_note = left(btrim(coalesce(p_note, '')), 200), decided_at = now() where id = p_request and status = 'waiting';
  if not found then raise exception 'This request is already done.'; end if;
  insert into shop_log (shop_id, item, kind, by_name) select shop_id, name || ' · ' || size, 'rejected', 'Owner' from shop_requests where id = p_request;
end
$$;

-- The owner's price for one item, and whether it follows the shop's price (loose). Marks its new price seen.
create or replace function public.admin_shop_item(p_product uuid, p_price int, p_loose boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  sp shop_products;
  v_cost numeric;
  v_price int := p_price;
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  select * into sp from shop_products where product_id = p_product for update;
  if sp.product_id is null then raise exception 'Not a shop item.'; end if;
  select cost into v_cost from product_costs where product_id = p_product;
  if coalesce(p_loose, false) and v_cost is not null then v_price := shop_rule_price(v_cost, sp.shop_id); end if;
  if v_price is not null and sp.mrp is not null and v_price > sp.mrp then raise exception 'The price can''t be more than the MRP (₹%).', sp.mrp; end if;
  if v_price is not null and v_price > 0 then
    update products set price = v_price, compare_price = case when sp.mrp > v_price then sp.mrp::int end, updated_at = now() where id = p_product;
    insert into shop_log (shop_id, product_id, item, kind, new_value, by_name)
    select sp.shop_id, p_product, name || ' · ' || size, 'owner_price', v_price, 'Owner' from products where id = p_product;
  end if;
  update shop_products set auto_price = coalesce(p_loose, auto_price), seen_at = now() where product_id = p_product;
end
$$;
create or replace function public.admin_shop_seen(p_shop text) returns void
language sql security definer set search_path = public as $$
  update shop_products set seen_at = now() where shop_id = p_shop and is_admin();
$$;
create or replace function public.admin_shop_remove(p_product uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  delete from shop_products where product_id = p_product;
end
$$;
create or replace function public.admin_shop_markup(p_shop text, p_markup numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  if p_markup is null or p_markup < 0 or p_markup > 100 then raise exception 'Markup must be 0 to 100%%.'; end if;
  update shops set markup_loose = p_markup where id = p_shop;
end
$$;
revoke all on function public.admin_shop_board(text), public.admin_shop_approve(uuid, text, text, text, int, numeric, boolean), public.admin_shop_reject(uuid, text),
  public.admin_shop_item(uuid, int, boolean), public.admin_shop_seen(text), public.admin_shop_remove(uuid), public.admin_shop_markup(text, numeric) from public, anon;
grant execute on function public.admin_shop_board(text), public.admin_shop_approve(uuid, text, text, text, int, numeric, boolean), public.admin_shop_reject(uuid, text),
  public.admin_shop_item(uuid, int, boolean), public.admin_shop_seen(text), public.admin_shop_remove(uuid), public.admin_shop_markup(text, numeric) to authenticated;

/* ---------- Ranjit Store's items (the owner's list, 21 Dec 2026). Not the survey shops' items, not the sabzi supplier's. ---------- */

insert into public.shop_products (product_id, shop_id, auto_price, mrp)
select p.id, 'ranjit', v.loose, case when v.loose then p.compare_price else coalesce(p.compare_price, p.price) end
  from (values
  ('Nagwan Roasted & Salted Pistachios', '100 g', false),
  ('Nagwan Chia Seeds', '100 g', false),
  ('Nagwan Black Kismis', '100 g', false),
  ('Prayag Malai Paneer (tin)', '200 g', false),
  ('Prayag Malai Paneer (tin)', '450 g', false),
  ('Prayag Malai Paneer (tin)', '825 g', false),
  ('Britannia Vita Marie Gold', '248 g', false),
  ('Nagwan Premium Quality Almonds', '250 g', false),
  ('Winkies Smilz Choco Haze', '1 pack', false),
  ('Lay''s West Indies'' Hot ''n'' Sweet Chilli', '₹20 pack', false),
  ('Vevey Pocket Cake, Fruit Fusion', '₹10 pack', false),
  ('Uncle Chipps Spicy Treat', '₹20 pack', false),
  ('Cadbury Bournville Cranberry 50% Dark', '78 g', false),
  ('Vevey Pocket Cake, Chocolate', '₹10 pack', false),
  ('PRAN Potato Cracker', '₹10 pack', false),
  ('Nestlé Classic Fruit ''N'' Nut', '65 g', false),
  ('Amul Taaza Toned Milk', '500 ml', false),
  ('Nestlé EveryDay Dairy Creamer', '400 g', false),
  ('Amul Taaza Toned Milk', '200 ml', false),
  ('Amul Taaza Toned Milk', '1 L', false),
  ('Binani Sunita Strong Tea', '500 g', false),
  ('Aashirvaad Shudh Chakki Atta', '5 kg', false),
  ('Patanjali Oats', '500 g', false),
  ('Radha Bhog Maida', '1 kg', false),
  ('Aashirvaad Atta', '1 kg', false),
  ('Radha Bhog Super Fine Atta', '2 kg', false),
  ('Amul Peanut Spread Crunchy', '300 g', false),
  ('Amul Dark Chocolate', '40 g', false),
  ('Coca-Cola (Chilled)', '750 ml', false),
  ('Amul Gold Milk', '500 ml', false),
  ('Kellogg''s Multigrain Chocos', '22 g', false),
  ('Kurkure Masala Munch', '₹20 pack', false),
  ('Lay''s Chile Limón', '₹20 pack', false),
  ('Apple (Seb)', '250 g', true),
  ('Lay''s American Style Cream & Onion', '₹20 pack', false),
  ('Annapurna Orange Fruit Squash', '700 ml', false),
  ('Bikaneri Shriram Gulab Jamun', '1 tin', false),
  ('Cadbury Gems', '₹5 pack', false),
  ('Coconut (Nariyal), semi-husked', '1 pc', true),
  ('ERZL Plus Orange Electrolyte Drink', '200 ml', false),
  ('Kellogg''s Multigrain Chocos', '₹75 pack', false),
  ('Maaza Mango Drink (Tetra Pack)', '135 ml', false),
  ('Malkist Cheese Crackers', '144 g', false),
  ('Parle-G Gluco', '90 g', false),
  ('Monster Energy (Original)', '350 ml', false),
  ('Bisk Farm Butter Biscotti', '163 g', false),
  ('Red Grapes (Angoor)', '250 g', true),
  ('Dhara Kachi Ghani Mustard Oil', '1 L', false),
  ('Bisk Farm Tiffun Dry Cake', '100 g', false),
  ('Britannia NutriChoice Sugar Free Cracker', '295 g', false),
  ('Amul Belgian Chocolate', '35 g', false),
  ('Annapurna Ghee', '500 ml', false),
  ('Annapurna Ghee', '250 ml', false),
  ('Arhar (Toor) Dal', '1 kg', true),
  ('B Natural Litchi Juice', '1 L', false),
  ('Bikaji Kolkata Jhaal Chana Chur', '200 g', false),
  ('Bikaji Moong Dal', '200 g', false),
  ('Bikaji Paneer Bhujia', '175 g', false),
  ('Bikaji Tana-Bana Khatta Meetha', '200 g', false),
  ('Bikaji Tana-Tan Aloo Bhujia', '200 g', false),
  ('Britannia 50-50 Classic Sweet & Salty', '200 g', false),
  ('Britannia 50-50 Maska Chaska', '110 g', false),
  ('Britannia Good Day Butter Cookies (packaging may differ)', '248 g', false),
  ('Britannia NutriChoice Digestive High Fibre', '236 g', false),
  ('Cadbury 5 Star 3D (packaging may differ)', '24.7 g', false),
  ('Cadbury Dairy Milk Crackle (packaging may differ)', '75 g', false),
  ('Cadbury Dairy Milk Crispello', '35 g', false),
  ('Cadbury Dairy Milk Fruit & Nut (packaging may differ)', '75 g', false),
  ('Cadbury Dairy Milk Roast Almond (packaging may differ)', '36 g', false),
  ('Cadbury Dairy Milk Roast Almond (packaging may differ)', '75 g', false),
  ('Cadbury Fuse', '23 g', false),
  ('Cashew Nuts (Kaju), white', '250 g', false),
  ('Chana Dal', '1 kg', true),
  ('Cadbury Dairy Milk Silk Mousse', '48.5 g', false),
  ('Coca-Cola (Normal)', '750 ml', false),
  ('Colgate Sensitive Ultra Soft Toothbrush', '1 pc', false),
  ('Colgate Strong Teeth Toothpaste', '200 g', false),
  ('Colgate ZigZag Deep Clean Toothbrush', '1 pc', false),
  ('Colgate ZigZag Medium Toothbrush', '1 pc', false),
  ('Deluxe Selected Cashew', '100 g', false),
  ('Desi Kala Chana', '1 kg', true),
  ('Fortune Kachi Ghani Mustard Oil', '1 L', false),
  ('Fortune Refined Soyabean Oil', '1 L', false),
  ('Green Grapes (Angoor)', '250 g', true),
  ('Diet Coke (Can)', '300 ml', false),
  ('Green Moong Dal Chilka', '1 kg', true),
  ('Guava (Amrood)', '250 g', true),
  ('Hari Darshan Mahayogi Flora Dhoop Batti', '40 g', false),
  ('Kabuli Chana', '500 g', true),
  ('Kellogg''s Muesli Fruit, Nut & Seeds', '500 g', false),
  ('Kellogg''s Oats', '400 g', false),
  ('Lay''s Spanish Tomato Tango', '₹20 pack', false),
  ('Maaza Mango Drink', '600 ml', false),
  ('Maggi 2-Minute Masala Noodles', '₹10 pack', false),
  ('Malkist Double Chocolatey Crackers (packaging may differ)', '144 g', false),
  ('Masoor Dal', '1 kg', true),
  ('Moong Dal', '1 kg', true),
  ('Monster Energy Ultra (Zero Sugar)', '350 ml', false),
  ('Nature''s Choice Emirati Black Dates', '500 g', false),
  ('Nescafé Classic Instant Coffee', '24 g', false),
  ('Nestlé KitKat Delights Dark', '50 g', false),
  ('Nutraj Pumpkin Seeds', '200 g', false),
  ('Orange (Santra)', '250 g', true),
  ('Parle Platina Hide & Seek Choco Chip Cookies', '115.5 g', false),
  ('Nestlé Milkmaid Sweetened Condensed Milk', '380 g', false),
  ('Poha (Chira)', '1 kg', true),
  ('Pomegranate (Anar)', '250 g', true),
  ('Pran Potata Spicy Biscuit', '30 g', false),
  ('Pringles Cheese Burst', '102 g', false),
  ('Pringles Grab ''N'' Go Desi Masala Tadka', '40 g', false),
  ('Pringles Grab ''N'' Go Original', '40 g', false),
  ('Pringles Grab ''N'' Go Scorchin'' Red Hot Chilli', '40 g', false),
  ('Pringles Original', '102 g', false),
  ('Pringles Scorchin'' Red Hot Chilli', '102 g', false),
  ('Pringles Tangy Tomato Twist', '102 g', false),
  ('Quaker Oats', '400 g', false),
  ('Red Bull Energy Drink', '250 ml', false),
  ('Roasted Chana', '250 g', true),
  ('Ruchi Black Salt', '50 g', false),
  ('Toller Mehak Walnut Kernels', '250 g', false),
  ('Toller Premium Afghani Anjeer Silver', '250 g', false),
  ('Tropicana Mango Delight', '1 L', false),
  ('Uncle Chipps Plain Salted', '₹20 pack', false),
  ('White Bread (packaging may differ)', '1 pack', false),
  ('eRZL Apple Electrolyte Drink', '200 ml', false),
  ('Urad Dal', '1 kg', true),
  ('Campa Energy Gold Boost (Can)', '135 ml', false),
  ('Campa Orange', '500 ml', false),
  ('Campa Cola', '500 ml', false),
  ('Morton Macaroni Pasta', '500 g', false),
  ('Nescafé Iced Cappuccino (Can)', '170 ml', false),
  ('Predator Energy Gold Strike (Can)', '300 ml', false),
  ('Refined White Sugar', '1 kg', true),
  ('Sprite', '250 ml', false),
  ('Sprite', '750 ml', false),
  ('Stayfree Secure XL', '6 pads', false),
  ('Thums Up', '250 ml', false),
  ('Purabi Dahi, Sweetened Curd', '400 g', false),
  ('Purabi Dahi, Sweetened Curd', '200 g', false),
  ('Pineapple (Ananas)', '1 pc', true),
  ('Kinder Joy for Girls (Pink)', '20 g', false),
  ('Broiler Chicken (Murgi), Curry Cut', '1 kg', true),
  ('Kinder Joy for Boys (Blue)', '20 g', false),
  ('White Eggs (Anda)', '30 pcs (1 tray)', true)
  ) as v(name, size, loose)
  join public.products p on p.name = v.name and p.size = v.size and p.status = 'active'
 where not exists (select 1 from public.supplier_products s where s.product_id = p.id)
on conflict (product_id) do nothing;

notify pgrst, 'reload schema';
