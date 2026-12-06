-- 108: one login per team member, everyone sees every order, and "Take over".
-- Before: one shared login on every phone, so nobody knew who delivered what. With a login each (Admin → Settings →
-- Team), a rider only saw their own orders and new ones, and couldn't help with someone else's order.
-- Now every team member sees every open order with whose it is ("Babu has it"). Only the one who has it gets the
-- buttons. "Take over from Babu" moves the order to whoever taps it (the rider page asks to confirm); it is written
-- in Admin → Support → Rider issues and can't be changed. "Delivered" shows who did it, and the cash counts for them.
-- Run once in Supabase → SQL Editor, after 107. Safe to run again.

create or replace function public.partner_orders(p_date date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_admin boolean := is_admin();
begin
  if not is_staff() then raise exception 'Delivery partners only.'; end if;
  return (
    select coalesce(jsonb_agg(
      (to_jsonb(o) - array['placed_by', 'customer_id']) || jsonb_build_object(
        'items', (select coalesce(jsonb_agg(to_jsonb(i) || shop_price_of(i) order by i.name_snapshot), '[]') from order_items i where i.order_id = o.id),
        'removed', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name_snapshot', r.name_snapshot, 'quantity', r.quantity,
                                                                 'line_total', r.line_total, 'removed_at', r.removed_at,
                                                                 'removed_by_name', coalesce((select t.name from riders t where t.user_id = r.removed_by), ''))
                                      order by r.removed_at), '[]')
                    from order_removed_items r where r.order_id = o.id),
        'messages', (select coalesce(jsonb_agg(jsonb_build_object('kind', m.kind, 'channel', m.channel, 'ok', m.ok, 'at', m.created_at) order by m.created_at), '[]')
                     from order_messages m where m.order_id = o.id),
        'rider_name', (select r.name from riders r where r.user_id = o.rider_id),
        'shop_bill', (select to_jsonb(b) from order_shop_bills b where b.order_id = o.id),
        'returns', (select coalesce(jsonb_agg(jsonb_build_object('amount', x.amount, 'method', x.method, 'at', x.created_at, 'confirmed_at', x.confirmed_at) order by x.created_at), '[]')
                    from rider_returns x where x.order_id = o.id and (v_admin or x.rider_id = auth.uid())),
        'money_rider', money_rider_of(o)
      ) order by o.area, o.created_at), '[]')
    from orders o
    where o.delivery_date = p_date and o.status <> 'cancelled'
      -- 108: every team member sees every confirmed order of the day (whose it is shows on the card), so anyone
      -- can see a parcel or take an order over; delivered ones only their own (and the owner sees all).
      and (v_admin or o.rider_id = auth.uid() or o.delivered_by = auth.uid() or o.status = 'confirmed')
  );
end
$$;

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

-- Take an order over from another team member (or take a new one nobody has).
create or replace function public.partner_take_over(p_kind text, p_order_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  o orders;
  f food_orders;
  v_from uuid;
  v_from_name text;
begin
  if not (is_staff() or is_desk()) then raise exception 'Team members only.'; end if;
  if p_kind = 'grocery' then
    select * into o from orders where id = p_order_id for update;
    if o.id is null then raise exception 'Order not found.'; end if;
    if o.status <> 'confirmed' then raise exception 'This order is already %.', case o.status when 'completed' then 'delivered' else o.status end; end if;
    v_from := o.rider_id;
    if v_from = auth.uid() then return jsonb_build_object('ok', true); end if;
    update orders set rider_id = auth.uid(), assigned_at = now() where id = o.id;
  elsif p_kind = 'food' then
    select * into f from food_orders where id = p_order_id for update;
    if f.id is null then raise exception 'Order not found.'; end if;
    if f.status not in ('placed', 'confirmed', 'picked') then raise exception 'This order is already %.', f.status; end if;
    v_from := f.rider_id;
    if v_from = auth.uid() then return jsonb_build_object('ok', true); end if;
    -- The trip goes on where it was (the restaurant may already have the order).
    perform food_set_rider(f.id, auth.uid());
  else
    raise exception 'Unknown order.';
  end if;
  v_from_name := coalesce((select nullif(btrim(name), '') from riders where user_id = v_from), case when v_from is null then '' else 'another rider' end);
  perform delivery_log(p_kind, p_order_id, 'take_over', case when v_from is null then 'new order' else 'from ' || v_from_name end, null, null);
  return jsonb_build_object('ok', true, 'from', v_from_name);
end
$$;
revoke execute on function public.partner_take_over(text, uuid) from public, anon;
grant execute on function public.partner_take_over(text, uuid) to authenticated;

notify pgrst, 'reload schema';
