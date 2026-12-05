-- 2026-12-05: Suki da cafe — packing charge per item and 5% GST (needs update 102 first).
-- Packing for each item ordered (2 of the same = 2 × the charge):
--   Thali / combo ₹30 · Biryani ₹30 · Pav Bhaji ₹20 · Chole Bhature ₹20 · Aloo Paratha ₹20 · Soup ₹15 ·
--   Cold drink ₹15 · everything else ₹10.
-- Removed from the menu: Mojito, Spring Rolls, Chinese Thali, Tandoori Platter.
-- Run in Supabase → SQL Editor.

begin;

-- The restaurant: per-item packing (₹10 for anything without its own charge) and its own 5% GST.
update public.food_restaurants
   set packing_per_item = true, packing_fee = 10, gst_percent = 5
 where id = '19f25358-e800-476b-b7c8-b35cdd964648';

-- Off the menu.
delete from public.food_menu_items
 where restaurant_id = '19f25358-e800-476b-b7c8-b35cdd964648'
   and (name ilike 'mojito%' or name ilike 'spring roll%' or name ilike 'chinese thali%' or name ilike 'tandoori platter%');

-- Everything back to the ₹10 default first, then the special ones.
update public.food_menu_items set packing_fee = null where restaurant_id = '19f25358-e800-476b-b7c8-b35cdd964648';

update public.food_menu_items set packing_fee = 30
 where restaurant_id = '19f25358-e800-476b-b7c8-b35cdd964648'
   and (section ilike '%thali%' or name ilike '%thali%' or name ilike '%combo%' or name ilike '%biryani%');

update public.food_menu_items set packing_fee = 20
 where restaurant_id = '19f25358-e800-476b-b7c8-b35cdd964648'
   and (name ilike '%pav bhaji%' or name ilike 'chole bhature%' or name ilike 'aloo paratha%');

update public.food_menu_items set packing_fee = 15
 where restaurant_id = '19f25358-e800-476b-b7c8-b35cdd964648'
   and (section ilike 'soup%' or name ilike '%cold drink%');

commit;

-- Check: how many items at each charge (null = ₹10), and what was removed is gone.
select coalesce(packing_fee::text, '10 (default)') as packing, count(*) as items,
       string_agg(name, ', ' order by name) filter (where packing_fee is not null) as which
  from public.food_menu_items
 where restaurant_id = '19f25358-e800-476b-b7c8-b35cdd964648'
 group by packing_fee order by packing_fee nulls first;
