-- 087: carts from the Android and iPhone apps too. The apps now save the logged-in customer's cart like the website
-- does, so Admin → Carts shows every cart left without ordering, with where it was filled (Website, Android, iPhone).
-- Run once in Supabase → SQL Editor, after 086. Safe to run again; nothing is deleted.

alter table public.carts add column if not exists source text not null default 'web';
alter table public.carts drop constraint if exists carts_source_check;
alter table public.carts add constraint carts_source_check check (source in ('web', 'android', 'ios'));

-- One function for all: the website calls it without p_source (= 'web'), the apps with 'android' / 'ios'.
drop function if exists public.save_my_cart(text, text, jsonb);
create or replace function public.save_my_cart(p_phone text, p_name text, p_items jsonb, p_source text default 'web')
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_items jsonb;
  v_source text := case when p_source in ('android', 'ios') then p_source else 'web' end;
begin
  if coalesce(p_phone, '') !~ '^[0-9]{10}$' or not owns_phone(p_phone) then return; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', x.e->>'id', 'qty', least(greatest((x.e->>'qty')::int, 1), 99))), '[]'::jsonb)
  into v_items
  from (select t.e from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end) as t(e) limit 60) x
  where (x.e->>'id') ~ '^[0-9a-fA-F-]{36}$' and (x.e->>'qty') ~ '^[0-9]{1,3}$';
  if jsonb_array_length(v_items) = 0 then
    delete from carts where phone = p_phone;
    return;
  end if;
  insert into carts (phone, user_id, name, items, source, updated_at)
  values (p_phone, auth.uid(), left(coalesce(trim(p_name), ''), 60), v_items, v_source, now())
  on conflict (phone) do update set
    user_id = excluded.user_id,
    name = case when excluded.name <> '' then excluded.name else carts.name end,
    items = excluded.items,
    source = excluded.source,
    updated_at = case when carts.items = excluded.items then carts.updated_at else now() end;
end
$$;
revoke all on function public.save_my_cart(text, text, jsonb, text) from public, anon;
grant execute on function public.save_my_cart(text, text, jsonb, text) to authenticated;

notify pgrst, 'reload schema';

select source, count(*) from public.carts group by source;
