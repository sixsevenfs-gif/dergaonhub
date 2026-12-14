-- 121: Admin → Delivery, the owner's control room for riders and restaurants.
-- • admin_riders_board(): every rider: online, where (last fix), battery, current orders, today's deliveries.
-- • admin_rider_detail(id, day): profile, sign-up documents, that day's orders, route (trail) and log.
-- • admin_rider_block(id, block, reason): stop a rider at once (they go offline and stop getting orders).
-- • admin_restaurants_board(): every restaurant: Live / paused / closed by itself, app last open, today's orders,
--   average accept time, "can't make it" count, dish requests waiting.
-- • admin_ops_log(...): the log of rider and restaurant actions (update 120's ops_events). Restaurants' own actions
--   (open, close, accept, can't make it, food ready) are logged here from now on.
-- Owner and executives (is_desk) can read; only the owner can block. Run once after 120. Safe to run again.

/* ---------- restaurants' actions into the log ---------- */

create or replace function public.ops_log_restaurant_order() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.restaurant_id is not null and new.restaurant_status is distinct from old.restaurant_status and new.restaurant_status <> '' then
    perform ops_log('restaurant', new.restaurant_id, case new.restaurant_status when 'rejected' then 'cant_make_it' else new.restaurant_status end,
      'food', new.id, coalesce(new.restaurant_note, ''));
  end if;
  return new;
exception when others then
  return new;
end
$$;
drop trigger if exists food_orders_ops_restaurant on public.food_orders;
create trigger food_orders_ops_restaurant after update of restaurant_status on public.food_orders
  for each row execute function public.ops_log_restaurant_order();

create or replace function public.ops_log_restaurant_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status and (new.status = 'live' or old.status = 'live') then
    perform ops_log(case when my_restaurant_id() = new.id then 'restaurant' else 'owner' end, new.id,
      case when new.status = 'live' then 'opened' else 'closed' end, '', null,
      case when new.status = 'live' then '' when my_restaurant_id() = new.id then 'Closed by the restaurant' else 'Set to ' || new.status || ' by Jholzo' end);
  end if;
  return new;
exception when others then
  return new;
end
$$;
drop trigger if exists food_restaurants_ops_status on public.food_restaurants;
create trigger food_restaurants_ops_status after update of status on public.food_restaurants
  for each row execute function public.ops_log_restaurant_status();

/* ---------- riders ---------- */

create or replace function public.admin_riders_board() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_from timestamptz := (((now() at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata');
begin
  if not is_desk() then raise exception 'Team only.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.user_id, 'name', r.name, 'phone', r.phone, 'photo', r.photo, 'active', r.active, 'blocked_reason', r.blocked_reason,
      'uses_app', r.uses_app, 'online', r.online, 'online_at', r.online_at, 'last_seen', r.last_seen,
      'lat', r.last_lat, 'lng', r.last_lng, 'speed', r.last_speed, 'battery', r.last_battery, 'fix_at', r.last_fix_at,
      'app_version', r.app_version, 'joined_at', r.joined_at,
      'orders', (select coalesce(jsonb_agg(jsonb_build_object('kind', x.kind, 'id', x.id, 'picked', x.picked,
                   'no', coalesce((select order_number from food_orders where id = x.id), (select order_number from orders where id = x.id)))), '[]')
                 from rider_open_orders(r.user_id) x),
      'delivered_today', (select count(*) from food_orders f where f.rider_id = r.user_id and f.status = 'delivered' and f.delivered_at >= v_from)
                       + (select count(*) from orders o where o.rider_id = r.user_id and o.status = 'completed' and o.completed_at >= v_from))
    order by r.active desc, r.online desc, r.name), '[]')
    from riders r where r.role = 'rider');
end
$$;

create or replace function public.admin_rider_detail(p_id uuid, p_day date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r riders;
  v_day date := coalesce(p_day, (now() at time zone 'Asia/Kolkata')::date);
  v_from timestamptz;
  v_to timestamptz;
begin
  if not is_desk() then raise exception 'Team only.'; end if;
  select * into r from riders where user_id = p_id;
  if not found then raise exception 'Rider not found.'; end if;
  v_from := (v_day::timestamp at time zone 'Asia/Kolkata');
  v_to := v_from + interval '1 day';
  return jsonb_build_object(
    'rider', jsonb_build_object('id', r.user_id, 'name', r.name, 'phone', r.phone, 'photo', r.photo, 'active', r.active,
      'blocked_reason', r.blocked_reason, 'online', r.online, 'online_at', r.online_at, 'last_seen', r.last_seen,
      'lat', r.last_lat, 'lng', r.last_lng, 'battery', r.last_battery, 'fix_at', r.last_fix_at, 'app_version', r.app_version,
      'joined_at', r.joined_at, 'created_at', r.created_at, 'emergency_name', r.emergency_name, 'emergency_phone', r.emergency_phone),
    'application', case when is_admin() then (select rider_application_json(a) from rider_applications a
                      where a.id = r.application_id or a.user_id = r.user_id order by a.updated_at desc limit 1) end,
    'day', v_day,
    'orders', (select coalesce(jsonb_agg(x order by x ->> 'at'), '[]') from (
        select jsonb_build_object('kind', 'food', 'id', f.id, 'no', f.order_number, 'status', f.status, 'at', f.created_at,
          'area', f.area, 'restaurant', f.restaurant_name, 'total', f.total, 'picked_at', f.picked_at, 'delivered_at', f.delivered_at) x
        from food_orders f where f.rider_id = r.user_id and f.created_at >= v_from and f.created_at < v_to
        union all
        select jsonb_build_object('kind', 'grocery', 'id', o.id, 'no', o.order_number, 'status', o.status, 'at', o.created_at,
          'area', o.area, 'restaurant', '', 'total', o.total, 'picked_at', o.dispatched_at, 'delivered_at', o.completed_at)
        from orders o where o.rider_id = r.user_id and o.delivery_date = v_day) q),
    'trail', (select coalesce(jsonb_agg(jsonb_build_array(round(l.lat::numeric, 6), round(l.lng::numeric, 6),
                extract(epoch from l.at)::bigint) order by l.at), '[]')
              from rider_locations l where l.rider_id = r.user_id and l.at >= v_from and l.at < v_to),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'kind', e.kind, 'order_kind', e.order_kind,
                 'order_id', e.order_id, 'note', e.note) order by e.at desc), '[]')
               from ops_events e where e.who_kind = 'rider' and e.who_id = r.user_id and e.at >= v_from and e.at < v_to));
end
$$;

create or replace function public.admin_rider_block(p_id uuid, p_block boolean, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  if coalesce(p_block, false) and btrim(coalesce(p_reason, '')) = '' then raise exception 'Write why (the rider sees it).'; end if;
  update riders set active = not coalesce(p_block, false), online = case when coalesce(p_block, false) then false else online end,
    blocked_reason = case when coalesce(p_block, false) then left(btrim(p_reason), 200) else '' end
  where user_id = p_id;
  if not found then raise exception 'Rider not found.'; end if;
  perform ops_log('owner', p_id, case when coalesce(p_block, false) then 'blocked' else 'unblocked' end, '', null, coalesce(p_reason, ''));
  return jsonb_build_object('active', not coalesce(p_block, false));
end
$$;

-- A blocked rider sees why in the app.
create or replace function public.partner_blocked_reason() returns text
language sql stable security definer set search_path = public as $$
  select case when active then '' else coalesce(nullif(blocked_reason, ''), 'Your rider account is switched off. Please call Jholzo.') end
  from riders where user_id = auth.uid()
$$;

/* ---------- restaurants ---------- */

create or replace function public.admin_restaurants_board() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_from timestamptz := (((now() at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata');
begin
  if not is_desk() then raise exception 'Team only.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', fr.id, 'name', fr.name, 'area', fr.area, 'status', fr.status, 'closed_by_restaurant', fr.closed_by_restaurant,
      'phone', fr.phone, 'lat', fr.lat, 'lng', fr.lng,
      'logins', (select count(*) from restaurant_logins l where l.restaurant_id = fr.id and l.active),
      'app_seen', (select max(l.last_seen) from restaurant_logins l where l.restaurant_id = fr.id),
      'orders_today', (select count(*) from food_orders f where f.restaurant_id = fr.id and f.created_at >= v_from),
      'delivered_today', (select count(*) from food_orders f where f.restaurant_id = fr.id and f.created_at >= v_from and f.status = 'delivered'),
      'rejected_today', (select count(*) from food_orders f where f.restaurant_id = fr.id and f.created_at >= v_from and f.restaurant_status = 'rejected'),
      'waiting_now', (select count(*) from food_orders f where f.restaurant_id = fr.id and f.status in ('placed', 'confirmed')
                        and f.restaurant_status = '' and f.created_at > now() - interval '3 hours'),
      'accept_secs_7d', (select round(avg(extract(epoch from f.restaurant_accepted_at - f.created_at)))::int from food_orders f
                         where f.restaurant_id = fr.id and f.restaurant_accepted_at is not null and f.created_at > now() - interval '7 days'),
      'requests_waiting', (select count(*) from food_menu_requests q where q.restaurant_id = fr.id and q.status = 'pending'),
      'last_event', (select jsonb_build_object('at', e.at, 'kind', e.kind, 'note', e.note) from ops_events e
                     where e.who_id = fr.id and e.who_kind in ('restaurant', 'owner') order by e.at desc limit 1))
    order by case fr.status when 'live' then 0 when 'paused' then 1 when 'agreed' then 2 when 'ready' then 3 else 4 end, fr.name), '[]')
    from food_restaurants fr where fr.status <> 'dropped');
end
$$;

/* ---------- the log ---------- */

create or replace function public.admin_ops_log(p_who_kind text default '', p_who uuid default null, p_kind text default '',
  p_day date default null, p_limit int default 200) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_from timestamptz;
begin
  if not is_desk() then raise exception 'Team only.'; end if;
  if p_day is not null then v_from := (p_day::timestamp at time zone 'Asia/Kolkata'); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'at', e.at, 'who_kind', e.who_kind, 'who_id', e.who_id,
      'who', coalesce((select name from riders where user_id = e.who_id), (select name from food_restaurants where id = e.who_id), ''),
      'kind', e.kind, 'order_kind', e.order_kind, 'order_id', e.order_id,
      'order_no', coalesce((select order_number from food_orders where id = e.order_id), (select order_number from orders where id = e.order_id)),
      'note', e.note, 'lat', e.lat, 'lng', e.lng) order by e.at desc), '[]')
    from (select * from ops_events e
          where (coalesce(p_who_kind, '') = '' or e.who_kind = p_who_kind or (p_who_kind = 'restaurant' and e.who_kind = 'owner' and exists (select 1 from food_restaurants where id = e.who_id)))
            and (p_who is null or e.who_id = p_who)
            and (coalesce(p_kind, '') = '' or e.kind = p_kind)
            and (v_from is null or (e.at >= v_from and e.at < v_from + interval '1 day'))
          order by e.at desc limit least(greatest(coalesce(p_limit, 200), 1), 500)) e);
end
$$;

revoke all on function public.admin_riders_board(), public.admin_rider_detail(uuid, date), public.admin_rider_block(uuid, boolean, text),
  public.partner_blocked_reason(), public.admin_restaurants_board(), public.admin_ops_log(text, uuid, text, date, int) from public, anon;
grant execute on function public.admin_riders_board(), public.admin_rider_detail(uuid, date), public.admin_rider_block(uuid, boolean, text),
  public.partner_blocked_reason(), public.admin_restaurants_board(), public.admin_ops_log(text, uuid, text, date, int) to authenticated;

notify pgrst, 'reload schema';
