-- 126: A photo at the door for food orders too (grocery has had one since 007). The iPhone Partner app takes it
-- before "Complete order" and saves it here; the photo itself is in the private "deliveries" bucket (folder food/).
-- Not checked inside partner_food_step, so older Partner apps that don't send a photo still work.
alter table public.food_orders add column if not exists delivery_photo text not null default '';
-- Since 074 every food_orders column must be granted one by one (select * is not allowed).
grant select (delivery_photo) on public.food_orders to anon, authenticated;

create or replace function public.partner_food_photo(p_order_id uuid, p_photo text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(btrim(p_photo), '') = '' then raise exception 'Take a photo at the door first.'; end if;
  perform rider_may('food', p_order_id);
  update food_orders set delivery_photo = btrim(p_photo) where id = p_order_id;
end
$$;
revoke all on function public.partner_food_photo(uuid, text) from public, anon;
grant execute on function public.partner_food_photo(uuid, text) to authenticated;
notify pgrst, 'reload schema';
