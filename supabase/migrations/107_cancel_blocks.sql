-- 107: 2 cancels block that part of Jholzo for the number: grocery and food counted apart.
-- Grocery: 2 orders cancelled by the customer before our rider left (cancel_count, as before), together with
--   no-shows (no_show_count), now block only grocery ordering (grocery_blocked). Before this update they blocked
--   everything ("blocked").
-- Food: 2 food orders cancelled by the customer before the restaurant had them (from the app, or "Customer said no"
--   on the confirm call, update 106) block only food ordering (food_blocked).
-- Cancels at the door (after the rider left) are not counted here (that is the cancel code / not reachable flow).
-- "blocked" stays the owner's own block for everything (Admin → Customers → Block).
-- Admin → Customers → Blocked shows every blocked number, why, and Unblock (grocery, food or all), which also
-- starts the count again from 0.
-- Run once in Supabase → SQL Editor, after 106. Safe to run again.

alter table public.customers add column if not exists food_cancel_count int not null default 0;
alter table public.customers add column if not exists grocery_blocked boolean not null default false;
alter table public.customers add column if not exists food_blocked boolean not null default false;
alter table public.customers add column if not exists blocked_at timestamptz;

-- The counts block automatically; an unblock starts that count again.
create or replace function public.customers_auto_block() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.blocked and not new.blocked then
    -- The owner's full unblock: a fresh start for everything.
    new.cancel_count := 0; new.no_show_count := 0; new.food_cancel_count := 0;
    new.grocery_blocked := false; new.food_blocked := false;
    return new;
  end if;
  if old.grocery_blocked and not new.grocery_blocked then
    new.cancel_count := 0; new.no_show_count := 0;
  elsif new.cancel_count + new.no_show_count >= 2
        and (new.cancel_count > old.cancel_count or new.no_show_count > old.no_show_count) then
    new.grocery_blocked := true;
    new.blocked_at := now();
  end if;
  if old.food_blocked and not new.food_blocked then
    new.food_cancel_count := 0;
  elsif new.food_cancel_count >= 2 and new.food_cancel_count > old.food_cancel_count then
    new.food_blocked := true;
    new.blocked_at := now();
  end if;
  if new.blocked and not old.blocked then new.blocked_at := now(); end if;
  return new;
end
$$;
drop trigger if exists customers_auto_block on public.customers;
create trigger customers_auto_block before update on public.customers
  for each row execute function public.customers_auto_block();
revoke execute on function public.customers_auto_block() from public, anon, authenticated;

-- A food order cancelled by the customer while it was still new (status placed: no food made) counts once.
create or replace function public.food_orders_count_cancel() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_phone text := coalesce(nullif(new.ordered_by_phone, ''), new.customer_phone);
begin
  if new.status = 'cancelled' and old.status = 'placed' and new.cancel_reason like 'Cancelled by customer%'
     and coalesce(new.coupon_code, '') <> 'RESCUE' and v_phone ~ '^[0-9]{10}$' then
    insert into customers (phone, name) values (v_phone, coalesce(nullif(new.ordered_by_name, ''), new.customer_name, ''))
      on conflict (phone) do nothing;
    update customers set food_cancel_count = food_cancel_count + 1 where phone = v_phone;
  end if;
  return null;
end
$$;
drop trigger if exists food_orders_count_cancel on public.food_orders;
create trigger food_orders_count_cancel after update of status on public.food_orders
  for each row execute function public.food_orders_count_cancel();
revoke execute on function public.food_orders_count_cancel() from public, anon, authenticated;

-- Blocked numbers can't place that kind of order online (the team can still place it for them).
create or replace function public.block_check(p_kind text, p_phones text[]) returns void
language plpgsql stable security definer set search_path = public as $$
declare
  c customers;
  v_call text := coalesce((select nullif(phone, '') from store_settings where id = 1), '');
  v_tail text := case when v_call <> '' then ' Please call us on ' || v_call || ' to order.' else ' Please call us to order.' end;
begin
  if is_desk() or is_staff() then return; end if;
  for c in select * from customers where phone = any(p_phones) and phone <> '' loop
    if c.blocked then raise exception 'Online ordering is blocked for this number.%', v_tail; end if;
    if p_kind = 'grocery' and c.grocery_blocked then
      raise exception 'This number cancelled 2 grocery orders, so online grocery orders are paused.%', v_tail;
    end if;
    if p_kind = 'food' and c.food_blocked then
      raise exception 'This number cancelled 2 food orders, so online food orders are paused.%', v_tail;
    end if;
  end loop;
end
$$;
revoke execute on function public.block_check(text, text[]) from public, anon, authenticated;

create or replace function public.orders_block_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform block_check('grocery', array[new.customer_phone, coalesce(new.ordered_by_phone, '')]);
  return new;
end
$$;
drop trigger if exists orders_block_check on public.orders;
create trigger orders_block_check before insert on public.orders
  for each row execute function public.orders_block_check();
revoke execute on function public.orders_block_check() from public, anon, authenticated;

create or replace function public.food_orders_block_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform block_check('food', array[new.customer_phone, coalesce(new.ordered_by_phone, '')]);
  return new;
end
$$;
drop trigger if exists food_orders_block_check on public.food_orders;
create trigger food_orders_block_check before insert on public.food_orders
  for each row execute function public.food_orders_block_check();
revoke execute on function public.food_orders_block_check() from public, anon, authenticated;

-- Checkout asks this before showing Cash on Delivery.
create or replace function public.cod_allowed(p_phone text) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from customers where phone = p_phone
                     and (blocked or grocery_blocked or cancel_count + no_show_count >= 2))
$$;
revoke execute on function public.cod_allowed(text) from public, anon;
grant execute on function public.cod_allowed(text) to authenticated;

-- Admin → Customers → Blocked: every blocked number and every number one cancel away from it.
create or replace function public.admin_blocked_customers() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_desk() then raise exception 'Only the Jholzo team can see customers.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'phone', c.phone, 'name', c.name, 'blocked', c.blocked, 'grocery_blocked', c.grocery_blocked,
      'food_blocked', c.food_blocked, 'cancel_count', c.cancel_count, 'no_show_count', c.no_show_count,
      'food_cancel_count', c.food_cancel_count, 'blocked_at', c.blocked_at,
      'last_cancels', (select coalesce(jsonb_agg(x order by x->>'at' desc), '[]') from (
          (select jsonb_build_object('kind', 'grocery', 'number', o.order_number, 'at', o.created_at, 'reason', o.cancel_reason) x
             from orders o where o.status = 'cancelled' and (o.customer_phone = c.phone or o.ordered_by_phone = c.phone)
             order by o.created_at desc limit 3)
          union all
          (select jsonb_build_object('kind', 'food', 'number', f.order_number, 'at', f.created_at, 'reason', f.cancel_reason)
             from food_orders f where f.status = 'cancelled' and (f.customer_phone = c.phone or f.ordered_by_phone = c.phone)
             order by f.created_at desc limit 3)) t)
    ) order by c.blocked_at desc nulls last, c.name), '[]')
    from customers c
    where c.blocked or c.grocery_blocked or c.food_blocked
       or c.cancel_count + c.no_show_count = 1 or c.food_cancel_count = 1);
end
$$;
revoke execute on function public.admin_blocked_customers() from public, anon;
grant execute on function public.admin_blocked_customers() to authenticated;

-- Unblock: 'grocery', 'food' or 'all' (also the owner's own block). The count starts again from 0.
create or replace function public.admin_unblock(p_customer_id uuid, p_kind text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_desk() then raise exception 'Only the Jholzo team can unblock numbers.'; end if;
  if p_kind = 'grocery' then
    update customers set grocery_blocked = false, cancel_count = 0, no_show_count = 0 where id = p_customer_id;
  elsif p_kind = 'food' then
    update customers set food_blocked = false, food_cancel_count = 0 where id = p_customer_id;
  elsif p_kind = 'all' then
    update customers set blocked = false, grocery_blocked = false, food_blocked = false,
      cancel_count = 0, no_show_count = 0, food_cancel_count = 0 where id = p_customer_id;
  else
    raise exception 'Unknown block.';
  end if;
end
$$;
revoke execute on function public.admin_unblock(uuid, text) from public, anon;
grant execute on function public.admin_unblock(uuid, text) to authenticated;

notify pgrst, 'reload schema';
