-- 085: delivery times.
--  · Food: food_live() also sends each restaurant's "Food ready in" time (Food Desk → Details). The apps show every
--    customer kitchen time + the ride from the restaurant to them, so a slow kitchen shows a longer time honestly.
--  · Grocery: nothing changes here. 30-minute delivery is Express switched on with no charge (Admin → Settings →
--    Delivery); place_order already allows it from the opening time until closing time minus the minutes.
-- Run once in Supabase → SQL Editor, after 080. Safe to run again; nothing is deleted.

create or replace function public.food_live()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('restaurants', coalesce(jsonb_agg(x.j order by x.name), '[]'::jsonb),
    -- Update 071: cold drinks from Jholzo's store, at the end of every menu, at the shop's own price.
    'addons', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', btrim(p.name), 'size', btrim(coalesce(p.size, '')), 'price', round(p.price),
        'photo', case when coalesce(p.photo_url, '') like '/%' then 'https://jholzo.com' || p.photo_url else coalesce(p.photo_url, '') end)
        order by p.price, p.name), '[]'::jsonb)
      from public.products p
      where p.food_addon and p.available and p.status = 'active' and p.price > 0))
  from (
    select r.name, jsonb_build_object(
      'id', r.id,
      'name', r.name,
      'area', r.area,
      'address', r.address,
      'lat', r.lat,
      'lng', r.lng,
      'cuisines', to_jsonb(r.cuisines),
      'food_type', r.food_type,
      'opens_at', r.opens_at,
      'closes_at', r.closes_at,
      'closed_on', r.closed_on,
      'delivery_minutes', r.delivery_minutes,
      -- Update 085: how long the kitchen takes; the apps add the ride to each customer for the time they show.
      'prep_minutes', r.prep_minutes,
      'cost_for_two', r.cost_for_two,
      'min_order', r.min_order,
      'packing_fee', r.packing_fee,
      'offer', r.offer,
      'fssai_number', btrim(r.fssai_number),
      -- Update 075: several cover photos, shown one after another; cover_photo stays the first (older apps).
      'cover_photo', (public.food_cover_list(r.cover_photo, r.cover_photos))[1],
      'cover_photos', to_jsonb(public.food_cover_list(r.cover_photo, r.cover_photos)),
      'menu', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', m.id,
          'section', m.section,
          'name', m.name,
          'description', m.description,
          'diet', m.diet,
          'price', public.food_customer_price(m.price, r.deal_type, r.deal_value),
          'variants', coalesce((
            select jsonb_agg(jsonb_build_object(
              'label', v->>'label',
              'price', public.food_customer_price(
                case when (v->>'price') ~ '^[0-9]+(\.[0-9]+)?$' then (v->>'price')::numeric end,
                r.deal_type, r.deal_value)))
            from jsonb_array_elements(case when jsonb_typeof(m.variants) = 'array' then m.variants else '[]'::jsonb end) v
            where coalesce(v->>'label', '') <> ''
          ), '[]'::jsonb),
          'photo', case when btrim(m.photo) <> '' then m.photo else public.food_sample_photo(m.name, m.section) end,
          'photo_sample', btrim(m.photo) = '' and public.food_sample_photo(m.name, m.section) is not null,
          'available', m.available,
          'bestseller', m.bestseller
        ) order by m.sort, m.created_at)
        from public.food_menu_items m
        where m.restaurant_id = r.id and btrim(m.name) <> ''
      ), '[]'::jsonb)
    ) as j
    from public.food_restaurants r
    where r.status = 'live' and btrim(r.fssai_number) <> ''
  ) x
$$;

revoke all on function public.food_live() from public;
grant execute on function public.food_live() to anon, authenticated;

notify pgrst, 'reload schema';
