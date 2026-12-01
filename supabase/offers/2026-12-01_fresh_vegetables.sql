-- 15 fresh vegetables from the 1 Dec survey (Hussain), all sold by weight, 500 g each, in Fruits & Vegetables.
-- Price = the survey MRP; the shop price is saved as the buy price (product_costs). Photos are the owner's clean pictures.
-- Safe to run again (each name + size is added only once). Push first so the photos (public/products/) are
-- live, then run this, then tick "Added to products" on the 15 survey cards.

insert into public.products (name, size, category_id, keywords, price, compare_price, photo_url, available, status)
select v.name, '500 g', 'vegetables', v.keywords, v.price, null, v.photo, true, 'active'
from (values
  ('Tomato (Tamatar)', 'tomato tamatar tamato bilahi bilaahi fresh vegetable sabzi sabji', 30, '/products/tomato-tamatar-500g.jpg'),
  ('Carrot (Gajar)', 'carrot gajar gajor fresh vegetable sabzi sabji', 60, '/products/carrot-gajar-500g.jpg'),
  ('Beetroot (Chukandar)', 'beetroot beet chukandar fresh vegetable sabzi sabji', 90, '/products/beetroot-chukandar-500g.jpg'),
  ('Green Peas (Matar)', 'green peas matar mattar motor motormah fresh vegetable sabzi sabji', 80, '/products/green-peas-matar-500g.jpg'),
  ('Cauliflower (Phool Gobhi)', 'cauliflower phool gobhi gobi phulkobi fulkobi fresh vegetable sabzi sabji', 20, '/products/cauliflower-phool-gobhi-500g.jpg'),
  ('Cabbage (Patta Gobhi)', 'cabbage patta gobhi gobi bandhakobi bondhakobi fresh vegetable sabzi sabji', 20, '/products/cabbage-patta-gobhi-500g.jpg'),
  ('Broccoli', 'broccoli brokoli hari gobhi green cauliflower fresh vegetable sabzi sabji', 30, '/products/broccoli-500g.jpg'),
  ('Kohlrabi (Ganth Gobhi)', 'kohlrabi ganth gobhi gobi olkobi ol kobi knol khol fresh vegetable sabzi sabji', 20, '/products/kohlrabi-ganth-gobhi-500g.jpg'),
  ('Lady Finger (Bhindi)', 'lady finger ladyfinger okra bhindi bhendi vendi fresh vegetable sabzi sabji', 30, '/products/lady-finger-bhindi-500g.jpg'),
  ('French Beans', 'french beans bean beans farasbi fresh vegetable sabzi sabji', 40, '/products/french-beans-500g.jpg'),
  ('Pointed Gourd (Parwal)', 'pointed gourd parwal parval potol patol fresh vegetable sabzi sabji', 30, '/products/pointed-gourd-parwal-500g.jpg'),
  ('Bitter Gourd (Karela)', 'bitter gourd karela kerela tita kerela fresh vegetable sabzi sabji', 40, '/products/bitter-gourd-karela-500g.jpg'),
  ('Cucumber (Kheera)', 'cucumber kheera khira tiyoh tiyah salad fresh vegetable sabzi sabji', 30, '/products/cucumber-kheera-500g.jpg'),
  ('Red Radish (Mooli)', 'radish red radish mooli muli mula salad fresh vegetable sabzi sabji', 10, '/products/red-radish-mooli-500g.jpg'),
  ('Pumpkin (Kaddu)', 'pumpkin kaddu kadu kumra rongalao ronga lao fresh vegetable sabzi sabji', 15, '/products/pumpkin-kaddu-500g.jpg')
) as v(name, keywords, price, photo)
where not exists (select 1 from public.products p where lower(p.name) = lower(v.name) and p.size = '500 g');

-- Buy prices (the survey shop price), for profit in Admin. Skipped where product_costs does not exist.
do $$
begin
  if to_regclass('public.product_costs') is not null then
    insert into public.product_costs (product_id, cost)
    select p.id, v.cost from public.products p
    join (values
      ('/products/tomato-tamatar-500g.jpg', 25.00),
      ('/products/carrot-gajar-500g.jpg', 50.00),
      ('/products/beetroot-chukandar-500g.jpg', 80.00),
      ('/products/green-peas-matar-500g.jpg', 70.00),
      ('/products/cauliflower-phool-gobhi-500g.jpg', 15.00),
      ('/products/cabbage-patta-gobhi-500g.jpg', 15.00),
      ('/products/broccoli-500g.jpg', 25.00),
      ('/products/kohlrabi-ganth-gobhi-500g.jpg', 15.00),
      ('/products/lady-finger-bhindi-500g.jpg', 25.00),
      ('/products/french-beans-500g.jpg', 30.00),
      ('/products/pointed-gourd-parwal-500g.jpg', 25.00),
      ('/products/bitter-gourd-karela-500g.jpg', 30.00),
      ('/products/cucumber-kheera-500g.jpg', 20.00),
      ('/products/red-radish-mooli-500g.jpg', 7.00),
      ('/products/pumpkin-kaddu-500g.jpg', 6.00)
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
      ('/products/tomato-tamatar-500g.jpg', 'Fresh red tomatoes, 500 g. For curry, chutney, salad and dal.'),
      ('/products/carrot-gajar-500g.jpg', 'Fresh carrots, 500 g. For salad, sabzi, halwa or juice.'),
      ('/products/beetroot-chukandar-500g.jpg', 'Fresh beetroot, 500 g. For salad, juice or a quick sabzi.'),
      ('/products/green-peas-matar-500g.jpg', 'Fresh green peas in the pod, 500 g. Peel and use in matar paneer, pulao or aloo matar.'),
      ('/products/cauliflower-phool-gobhi-500g.jpg', 'Fresh white cauliflower, 500 g. For aloo gobhi, pakora or curry.'),
      ('/products/cabbage-patta-gobhi-500g.jpg', 'Fresh green cabbage, 500 g. For sabzi, chowmein, momos or salad.'),
      ('/products/broccoli-500g.jpg', 'Fresh green broccoli, 500 g. Stir-fry, steam or add to pasta and soup.'),
      ('/products/kohlrabi-ganth-gobhi-500g.jpg', 'Fresh kohlrabi (ol kobi), 500 g. Crunchy and mild, for sabzi or curry.'),
      ('/products/lady-finger-bhindi-500g.jpg', 'Fresh tender lady finger (bhindi), 500 g. For bhindi fry or masala.'),
      ('/products/french-beans-500g.jpg', 'Fresh green French beans, 500 g. For sabzi, fried rice or chowmein.'),
      ('/products/pointed-gourd-parwal-500g.jpg', 'Fresh pointed gourd (parwal / potol), 500 g. For fry, curry or bhaji.'),
      ('/products/bitter-gourd-karela-500g.jpg', 'Fresh bitter gourd (karela / tita kerela), 500 g. For fry, bhaji or stuffed karela.'),
      ('/products/cucumber-kheera-500g.jpg', 'Fresh green cucumber, 500 g. Cool and crunchy, for salad and raita.'),
      ('/products/red-radish-mooli-500g.jpg', 'Fresh red radish (mooli), 500 g. For salad, paratha or sabzi.'),
      ('/products/pumpkin-kaddu-500g.jpg', 'Fresh pumpkin (kaddu / rongalao), 500 g. For sabzi, curry or khatta-meetha.')
    ) as v(photo, d)
    where p.photo_url = v.photo and p.description = '';
  end if;
end $$;

-- Check
select p.name, p.size, p.price, pc.cost
from public.products p left join public.product_costs pc on pc.product_id = p.id
where p.photo_url like '/products/%-500g.jpg' and p.category_id = 'vegetables'
order by p.name;
