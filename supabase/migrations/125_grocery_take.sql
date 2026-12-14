-- 125: "Accept" for a grocery order in the iPhone Partner app. Grocery orders have no take step since 056
-- (the first rider who acts on an open order gets it, through check_my_order); this gives the app's Accept
-- button the same thing in one call. Two riders at once: one wins, the other is told who has it.
create or replace function public.partner_grocery_take(p_order_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_rider() and not is_admin() then raise exception 'Delivery partners only.'; end if;
  perform check_my_order(p_order_id);
  perform ops_log('rider', auth.uid(), 'took', 'grocery', p_order_id, '');
end
$$;
revoke all on function public.partner_grocery_take(uuid) from public, anon;
grant execute on function public.partner_grocery_take(uuid) to authenticated;
notify pgrst, 'reload schema';
