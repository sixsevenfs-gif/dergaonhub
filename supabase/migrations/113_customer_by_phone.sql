-- 113: Admin → Jholzo Money: give money to anyone by phone number, also a food-only customer.
-- The Jholzo Money list holds customer records, made by a first grocery order. A customer who only ordered food had
-- none, so they could not get Jholzo Money (for example change owed after a food order). The owner can now type
-- the number and tap "Add this number": the record is made (their name from their latest order if there is one).
-- Run once in Supabase → SQL Editor, after 112. Safe to run again.

create or replace function public.admin_ensure_customer(p_phone text, p_name text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_phone text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
  v_id uuid;
begin
  if not is_admin() then raise exception 'Only the owner can do this.'; end if;
  if v_phone !~ '^[6-9][0-9]{9}$' then raise exception 'Type a 10-digit mobile number.'; end if;
  v_name := coalesce(v_name,
    (select nullif(btrim(customer_name), '') from food_orders where customer_phone = v_phone order by created_at desc limit 1),
    (select nullif(btrim(ordered_by_name), '') from food_orders where ordered_by_phone = v_phone order by created_at desc limit 1),
    '');
  insert into customers (phone, name) values (v_phone, left(v_name, 60)) on conflict (phone) do nothing;
  select id into v_id from customers where phone = v_phone;
  return v_id;
end
$$;
revoke execute on function public.admin_ensure_customer(text, text) from public, anon;
grant execute on function public.admin_ensure_customer(text, text) to authenticated;

notify pgrst, 'reload schema';
