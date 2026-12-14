-- Update 123: every step's time, a promised time, and "late" for riders, customers and the owner.
-- Grocery gets its own "on the way" and "arriving" times (before, dispatched_at was overwritten by "arriving").
-- Promise: Food = order time + food_promise_min (45). Grocery for today = order time (or opening time, when ordered
-- before opening) + grocery_promise_min (45); Express uses its own express_by; a later-day order has no promise.
-- order_times(kind, id): the customer's step times + promise + minutes late / early (the apps say sorry when late).
-- partner_order_times(kind, ids): the same for the Partner app, plus the rider's phone for whoever watches.
-- admin_delivery_times(day): every order of the day with its step times, for the owner to watch.
-- Run once in Supabase → SQL Editor, after 122. Safe to run again; nothing is deleted.

alter table public.store_settings add column if not exists food_promise_min int not null default 45;
alter table public.store_settings add column if not exists grocery_promise_min int not null default 45;
alter table public.orders add column if not exists on_the_way_at timestamptz;
alter table public.orders add column if not exists arriving_at timestamptz;

create or replace function public.partner_set_dispatch(p_order_id uuid, p_dispatch text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_staff() then raise exception 'Delivery partners only.'; end if;
  if p_dispatch not in ('', 'on_the_way', 'arriving') then raise exception 'Unknown delivery step.'; end if;
  perform check_my_order(p_order_id);
  update orders set dispatch = p_dispatch,
    dispatched_at = case when p_dispatch = '' then null else now() end,
    on_the_way_at = case when p_dispatch = '' then null when p_dispatch = 'on_the_way' then now()
                         else coalesce(on_the_way_at, now()) end,
    arriving_at = case when p_dispatch = 'arriving' then coalesce(arriving_at, now()) when p_dispatch = '' then null else arriving_at end
  where id = p_order_id and status = 'confirmed';
  if not found then raise exception 'Only confirmed orders can go out for delivery.'; end if;
end $$;

-- When the order should reach the customer (null: no promise, e.g. an order for another day).
create or replace function public.food_promise_at(f food_orders)
returns timestamptz language sql stable set search_path = public as $$
  select f.created_at + make_interval(mins => (select coalesce(food_promise_min, 45) from store_settings where id = 1))
$$;

create or replace function public.grocery_promise_at(o orders)
returns timestamptz language sql stable set search_path = public as $$
  select case
    when o.express_by is not null then o.express_by
    when o.delivery_date = (o.created_at at time zone 'Asia/Kolkata')::date then
      greatest(o.created_at, (o.delivery_date + s.open_time)::timestamp at time zone 'Asia/Kolkata')
        + make_interval(mins => coalesce(s.grocery_promise_min, 45))
    else null end
  from store_settings s where s.id = 1
$$;

-- When the restaurant should have the food ready: what it promised in its app, else accepted + its prep time.
create or replace function public.food_ready_by(f food_orders)
returns timestamptz language sql stable set search_path = public as $$
  select coalesce(f.restaurant_ready_by,
    coalesce(f.restaurant_accepted_at, f.confirmed_at, f.created_at)
      + make_interval(mins => coalesce((select prep_minutes from food_restaurants where id = f.restaurant_id), 20)))
$$;

-- Minutes late (+) or early (−) against the promise: at delivery, or now while still on the way.
create or replace function public.minutes_late(p_promise timestamptz, p_done timestamptz)
returns int language sql stable as $$
  select case when p_promise is null then null
    else round(extract(epoch from coalesce(p_done, now()) - p_promise) / 60)::int end
$$;

create or replace function public.order_times(p_kind text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  f food_orders;
  o orders;
  v_promise timestamptz;
  v_done timestamptz;
begin
  if p_kind = 'food' then
    select * into f from food_orders where id = p_id;
    if not found or not (is_staff() or is_my_order(f.placed_by, '', f.customer_phone)) then raise exception 'Order not found.'; end if;
    v_promise := food_promise_at(f);
    v_done := f.delivered_at;
    return jsonb_build_object(
      'kind', 'food', 'status', f.status, 'promise_at', v_promise,
      'late_min', case when f.status = 'cancelled' then null else minutes_late(v_promise, v_done) end,
      'took_min', case when v_done is not null then round(extract(epoch from v_done - f.created_at) / 60)::int end,
      'steps', jsonb_build_array(
        jsonb_build_object('key', 'placed', 'title', 'Order placed', 'at', f.created_at),
        jsonb_build_object('key', 'confirmed', 'title', 'Restaurant accepted', 'at', coalesce(f.restaurant_accepted_at, f.confirmed_at)),
        jsonb_build_object('key', 'ready', 'title', 'Food ready', 'at', f.restaurant_ready_at),
        jsonb_build_object('key', 'picked', 'title', 'Picked up by rider', 'at', f.picked_at),
        jsonb_build_object('key', 'arriving', 'title', 'Rider near you', 'at', f.arriving_at),
        jsonb_build_object('key', 'delivered', 'title', 'Delivered', 'at', f.delivered_at)));
  elsif p_kind = 'grocery' then
    select * into o from orders where id = p_id;
    if not found or not (is_staff() or is_my_order(o.placed_by, o.ordered_by_phone, o.customer_phone)) then raise exception 'Order not found.'; end if;
    v_promise := grocery_promise_at(o);
    v_done := o.completed_at;
    return jsonb_build_object(
      'kind', 'grocery', 'status', o.status, 'promise_at', v_promise,
      'late_min', case when o.status = 'cancelled' then null else minutes_late(v_promise, v_done) end,
      'took_min', case when v_done is not null and v_promise is not null then round(extract(epoch from v_done - o.created_at) / 60)::int end,
      'steps', jsonb_build_array(
        jsonb_build_object('key', 'placed', 'title', 'Order placed', 'at', o.created_at),
        jsonb_build_object('key', 'confirmed', 'title', 'Order confirmed', 'at', o.confirmed_at),
        jsonb_build_object('key', 'on_the_way', 'title', 'Rider left the store', 'at', coalesce(o.on_the_way_at, o.dispatched_at)),
        jsonb_build_object('key', 'arriving', 'title', 'Rider near you', 'at', o.arriving_at),
        jsonb_build_object('key', 'delivered', 'title', 'Delivered', 'at', o.completed_at)));
  end if;
  raise exception 'Order not found.';
end $$;
grant execute on function public.order_times(text, uuid) to authenticated;

-- Partner app: promise and ready-by on every food order (the rest of the times were already there).
create or replace function public.partner_order_times(p_kind text, p_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not is_staff() then raise exception 'Delivery partners only.'; end if;
  if p_kind = 'food' then
    return (select coalesce(jsonb_object_agg(f.id, jsonb_build_object(
      'promise_at', food_promise_at(f), 'ready_by', food_ready_by(f),
      'rider_phone', coalesce((select r.phone from riders r where r.user_id = f.rider_id), ''),
      'late_min', case when f.status = 'cancelled' then null else minutes_late(food_promise_at(f), f.delivered_at) end,
      'restaurant_late_min', case when f.picked_at is null and f.restaurant_ready_at is null and now() > food_ready_by(f)
                                  then round(extract(epoch from now() - food_ready_by(f)) / 60)::int
                                  when f.restaurant_ready_at is not null
                                  then round(extract(epoch from f.restaurant_ready_at - food_ready_by(f)) / 60)::int end)), '{}')
      from food_orders f where f.id = any(p_ids));
  end if;
  return (select coalesce(jsonb_object_agg(o.id, jsonb_build_object(
    'promise_at', grocery_promise_at(o), 'rider_phone', coalesce((select r.phone from riders r where r.user_id = o.rider_id), ''),
    'on_the_way_at', coalesce(o.on_the_way_at, o.dispatched_at), 'arriving_at', o.arriving_at,
    'late_min', case when o.status = 'cancelled' then null else minutes_late(grocery_promise_at(o), o.completed_at) end)), '{}')
    from orders o where o.id = any(p_ids));
end $$;
grant execute on function public.partner_order_times(text, uuid[]) to authenticated;

-- Owner: every order of a day with its times, to watch who is slow (rider, restaurant or store).
create or replace function public.admin_delivery_times(p_day date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_day date := coalesce(p_day, (now() at time zone 'Asia/Kolkata')::date);
  v_from timestamptz := v_day::timestamp at time zone 'Asia/Kolkata';
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  return jsonb_build_object(
    'food', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', f.id, 'no', f.order_number, 'status', f.status, 'restaurant', f.restaurant_name, 'area', f.area,
      'rider', coalesce(f.rider_name, ''), 'placed', f.created_at, 'accepted', coalesce(f.restaurant_accepted_at, f.confirmed_at),
      'ready_by', food_ready_by(f), 'ready', f.restaurant_ready_at, 'to_restaurant', f.to_restaurant_at,
      'at_restaurant', f.at_restaurant_at, 'picked', f.picked_at, 'arriving', f.arriving_at, 'delivered', f.delivered_at,
      'promise_at', food_promise_at(f), 'late_min', minutes_late(food_promise_at(f), f.delivered_at)) order by f.created_at), '[]')
      from food_orders f where f.created_at >= v_from and f.created_at < v_from + interval '1 day'),
    'grocery', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id, 'no', o.order_number, 'status', o.status, 'area', o.area,
      'rider', coalesce((select r.name from riders r where r.user_id = coalesce(o.delivered_by, o.rider_id)), ''),
      'placed', o.created_at, 'confirmed', o.confirmed_at, 'on_the_way', coalesce(o.on_the_way_at, o.dispatched_at),
      'arriving', o.arriving_at, 'delivered', o.completed_at,
      'promise_at', grocery_promise_at(o), 'late_min', minutes_late(grocery_promise_at(o), o.completed_at)) order by o.created_at), '[]')
      from orders o where o.delivery_date = v_day));
end $$;
grant execute on function public.admin_delivery_times(date) to authenticated;
