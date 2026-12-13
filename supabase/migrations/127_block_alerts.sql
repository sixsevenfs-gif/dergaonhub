-- 127: The owner is told when a customer is blocked automatically (update 107: 2 grocery orders not taken, or 2 food
-- orders cancelled before the restaurant had them).
--  1. A Telegram message (telegram-notify, kind 'customer_blocked'): who, phone, why (the orders) and when.
--  2. A red card on the Admin home page (and on Admin → Customers) until the owner taps "Seen".
-- Only automatic blocks: the owner's own Block (Admin → Customers → Block, "blocked") sends nothing.
-- One message per block: each block makes one row in block_alerts, and telegram-notify claims the row before sending.
-- Run once in Supabase → SQL Editor, after 126 (needs 107). Safe to run again.
-- Then deploy telegram-notify again (the command is at the top of supabase/functions/telegram-notify/index.ts).

create table if not exists public.block_alerts (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  phone text not null default '',
  name text not null default '',
  kind text not null check (kind in ('grocery', 'food')),
  reason text not null default '',            -- "2 grocery orders not taken"
  orders jsonb not null default '[]',         -- [{number, reason, at}], newest first
  tg_sent_at timestamptz,                     -- set by telegram-notify: sent once
  seen_at timestamptz                         -- the owner tapped "Seen" in Admin
);
create index if not exists block_alerts_unseen on public.block_alerts (id desc) where seen_at is null;
alter table public.block_alerts enable row level security;
-- No policies on purpose: written by the trigger below, read through admin_block_alerts(), sent by telegram-notify.
revoke all on public.block_alerts from anon, authenticated;

-- Runs after customers_auto_block (update 107) has set grocery_blocked / food_blocked.
create or replace function public.customers_block_alert() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_kind text;
  v_count int;
  v_orders jsonb;
  v_id bigint;
begin
  foreach v_kind in array array['grocery', 'food'] loop
    if v_kind = 'grocery' then
      -- Blocked by the count: cancelled before the rider left, no-show, or not reachable at the door.
      continue when not (new.grocery_blocked and not old.grocery_blocked
                         and new.cancel_count + new.no_show_count >= 2);
      v_count := new.cancel_count + new.no_show_count;
      select coalesce(jsonb_agg(jsonb_build_object('number', x.order_number, 'reason', x.cancel_reason, 'at', x.created_at)
                                order by x.created_at desc), '[]')
        into v_orders
        from (select o.order_number, o.cancel_reason, o.created_at from orders o
              where o.status = 'cancelled' and (o.customer_id = new.id or o.orderer_id = new.id)
                and (o.cancel_reason in ('No-show', 'Customer not reachable')
                     or (o.cancel_reason like 'Cancelled by customer%' and o.cancel_reason not like '%at the door%'))
              order by o.created_at desc limit v_count) x;
    else
      continue when not (new.food_blocked and not old.food_blocked and new.food_cancel_count >= 2);
      v_count := new.food_cancel_count;
      select coalesce(jsonb_agg(jsonb_build_object('number', x.order_number, 'reason', x.cancel_reason, 'at', x.at)
                                order by x.at desc), '[]')
        into v_orders
        from (select f.order_number, f.cancel_reason, coalesce(f.cancelled_at, f.created_at) as at from food_orders f
              where f.status = 'cancelled' and coalesce(nullif(f.ordered_by_phone, ''), f.customer_phone) = new.phone
                and f.cancel_reason like 'Cancelled by customer%' and f.cancel_reason not like '%at the door%'
                and coalesce(f.coupon_code, '') <> 'RESCUE'
              order by coalesce(f.cancelled_at, f.created_at) desc limit v_count) x;
    end if;

    insert into block_alerts (customer_id, phone, name, kind, reason, orders)
    values (new.id, coalesce(new.phone, ''), coalesce(new.name, ''), v_kind,
            v_count || ' ' || v_kind || ' orders not taken', v_orders)
    returning id into v_id;

    begin
      perform net.http_post(
        url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/telegram-notify',
        body := jsonb_build_object('kind', 'customer_blocked', 'alert_id', v_id),
        headers := '{"Content-Type": "application/json"}'::jsonb);
    exception when others then null;  -- no Telegram must never stop the block itself
    end;
  end loop;
  return null;
end
$$;
drop trigger if exists customers_block_alert on public.customers;
-- Not "update of grocery_blocked": the block is set by the BEFORE trigger, which a column list doesn't see.
create trigger customers_block_alert after update on public.customers
  for each row when ((new.grocery_blocked and not old.grocery_blocked) or (new.food_blocked and not old.food_blocked))
  execute function public.customers_block_alert();
revoke execute on function public.customers_block_alert() from public, anon, authenticated;

-- Admin: the blocks the owner hasn't marked seen (newest first, last 30 days).
create or replace function public.admin_block_alerts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_desk() then raise exception 'Only the Jholzo team can see customers.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'at', a.at, 'customer_id', a.customer_id, 'phone', a.phone, 'name', a.name, 'kind', a.kind,
      'reason', a.reason, 'orders', a.orders) order by a.id desc), '[]')
    from block_alerts a
    where a.seen_at is null and a.at > now() - interval '30 days');
end
$$;
revoke execute on function public.admin_block_alerts() from public, anon;
grant execute on function public.admin_block_alerts() to authenticated;

-- "Seen": the card goes away (the block itself stays until Unblock).
create or replace function public.admin_block_alerts_seen(p_ids bigint[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_desk() then raise exception 'Only the Jholzo team can see customers.'; end if;
  update block_alerts set seen_at = now() where id = any(p_ids) and seen_at is null;
end
$$;
revoke execute on function public.admin_block_alerts_seen(bigint[]) from public, anon;
grant execute on function public.admin_block_alerts_seen(bigint[]) to authenticated;

notify pgrst, 'reload schema';
