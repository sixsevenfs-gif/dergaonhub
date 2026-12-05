-- 104: the customer sees the cancel code inside the app too (on the order's page), not only in the notification and
-- WhatsApp. Only the customer of that order can read it (the login that placed it, or the verified number on it);
-- the rider can't. It shows for the 10 minutes the code works, and goes away once the order is cancelled.
-- Run once in Supabase → SQL Editor, after 103. Safe to run again. Then deploy push-notify again (it no longer wipes
-- the code after sending, so the app can show it).

create or replace function public.my_cancel_code(p_kind text, p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  c order_cancel_codes;
  v_mine boolean;
begin
  if auth.uid() is null then return null; end if;
  v_mine := case p_kind
    when 'grocery' then exists (select 1 from orders o where o.id = p_order_id and o.status in ('placed', 'confirmed')
                                and is_my_order(o.placed_by, o.ordered_by_phone, o.customer_phone))
    when 'food' then exists (select 1 from food_orders f where f.id = p_order_id and f.status in ('placed', 'confirmed', 'picked')
                             and is_my_order(f.placed_by, f.ordered_by_phone, f.customer_phone))
    else false end;
  if not v_mine then return null; end if;
  select * into c from order_cancel_codes
   where order_id = p_order_id and kind = p_kind and not done and code_plain is not null and created_at > now() - interval '10 minutes'
   order by created_at desc limit 1;
  if c.id is null then return null; end if;
  return jsonb_build_object('code', c.code_plain, 'reason', c.reason,
    'seconds_left', greatest(0, floor(extract(epoch from (c.created_at + interval '10 minutes' - now()))))::int);
end
$$;
revoke execute on function public.my_cancel_code(text, uuid) from public, anon;
grant execute on function public.my_cancel_code(text, uuid) to authenticated;

-- Old codes are wiped as soon as a new one is asked for (partner_cancel_start marks them done).
create or replace function public.order_cancel_codes_wipe() returns trigger
language plpgsql as $$
begin
  if new.done and old.code_plain is not null then new.code_plain := null; end if;
  return new;
end
$$;
drop trigger if exists order_cancel_codes_wipe on public.order_cancel_codes;
create trigger order_cancel_codes_wipe before update of done on public.order_cancel_codes
  for each row execute function public.order_cancel_codes_wipe();

notify pgrst, 'reload schema';
