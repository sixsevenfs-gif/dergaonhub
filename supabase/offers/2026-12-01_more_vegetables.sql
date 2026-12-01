-- 10 more vegetables from the 1 Dec survey (Hussain), all 500 g, in Fruits & Vegetables.
-- Price = the survey MRP; the shop price is saved as the buy price (product_costs). Photos are the owner's clean pictures.
-- Onion and Potato already exist as 1 kg; these are their 500 g sizes. Small Potato (guti aloo) is its own item.
-- Safe to run again (each name + size is added only once). Push first so the photos (public/products/) are
-- live, then run this, then tick "Added to products" on the 10 survey cards.

insert into public.products (name, size, category_id, keywords, price, compare_price, photo_url, available, status)
select v.name, '500 g', 'vegetables', v.keywords, v.price, null, v.photo, true, 'active'
from (values
  ('Flat Beans (Sem)', 'flat beans sem sheem semi broad beans papdi urohi uri bean fresh vegetable sabzi sabji', 30, '/products/flat-beans-sem-500g.jpg'),
  ('Long Beans (Barbati)', 'long beans yard long beans barbati bora lobia dag bodi bodi lesera fresh vegetable sabzi sabji', 30, '/products/long-beans-barbati-500g.jpg'),
  ('Potato (Aloo)', 'potato aloo alu allu dangor aloo big potato fresh vegetable sabzi sabji', 10, '/products/potato-aloo-500g.jpg'),
  ('Garlic (Lehsun)', 'garlic lehsun lahsun lasun nohoru naharu fresh vegetable masala sabzi sabji', 100, '/products/garlic-lehsun-500g.jpg'),
  ('Ginger (Adrak)', 'ginger adrak adarak ada fresh vegetable masala sabzi sabji', 60, '/products/ginger-adrak-500g.jpg'),
  ('Green Chilli (Hari Mirch)', 'green chilli chili hari mirch mirchi jolokia kesa jolokia fresh vegetable sabzi sabji', 70, '/products/green-chilli-hari-mirch-500g.jpg'),
  ('Onion (Pyaz)', 'onion pyaz pyaaz piyaj piaz red onion fresh vegetable sabzi sabji', 30, '/products/onion-pyaz-500g.jpg'),
  ('Small Potato (Guti Aloo)', 'small potato baby potato guti aloo guti alu allu chhota aloo fresh vegetable sabzi sabji', 40, '/products/small-potato-guti-aloo-500g.jpg'),
  ('Capsicum (Shimla Mirch)', 'capsicum capcicum bell pepper green capsicum shimla mirch simla mirch fresh vegetable sabzi sabji', 80, '/products/capsicum-shimla-mirch-500g.jpg'),
  ('Brinjal (Baingan)', 'brinjal baingan begun bengena eggplant fresh vegetable sabzi sabji', 20, '/products/brinjal-baingan-500g.jpg')
) as v(name, keywords, price, photo)
where not exists (select 1 from public.products p where lower(p.name) = lower(v.name) and p.size = '500 g');

-- Buy prices (the survey shop price), for profit in Admin. Skipped where product_costs does not exist.
do $$
begin
  if to_regclass('public.product_costs') is not null then
    insert into public.product_costs (product_id, cost)
    select p.id, v.cost from public.products p
    join (values
      ('/products/flat-beans-sem-500g.jpg', 25.00),
      ('/products/long-beans-barbati-500g.jpg', 25.00),
      ('/products/potato-aloo-500g.jpg', 8.00),
      ('/products/garlic-lehsun-500g.jpg', 90.00),
      ('/products/ginger-adrak-500g.jpg', 50.00),
      ('/products/green-chilli-hari-mirch-500g.jpg', 60.00),
      ('/products/onion-pyaz-500g.jpg', 28.00),
      ('/products/small-potato-guti-aloo-500g.jpg', 35.00),
      ('/products/capsicum-shimla-mirch-500g.jpg', 70.00),
      ('/products/brinjal-baingan-500g.jpg', 15.00)
    ) as v(photo, cost) on v.photo = p.photo_url
    on conflict (product_id) do update set cost = excluded.cost, updated_at = now();
  end if;
end $$;

-- Product page text (update 055). Skipped before 055; only fills an empty description.
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'products' and column_name = 'description') then
    update public.products p set description = v.d
    from (values
      ('/products/flat-beans-sem-500g.jpg', 'Fresh flat beans (sem / urohi), 500 g. For sabzi, bhaji or mixed veg.'),
      ('/products/long-beans-barbati-500g.jpg', 'Fresh long beans (barbati), 500 g. Cut and fry, or add to sabzi and curry.'),
      ('/products/potato-aloo-500g.jpg', 'Fresh potatoes (aloo), 500 g. For sabzi, fry, paratha or aloo dum.'),
      ('/products/garlic-lehsun-500g.jpg', 'Fresh garlic (lehsun / nohoru), 500 g. For tadka, chutney and curry.'),
      ('/products/ginger-adrak-500g.jpg', 'Fresh ginger (adrak / ada), 500 g. For tea, curry and ginger-garlic paste.'),
      ('/products/green-chilli-hari-mirch-500g.jpg', 'Fresh green chillies (hari mirch), 500 g. For tadka, chutney and salad.'),
      ('/products/onion-pyaz-500g.jpg', 'Fresh red onions (pyaz), 500 g. For curry, salad and tadka.'),
      ('/products/small-potato-guti-aloo-500g.jpg', 'Small local potatoes (guti aloo), 500 g. Great for aloo dum, fry and pitika.'),
      ('/products/capsicum-shimla-mirch-500g.jpg', 'Fresh green capsicum (shimla mirch), 500 g. For chilli chicken, chowmein, pizza or sabzi.'),
      ('/products/brinjal-baingan-500g.jpg', 'Fresh brinjal (baingan / bengena), 500 g. For bharta, fry or curry.')
    ) as v(photo, d)
    where p.photo_url = v.photo and p.description = '';
  end if;
end $$;

-- Check
select p.name, p.size, p.price, pc.cost
from public.products p left join public.product_costs pc on pc.product_id = p.id
where p.photo_url in ('/products/flat-beans-sem-500g.jpg', '/products/long-beans-barbati-500g.jpg', '/products/potato-aloo-500g.jpg',
  '/products/garlic-lehsun-500g.jpg', '/products/ginger-adrak-500g.jpg', '/products/green-chilli-hari-mirch-500g.jpg',
  '/products/onion-pyaz-500g.jpg', '/products/small-potato-guti-aloo-500g.jpg', '/products/capsicum-shimla-mirch-500g.jpg',
  '/products/brinjal-baingan-500g.jpg')
order by p.name;
