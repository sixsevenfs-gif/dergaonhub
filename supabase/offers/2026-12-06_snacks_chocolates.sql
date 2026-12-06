-- Snacks & chocolates batch (owner's prices): Nestlé Classic Fruit 'N' Nut 65 g ₹55, Cadbury Bournville Cranberry
-- 50% Dark 78 g ₹134, Lay's West Indies Hot 'n' Sweet Chilli ₹20, Uncle Chipps Spicy Treat ₹20, PRAN Potato Cracker
-- ₹10, Vevey Pocket Cake Fruit Fusion ₹10 and Chocolate ₹10, in Snacks & Biscuits.
-- Uncle Chipps Plain Salted is already live, so it is not added again. The two Vevey cakes have no photo yet
-- (add it in Admin → Products). No buy prices were given, so none are saved.
-- Safe to run again (each name + size is added only once). Push first so the photos (public/products/) are live.

insert into public.products (name, size, category_id, keywords, price, compare_price, photo_url, available, status)
select v.name, v.size, 'snacks', v.keywords, v.price, null, v.photo, true, 'active'
from (values
  ('Nestlé Classic Fruit ''N'' Nut', '65 g',
   'nestle classic fruit n nut chocolate bar raisin almond dairy milk choco', 55, '/products/nestle-classic-fruit-n-nut-65g.jpg'),
  ('Cadbury Bournville Cranberry 50% Dark', '78 g',
   'cadbury bournville cranberry dark chocolate 50 percent bar', 134, '/products/cadbury-bournville-cranberry-50-dark-78g.jpg'),
  ('Lay''s West Indies'' Hot ''n'' Sweet Chilli', '₹20 pack',
   'lays lay chips west indies hot sweet chilli potato chips wafers namkeen', 20, '/products/lays-west-indies-hot-n-sweet-chilli-20.jpg'),
  ('Uncle Chipps Spicy Treat', '₹20 pack',
   'uncle chipps chips spicy treat potato chips wafers namkeen', 20, '/products/uncle-chipps-spicy-treat-20.jpg'),
  ('PRAN Potato Cracker', '₹10 pack',
   'pran potato cracker chips crackers namkeen snack', 10, '/products/pran-potato-cracker-10.jpg'),
  ('Vevey Pocket Cake, Fruit Fusion', '₹10 pack',
   'vevey pocket cake fruit fusion sliced cake snack', 10, ''),
  ('Vevey Pocket Cake, Chocolate', '₹10 pack',
   'vevey pocket cake chocolate sliced cake snack', 10, '')
) as v(name, size, keywords, price, photo)
where not exists (select 1 from public.products p where lower(p.name) = lower(v.name) and p.size = v.size);

-- Check: the new items.
select name, size, price, photo_url <> '' as has_photo from public.products
where name in ('Nestlé Classic Fruit ''N'' Nut', 'Cadbury Bournville Cranberry 50% Dark', 'Lay''s West Indies'' Hot ''n'' Sweet Chilli',
               'Uncle Chipps Spicy Treat', 'PRAN Potato Cracker', 'Vevey Pocket Cake, Fruit Fusion', 'Vevey Pocket Cake, Chocolate')
order by name;
