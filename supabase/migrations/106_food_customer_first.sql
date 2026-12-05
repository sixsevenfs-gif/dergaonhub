-- 106: food orders: the rider calls the customer first, then the restaurant.
-- A taken food order now starts with "Call the customer to confirm". The rider calls (each call is logged as
-- 'confirm_call'), then taps "Customer said yes" ('customer_ok') and only then calls the restaurant. If the customer
-- says no, the order is cancelled with the customer's code (update 103), before any food is made. If the customer
-- can't be reached after 2 calls, the rider may still give the order to the restaurant ('customer_skip', in the report).
-- Every phone on the same rider account sees the step (partner_food_customer_ok).
-- Also: "Customer not reachable" on a food order the restaurant doesn't have yet no longer needs the rider at the
-- customer's place (update 105's 1 km rule stays for grocery and for food that is made).
-- Run once in Supabase → SQL Editor, after 105. Safe to run again.

create or replace function public.partner_event(p_kind text, p_order_id uuid, p_event text, p_lat double precision default null, p_lng double precision default null)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_event not in ('call', 'at_door', 'whatsapp', 'confirm_call', 'customer_ok', 'customer_skip') then raise exception 'Unknown step.'; end if;
  perform rider_may(p_kind, p_order_id);
  if p_event = 'customer_skip'
     and (select count(*) from delivery_events where order_id = p_order_id and event = 'confirm_call') < 2 then
    raise exception 'Call the customer at least 2 times first.';
  end if;
  -- At most 60 lines per order, so the report stays readable.
  if (select count(*) from delivery_events where order_id = p_order_id) >= 60 then return; end if;
  perform delivery_log(p_kind, p_order_id, p_event, '', p_lat, p_lng);
end
$$;
revoke execute on function public.partner_event(text, uuid, text, double precision, double precision) from public, anon;
grant execute on function public.partner_event(text, uuid, text, double precision, double precision) to authenticated;

-- Food orders of the last 20 hours where the customer said yes (or could not be reached and the rider went on),
-- and how many confirm calls each open order has.
create or replace function public.partner_food_customer_ok() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_staff() or is_desk()) then raise exception 'Delivery partners only.'; end if;
  return coalesce((
    select jsonb_object_agg(x.order_id, jsonb_build_object('ok', x.ok, 'skipped', x.skipped, 'calls', x.calls))
    from (
      select e.order_id,
             bool_or(e.event in ('customer_ok', 'customer_skip')) as ok,
             bool_or(e.event = 'customer_skip') and not bool_or(e.event = 'customer_ok') as skipped,
             count(*) filter (where e.event = 'confirm_call') as calls
      from delivery_events e
      join food_orders f on f.id = e.order_id
      where e.kind = 'food' and e.event in ('confirm_call', 'customer_ok', 'customer_skip')
        and f.created_at > now() - interval '20 hours'
      group by e.order_id
    ) x), '{}'::jsonb);
end
$$;
revoke execute on function public.partner_food_customer_ok() from public, anon;
grant execute on function public.partner_food_customer_ok() to authenticated;

create or replace function public.partner_not_reachable(p_kind text, p_order_id uuid,
  p_lat double precision default null, p_lng double precision default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  st jsonb;
  o orders;
  f food_orders;
  v_rescue uuid;
  v_km double precision;
begin
  perform rider_may(p_kind, p_order_id);
  if not order_is_open(p_kind, p_order_id) then raise exception 'This order is already delivered or cancelled.'; end if;
  st := partner_issue_state(p_kind, p_order_id);
  if st ->> 'no_answer_at' is null then raise exception 'Tap "Customer not answering" first.'; end if;
  if not (st ->> 'can_take_back')::boolean then
    raise exception 'Wait the full 10 minutes and call at least 3 times (calls so far: %).', st ->> 'calls';
  end if;
  -- 105: the rider must be at the customer's place (within 1 km of the pin) to take the order back.
  -- 106: not for a food order the restaurant doesn't have yet (the customer didn't answer the confirm call):
  -- no food is made, so the rider has nothing to keep, and is usually far from the customer then.
  if (p_kind = 'grocery' or exists (select 1 from food_orders where id = p_order_id and status <> 'placed')) and (p_lat is null or p_lng is null or not (p_lat between -90 and 90) or not (p_lng between -180 and 180)) then
    raise exception 'Turn on location for this page, so we can see you are at the customer''s place. Or call the Jholzo team.';
  end if;
  if p_kind = 'food' and exists (select 1 from food_orders where id = p_order_id and status = 'placed') then
    v_km := null;
  elsif p_kind = 'grocery' then
    select km_between(p_lat, p_lng, lat, lng) into v_km from orders where id = p_order_id and lat is not null;
  else
    select km_between(p_lat, p_lng, lat, lng) into v_km from food_orders where id = p_order_id and lat is not null;
  end if;
  if v_km > 1 then
    raise exception 'You are % km from the customer''s location. Go to the address first, then try again.', round(v_km::numeric, 1);
  end if;
  if p_kind = 'grocery' then
    update orders set status = 'cancelled', cancel_reason = 'Customer not reachable', cancelled_by = auth.uid()
    where id = p_order_id returning * into o;
    update customers set no_show_count = no_show_count + 1 where id = o.customer_id;
  else
    select * into f from food_orders where id = p_order_id for update;
    update food_orders set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(),
      cancel_reason = 'Customer not reachable' where id = p_order_id;
  end if;
  perform delivery_log(p_kind, p_order_id, 'not_reachable', (st ->> 'calls') || ' calls', p_lat, p_lng);
  if p_kind = 'food' and f.status in ('confirmed', 'picked') then
    v_rescue := food_rescue_start(p_order_id, p_lat, p_lng);
  end if;
  return jsonb_build_object('cancelled', true, 'rescue', v_rescue);
end
$$;
revoke execute on function public.partner_not_reachable(text, uuid, double precision, double precision) from public, anon;
grant execute on function public.partner_not_reachable(text, uuid, double precision, double precision) to authenticated;

notify pgrst, 'reload schema';
