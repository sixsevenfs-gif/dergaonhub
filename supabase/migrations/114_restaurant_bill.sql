-- 114: what the rider really pays the restaurant, and no packing on Sukida Cafe's momos.
-- Until now the rider, Telegram and the desk said "Pay the restaurant: menu price" (menu_total), but the
-- restaurant's bill also has its packing and its own GST (CGST + SGST). Example JF-1020 at Sukida Cafe:
-- menu ₹220 + packing ₹10 (burger) = ₹230, + 5% GST ₹11.50 = ₹241.50, bill ₹241.
-- From this update:
--   · food_orders.restaurant_bill = (menu price + packing) + the restaurant's GST (Admin → Food → restaurant →
--     GST %; empty = the restaurant charges none), rounded to the rupee like a bill (.50 goes down). Worked out
--     when the order is placed. Customers can't see it (like menu_total, update 074).
--   · The rider's "pay at pickup" amount, Telegram, the desk and the payouts use it. When a rider marks
--     "Picked up", restaurant_paid is saved as this bill (it was the menu price).
--   · Orders before this update keep their menu price as the bill (payouts already done stay right), except
--     JF-1020, which was paid ₹241.
--   · Sukida Cafe's momos have no packing charge (customers stop paying ₹10 packing on them too).
-- Run once in Supabase → SQL Editor, after 113. Then deploy telegram-notify. Safe to run again.

alter table public.food_orders add column if not exists restaurant_bill numeric(10,2);

-- The restaurant's bill for an order: (menu + packing) plus its own GST, rounded like a bill.
create or replace function public.food_restaurant_bill(p_menu numeric, p_packing numeric, p_restaurant uuid)
returns numeric
language sql stable security definer set search_path = public as $$
  select ceil((coalesce(p_menu, 0) + coalesce(p_packing, 0))
              * (1 + coalesce((select gst_percent from food_restaurants where id = p_restaurant), 0) / 100) - 0.5)
$$;
revoke all on function public.food_restaurant_bill(numeric, numeric, uuid) from public, anon, authenticated;

create or replace function public.food_orders_restaurant_bill()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.menu_total is distinct from old.menu_total or new.packing_fee is distinct from old.packing_fee then
    new.restaurant_bill := food_restaurant_bill(new.menu_total, new.packing_fee, new.restaurant_id);
  end if;
  -- The rider functions save the menu price as paid at pickup: save the real bill instead.
  if new.restaurant_paid is not null and new.restaurant_paid > 0 and new.restaurant_paid = new.menu_total
     and (tg_op = 'INSERT' or new.restaurant_paid is distinct from old.restaurant_paid)
     and coalesce(new.restaurant_bill, 0) > new.menu_total then
    new.restaurant_paid := new.restaurant_bill;
  end if;
  return new;
end
$$;
drop trigger if exists food_orders_restaurant_bill on public.food_orders;
create trigger food_orders_restaurant_bill before insert or update on public.food_orders
  for each row execute function public.food_orders_restaurant_bill();

-- Earlier orders: the bill stays the menu price, so payouts already done stay right.
update public.food_orders set restaurant_bill = menu_total where restaurant_bill is null;
-- JF-1020 (6 Dec, Sukida Cafe): the bill was ₹241 and the rider paid ₹241.
update public.food_orders set restaurant_bill = 241, restaurant_paid = 241
where order_number = 'JF-1020' and restaurant_name ilike '%suk%' and menu_total = 220;

-- Sukida Cafe: no packing on momos.
update public.food_menu_items m set packing_fee = 0
from public.food_restaurants r
where r.id = m.restaurant_id and r.name ilike '%sukida%'
  and (m.name ilike '%momo%' or m.section ilike '%momo%') and m.packing_fee is distinct from 0;

-- Riders: the bill to pay (update 108's list plus restaurant_bill).
create or replace function public.partner_food_orders()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_desk boolean := is_admin() or is_desk();
begin
  if not (is_staff() or v_desk) then raise exception 'Delivery partners only.'; end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id, 'no', o.order_number, 'status', o.status, 'stage', o.rider_stage, 'created_at', o.created_at,
      'assigned_at', o.assigned_at, 'confirmed_at', o.confirmed_at, 'leave_at', o.leave_at,
      'to_restaurant_at', o.to_restaurant_at, 'at_restaurant_at', o.at_restaurant_at,
      'picked_at', o.picked_at, 'arriving_at', o.arriving_at, 'delivered_at', o.delivered_at,
      'restaurant', o.restaurant_name, 'pickup_address', coalesce(nullif(btrim(fr.address), ''), o.restaurant_address),
      'pickup_area', coalesce(fr.area, ''), 'pickup_phone', coalesce(nullif(fr.phone, ''), fr.whatsapp, ''),
      'pickup_map', coalesce(fr.maps_link, ''), 'pickup_lat', fr.lat, 'pickup_lng', fr.lng,
      'prep_minutes', fr.prep_minutes, 'pay_when', coalesce(fr.pay_when, ''), 'restaurant_upi', coalesce(fr.upi_id, ''),
      'name', o.customer_name, 'phone', o.customer_phone, 'address', o.address, 'area', o.area, 'lat', o.lat, 'lng', o.lng,
      'distance_km', o.distance_km, 'note', o.note, 'payment', o.payment_method, 'total', o.total,
      'menu_total', o.menu_total, 'packing_fee', o.packing_fee, 'restaurant_paid', o.restaurant_paid,
      'restaurant_bill', coalesce(o.restaurant_bill, o.menu_total), 'restaurant_gst', coalesce(fr.gst_percent, 0),
      'mine', coalesce(o.rider_id = auth.uid(), false), 'rider_id', o.rider_id, 'rider_name', o.rider_name,
      'store_items_total', o.store_items_total,
      'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'variant', i.variant, 'qty', i.qty, 'diet', i.diet,
                  'from_store', i.from_store) order by i.from_store, i.name), '[]')
                from food_order_items i where i.order_id = o.id)
    ) order by o.created_at), '[]')
    from food_orders o
    left join food_restaurants fr on fr.id = o.restaurant_id
    where o.created_at > now() - interval '20 hours'
      and (o.status in ('placed', 'confirmed', 'picked')
           or (o.status = 'delivered' and o.rider_id = auth.uid()))
  );
end
$$;

-- Owner: what each restaurant is owed, by its bills (update 073 used the menu price).
create or replace function public.admin_food_payouts()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'name', btrim(r.name), 'pay_when', r.pay_when, 'upi_id', r.upi_id, 'phone', coalesce(nullif(r.phone, ''), r.whatsapp),
      'delivered_orders', coalesce(e.n, 0), 'earned', coalesce(e.amount, 0), 'paid', coalesce(p.amount, 0),
      'paid_at_pickup', coalesce(e.at_pickup, 0),
      'owed', coalesce(e.amount, 0) - coalesce(e.at_pickup, 0) - coalesce(p.amount, 0), 'last_paid', p.last_at
    ) order by coalesce(e.amount, 0) - coalesce(e.at_pickup, 0) - coalesce(p.amount, 0) desc, r.name), '[]')
    from food_restaurants r
    left join (select restaurant_id, count(*) as n, sum(coalesce(restaurant_bill, menu_total)) as amount, sum(restaurant_paid) as at_pickup
               from food_orders where status = 'delivered' group by restaurant_id) e on e.restaurant_id = r.id
    left join (select restaurant_id, sum(amount) as amount, max(created_at) as last_at
               from food_payouts group by restaurant_id) p on p.restaurant_id = r.id
    where r.status <> 'dropped' or coalesce(e.amount, 0) > 0
  );
end
$$;

-- The support assistant never sees what Jholzo pays the restaurant (update 099 plus the bill and payment).
create or replace function public.support_ai_context(p_message_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  m support_messages;
  t support_tickets;
  s store_settings;
  v_order jsonb := null;
begin
  select * into m from support_messages where id = p_message_id;
  if m.id is null or m.sender <> 'customer' then return null; end if;
  select * into t from support_tickets where id = m.ticket_id;
  select * into s from store_settings where id = 1;
  if t.order_id is not null then
    select (to_jsonb(o) - 'lat' - 'lng' - 'placed_by' - 'customer_id' - 'cash_collected' - 'wa_placed_sent' - 'tg_cancel_sent'
              - 'delivery_photo')
           || jsonb_build_object('kind', 'grocery', 'items', (select coalesce(jsonb_agg(jsonb_build_object(
                'name', i.name_snapshot, 'qty', i.quantity, 'price', i.price_snapshot, 'line_total', i.line_total) order by i.name_snapshot), '[]')
                from order_items i where i.order_id = o.id))
      into v_order from orders o where o.id = t.order_id;
  elsif t.food_order_id is not null then
    select (to_jsonb(f) - 'lat' - 'lng' - 'placed_by' - 'menu_total' - 'restaurant_bill' - 'restaurant_paid' - 'restaurant_paid_at' - 'deal_type' - 'deal_value' - 'rider_id' - 'confirmed_by'
              - 'delivered_by' - 'cancelled_by')
           || jsonb_build_object('kind', 'food', 'items', (select coalesce(jsonb_agg(jsonb_build_object(
                'name', i.name, 'variant', i.variant, 'qty', i.qty, 'price', i.price, 'line_total', i.line_total) order by i.name), '[]')
                from food_order_items i where i.order_id = f.id))
      into v_order from food_orders f where f.id = t.food_order_id;
  end if;
  return jsonb_build_object(
    'now_india', to_char(now() at time zone 'Asia/Kolkata', 'Dy DD Mon YYYY, HH12:MI AM'),
    'store', jsonb_build_object('open_time', to_char(s.open_time, 'HH12:MI AM'), 'close_time', to_char(s.close_time, 'HH12:MI AM'),
      'open_now', (now() at time zone 'Asia/Kolkata')::time >= s.open_time and (now() at time zone 'Asia/Kolkata')::time < s.close_time
                  and not coalesce(s.paused, false),
      'partner_leaves_within_minutes', s.express_minutes),
    'ticket', jsonb_build_object('id', t.id, 'number', t.ticket_number, 'kind', t.kind, 'topic', t.topic, 'status', t.status,
      'customer_name', t.customer_name, 'order_number', t.order_number, 'restaurant', t.restaurant_name, 'ai_off', t.ai_off,
      'ai_replies', t.ai_replies, 'summary_so_far', t.ai_summary),
    'conversation', (select coalesce(jsonb_agg(jsonb_build_object('from', case when x.sender = 'customer' then 'customer'
                        when x.staff_id is null and x.sender = 'support' then 'assistant' else x.sender end,
                        'text', x.body, 'photos', cardinality(x.photos), 'at', x.created_at) order by x.created_at), '[]')
                     from support_messages x where x.ticket_id = t.id and not x.internal),
    'latest_message_id', (select x.id from support_messages x where x.ticket_id = t.id and not x.internal order by x.created_at desc limit 1),
    'order', v_order);
end
$$;
revoke execute on function public.support_ai_context(uuid) from public, anon, authenticated;
grant execute on function public.support_ai_context(uuid) to service_role;

notify pgrst, 'reload schema';

-- Check: JF-1020, and Sukida Cafe's momos (packing 0).
select order_number, menu_total, packing_fee, restaurant_bill, restaurant_paid from public.food_orders where order_number = 'JF-1020';
select m.name, m.packing_fee from public.food_menu_items m join public.food_restaurants r on r.id = m.restaurant_id
where r.name ilike '%sukida%' and (m.name ilike '%momo%' or m.section ilike '%momo%') order by m.name;
