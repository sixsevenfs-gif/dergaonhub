-- 117: dish requests from the Jholzo Restaurant app (phase 2).
-- A restaurant never changes its menu prices or dishes directly. In the app it asks: add a new dish, change a dish
-- (name, price, Half/Full, photo, description, packing), or remove a dish. The owner sees each request in
-- Admin → Food → Requests (before → after, with the photo), can fix it, and taps Approve or Not approved with a note.
-- Approving writes the dish into food_menu_items, so the customer price follows the restaurant's deal (markup) as
-- for every other dish. Price rule (owner, 2026-12-08): the dish price is the restaurant's "price for Jholzo" (what
-- it gets); customers pay that + the markup. The restaurant may also write its counter price: kept on the request
-- only, for the owner to compare (never shown to customers, never written to the menu).
-- Photos: the app uploads to the public "food" bucket under requests/<restaurant id>/…; nothing else is writable.
-- Telegram: each new request sends the owner a note (deploy telegram-notify again after this).
-- Run once in Supabase → SQL Editor, after 116. Safe to run again; nothing is deleted.

create table if not exists public.food_menu_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  restaurant_id uuid not null references public.food_restaurants on delete cascade,
  menu_item_id uuid references public.food_menu_items on delete set null,   -- empty for a new dish
  kind text not null check (kind in ('new', 'change', 'remove')),
  -- {name, section, diet, description, price, counter_price, shop_price, variants: [{label, price, shop}], packing_fee, photo}
  payload jsonb not null default '{}'::jsonb,
  before jsonb,                                  -- the dish as it was when asked (change / remove)
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  note text not null default '',                 -- the owner's note back to the restaurant
  asked_by uuid,
  asked_phone text not null default '',
  decided_at timestamptz,
  decided_by uuid,
  tg_sent boolean not null default false
);
create index if not exists food_menu_requests_restaurant on public.food_menu_requests (restaurant_id, created_at desc);
create index if not exists food_menu_requests_pending on public.food_menu_requests (created_at) where status = 'pending';
alter table public.food_menu_requests enable row level security;
-- No policies: read and changed only through the functions below.
revoke all on public.food_menu_requests from anon, authenticated;

/* ---------- checking a request ---------- */

-- Cleans what the app sent: only known fields, trimmed, numbers as numbers. Raises a plain message when something
-- needed is missing. p_kind 'change' allows any subset of fields; 'new' needs a name, a section and a price.
create or replace function public.food_request_clean(p_restaurant uuid, p_kind text, p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  o jsonb := '{}'::jsonb;
  v jsonb;
  vs jsonb := '[]'::jsonb;
  n numeric;
  t text;
begin
  p := coalesce(p, '{}'::jsonb);
  if p ? 'name' then
    t := left(btrim(coalesce(p ->> 'name', '')), 80);
    if t = '' then raise exception 'Write the dish name.'; end if;
    o := o || jsonb_build_object('name', t);
  end if;
  if p ? 'section' then o := o || jsonb_build_object('section', left(btrim(coalesce(p ->> 'section', '')), 40)); end if;
  if p ? 'description' then o := o || jsonb_build_object('description', left(btrim(coalesce(p ->> 'description', '')), 300)); end if;
  if p ? 'diet' then
    t := coalesce(p ->> 'diet', '');
    if t not in ('', 'veg', 'nonveg', 'egg') then raise exception 'Choose veg, non-veg or egg.'; end if;
    o := o || jsonb_build_object('diet', t);
  end if;
  if p ? 'price' then
    if jsonb_typeof(p -> 'price') = 'null' or coalesce(p ->> 'price', '') = '' then
      o := o || jsonb_build_object('price', null);
    else
      begin n := (p ->> 'price')::numeric; exception when others then raise exception 'Write the price in rupees.'; end;
      if n <= 0 or n > 20000 then raise exception 'Write the price in rupees.'; end if;
      o := o || jsonb_build_object('price', round(n, 2));
    end if;
  end if;
  if p ? 'shop_price' then
    if jsonb_typeof(p -> 'shop_price') = 'null' or coalesce(p ->> 'shop_price', '') = '' then
      o := o || jsonb_build_object('shop_price', null);
    else
      begin n := (p ->> 'shop_price')::numeric; exception when others then raise exception 'Write the price for Jholzo in rupees.'; end;
      if n <= 0 or n > 20000 then raise exception 'Write the price for Jholzo in rupees.'; end if;
      o := o || jsonb_build_object('shop_price', round(n, 2));
    end if;
  end if;
  if p ? 'counter_price' then
    if jsonb_typeof(p -> 'counter_price') = 'null' or coalesce(p ->> 'counter_price', '') = '' then
      o := o || jsonb_build_object('counter_price', null);
    else
      begin n := (p ->> 'counter_price')::numeric; exception when others then raise exception 'Write the counter price in rupees.'; end;
      if n <= 0 or n > 20000 then raise exception 'Write the counter price in rupees.'; end if;
      o := o || jsonb_build_object('counter_price', round(n, 2));
    end if;
  end if;
  if p ? 'packing_fee' then
    if jsonb_typeof(p -> 'packing_fee') = 'null' or coalesce(p ->> 'packing_fee', '') = '' then
      o := o || jsonb_build_object('packing_fee', null);
    else
      begin n := (p ->> 'packing_fee')::numeric; exception when others then raise exception 'Write the packing charge in rupees.'; end;
      if n < 0 or n > 200 then raise exception 'Write the packing charge in rupees.'; end if;
      o := o || jsonb_build_object('packing_fee', round(n, 2));
    end if;
  end if;
  if p ? 'variants' then
    if jsonb_typeof(p -> 'variants') <> 'array' then raise exception 'Sizes are not right. Please try again.'; end if;
    if jsonb_array_length(p -> 'variants') > 6 then raise exception 'Up to 6 sizes.'; end if;
    for v in select * from jsonb_array_elements(p -> 'variants') loop
      t := left(btrim(coalesce(v ->> 'label', '')), 20);
      begin n := (v ->> 'price')::numeric; exception when others then n := null; end;
      if t = '' or n is null or n <= 0 or n > 20000 then raise exception 'Each size needs a name (like Half) and a price.'; end if;
      if coalesce(v ->> 'shop', '') ~ '^[0-9]+(\.[0-9]+)?$' and (v ->> 'shop')::numeric > 0 then
        vs := vs || jsonb_build_array(jsonb_build_object('label', t, 'price', round(n, 2), 'shop', round((v ->> 'shop')::numeric, 2)));
      else
        vs := vs || jsonb_build_array(jsonb_build_object('label', t, 'price', round(n, 2)));
      end if;
    end loop;
    o := o || jsonb_build_object('variants', vs);
  end if;
  if p ? 'photo' then
    t := btrim(coalesce(p ->> 'photo', ''));
    -- Only a photo this restaurant uploaded for a request (or none).
    if t <> '' and t !~ ('^requests/' || p_restaurant::text || '/[A-Za-z0-9._-]+$') then
      raise exception 'Please add the photo again.';
    end if;
    o := o || jsonb_build_object('photo', t);
  end if;

  if p_kind = 'new' then
    if coalesce(o ->> 'name', '') = '' then raise exception 'Write the dish name.'; end if;
    if coalesce(o ->> 'section', '') = '' then raise exception 'Choose or write a menu section (like Rice or Momos).'; end if;
    if o -> 'price' is null or jsonb_typeof(o -> 'price') = 'null' then
      if coalesce(jsonb_array_length(o -> 'variants'), 0) = 0 then raise exception 'Write the price.'; end if;
    end if;
  end if;
  return o;
end
$$;
revoke all on function public.food_request_clean(uuid, text, jsonb) from public, anon, authenticated;

create or replace function public.food_dish_json(m food_menu_items) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('name', m.name, 'section', m.section, 'diet', m.diet, 'description', m.description,
    'price', m.price, 'shop_price', m.shop_price, 'variants', m.variants, 'packing_fee', m.packing_fee, 'photo', m.photo)
$$;
revoke all on function public.food_dish_json(food_menu_items) from public, anon, authenticated;

/* ---------- the restaurant ---------- */

-- p_dish empty + p_kind 'new': a new dish. p_dish set: 'change' (only the fields that change) or 'remove'.
-- A second change request for the same dish while one is pending replaces the pending one.
create or replace function public.restaurant_request_dish(p_kind text, p_payload jsonb, p_dish uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
  m food_menu_items;
  v_clean jsonb;
  v_req uuid;
  v_phone text;
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  if p_kind not in ('new', 'change', 'remove') then raise exception 'Please update the app and try again.'; end if;
  if p_kind = 'new' then
    if p_dish is not null then raise exception 'Please update the app and try again.'; end if;
  else
    select * into m from food_menu_items where id = p_dish and restaurant_id = v_id;
    if not found then raise exception 'This dish is not on your menu any more.'; end if;
  end if;
  if (select count(*) from food_menu_requests where restaurant_id = v_id and status = 'pending') >= 40 then
    raise exception 'You have many requests waiting. Jholzo will check them first; call Jholzo if it is urgent.';
  end if;

  v_clean := case when p_kind = 'remove' then '{}'::jsonb else food_request_clean(v_id, p_kind, p_payload) end;
  if p_kind = 'change' then
    -- Keep only what really changes.
    select coalesce(jsonb_object_agg(k, v_clean -> k), '{}'::jsonb) into v_clean
    from jsonb_object_keys(v_clean) k
    where (v_clean -> k) is distinct from (food_dish_json(m) -> k)
      and not (k = 'photo' and coalesce(v_clean ->> k, '') = '')
      and k <> 'counter_price';
    if v_clean = '{}'::jsonb then raise exception 'Nothing is changed.'; end if;
    -- The counter price rides along only for the owner to compare.
    if (p_payload ->> 'counter_price') ~ '^[0-9]+(\.[0-9]+)?$' then
      v_clean := v_clean || jsonb_build_object('counter_price', round((p_payload ->> 'counter_price')::numeric, 2));
    end if;
  end if;
  select phone into v_phone from restaurant_logins where user_id = auth.uid() and active limit 1;

  if p_kind <> 'new' then
    select id into v_req from food_menu_requests
    where restaurant_id = v_id and menu_item_id = p_dish and status = 'pending' and kind = p_kind
    order by created_at desc limit 1;
  end if;
  if v_req is not null then
    update food_menu_requests set payload = v_clean, before = food_dish_json(m), updated_at = now(),
      asked_by = auth.uid(), asked_phone = coalesce(v_phone, '')
    where id = v_req;
  else
    insert into food_menu_requests (restaurant_id, menu_item_id, kind, payload, before, asked_by, asked_phone)
    values (v_id, p_dish, p_kind, v_clean, case when p_kind = 'new' then null else food_dish_json(m) end, auth.uid(), coalesce(v_phone, ''))
    returning id into v_req;
    begin
      perform net.http_post(
        url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/telegram-notify',
        body := jsonb_build_object('kind', 'food_request', 'request_id', v_req),
        headers := '{"Content-Type": "application/json"}'::jsonb);
    exception when undefined_function or invalid_schema_name then null;
    end;
  end if;
  return v_req;
end
$$;

create or replace function public.restaurant_my_requests() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'created_at', q.created_at, 'kind', q.kind,
            'dish_id', q.menu_item_id, 'dish', coalesce(q.payload ->> 'name', q.before ->> 'name', ''),
            'payload', q.payload, 'before', q.before, 'status', q.status, 'note', q.note, 'decided_at', q.decided_at)
            order by q.created_at desc), '[]')
          from (select * from food_menu_requests where restaurant_id = v_id order by created_at desc limit 60) q);
end
$$;

create or replace function public.restaurant_withdraw_request(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  update food_menu_requests set status = 'withdrawn', updated_at = now()
  where id = p_id and restaurant_id = v_id and status = 'pending';
  if not found then raise exception 'Jholzo has already checked this request.'; end if;
end
$$;

revoke all on function public.restaurant_request_dish(text, jsonb, uuid), public.restaurant_my_requests(),
  public.restaurant_withdraw_request(uuid) from public, anon;
grant execute on function public.restaurant_request_dish(text, jsonb, uuid), public.restaurant_my_requests(),
  public.restaurant_withdraw_request(uuid) to authenticated;

-- Photos for requests: a restaurant login may add files only under requests/<its restaurant id>/ in "food".
drop policy if exists "restaurant request photos add" on storage.objects;
create policy "restaurant request photos add" on storage.objects for insert to authenticated
  with check (bucket_id = 'food' and (storage.foldername(name))[1] = 'requests'
              and (storage.foldername(name))[2] = my_restaurant_id()::text);
drop policy if exists "restaurant request photos read" on storage.objects;
create policy "restaurant request photos read" on storage.objects for select to authenticated
  using (bucket_id = 'food' and (storage.foldername(name))[1] = 'requests'
         and (storage.foldername(name))[2] = my_restaurant_id()::text);
drop policy if exists "restaurant request photos change" on storage.objects;
create policy "restaurant request photos change" on storage.objects for update to authenticated
  using (bucket_id = 'food' and (storage.foldername(name))[1] = 'requests'
         and (storage.foldername(name))[2] = my_restaurant_id()::text)
  with check (bucket_id = 'food' and (storage.foldername(name))[1] = 'requests'
              and (storage.foldername(name))[2] = my_restaurant_id()::text);

-- The menu in the app also shows the dish's "price for Jholzo" (shop price, update 088), so a change form starts from it.
create or replace function public.restaurant_menu() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_id uuid := my_restaurant_id();
begin
  if v_id is null then raise exception 'Restaurant logins only.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'section', m.section, 'name', m.name, 'diet', m.diet,
            'description', m.description, 'price', m.price, 'shop_price', m.shop_price, 'variants', m.variants, 'photo', m.photo,
            'available', m.available, 'available_again_at', m.available_again_at, 'packing_fee', m.packing_fee,
            'pending_request', exists (select 1 from food_menu_requests q where q.menu_item_id = m.id and q.status = 'pending'))
            order by m.section, m.sort, m.name), '[]')
          from food_menu_items m where m.restaurant_id = v_id);
end
$$;

/* ---------- the owner ---------- */

create or replace function public.admin_food_requests(p_status text default 'pending') returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_desk() then raise exception 'Team only.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'created_at', q.created_at, 'kind', q.kind,
            'restaurant_id', q.restaurant_id, 'restaurant', btrim(r.name), 'deal_type', r.deal_type, 'deal_value', r.deal_value,
            'dish_id', q.menu_item_id, 'payload', q.payload, 'before', q.before,
            'now', case when m.id is not null then food_dish_json(m) end,
            'status', q.status, 'note', q.note, 'asked_phone', q.asked_phone, 'decided_at', q.decided_at)
            order by case when q.status = 'pending' then q.created_at end asc nulls last, q.decided_at desc nulls last), '[]')
          from food_menu_requests q
          join food_restaurants r on r.id = q.restaurant_id
          left join food_menu_items m on m.id = q.menu_item_id
          where case coalesce(p_status, 'pending')
                  when 'pending' then q.status = 'pending'
                  when 'all' then q.created_at > now() - interval '60 days'
                  else q.status = p_status and q.created_at > now() - interval '60 days' end);
end
$$;

create or replace function public.admin_food_requests_waiting() returns int
language sql stable security definer set search_path = public as $$
  select case when is_desk() then (select count(*)::int from food_menu_requests where status = 'pending') else 0 end
$$;

-- Approve (with the owner's fixes in p_edit, same fields as the request) or refuse, with a note for the restaurant.
create or replace function public.admin_decide_food_request(p_id uuid, p_approve boolean, p_note text default '',
  p_edit jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  q food_menu_requests;
  m food_menu_items;
  p jsonb;
  v_dish uuid;
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  select * into q from food_menu_requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if q.status <> 'pending' then raise exception 'This request is already %.', q.status; end if;

  if not coalesce(p_approve, false) then
    update food_menu_requests set status = 'rejected', note = left(btrim(coalesce(p_note, '')), 300),
      decided_at = now(), decided_by = auth.uid(), updated_at = now() where id = q.id;
    return jsonb_build_object('status', 'rejected');
  end if;

  p := q.payload;
  if p_edit is not null and q.kind <> 'remove' then
    -- The owner's fixes may use any photo already in the food bucket (the desk's own photos too).
    p := p || food_request_clean(q.restaurant_id, 'change', p_edit - 'photo');
    if p_edit ? 'photo' then p := p || jsonb_build_object('photo', btrim(coalesce(p_edit ->> 'photo', ''))); end if;
  end if;

  if q.kind = 'new' then
    p := food_request_clean(q.restaurant_id, 'new', p - 'photo') || jsonb_build_object('photo', coalesce(p ->> 'photo', ''));
    insert into food_menu_items (restaurant_id, section, name, description, diet, price, shop_price, variants, photo, packing_fee, available, sort)
    values (q.restaurant_id, p ->> 'section', p ->> 'name', coalesce(p ->> 'description', ''), coalesce(p ->> 'diet', ''),
      (p ->> 'price')::numeric, (p ->> 'shop_price')::numeric, coalesce(p -> 'variants', '[]'::jsonb), coalesce(p ->> 'photo', ''),
      (p ->> 'packing_fee')::numeric, true,
      coalesce((select max(sort) + 1 from food_menu_items where restaurant_id = q.restaurant_id and section = p ->> 'section'), 0))
    returning id into v_dish;
  else
    select * into m from food_menu_items where id = q.menu_item_id and restaurant_id = q.restaurant_id for update;
    if not found then raise exception 'This dish was removed from the menu already.'; end if;
    v_dish := m.id;
    if q.kind = 'remove' then
      delete from food_menu_items where id = m.id;
    else
      update food_menu_items set
        name = case when p ? 'name' then p ->> 'name' else name end,
        section = case when p ? 'section' then p ->> 'section' else section end,
        description = case when p ? 'description' then coalesce(p ->> 'description', '') else description end,
        diet = case when p ? 'diet' then coalesce(p ->> 'diet', '') else diet end,
        price = case when p ? 'price' then (p ->> 'price')::numeric else price end,
        shop_price = case when p ? 'shop_price' then (p ->> 'shop_price')::numeric else shop_price end,
        variants = case when p ? 'variants' then coalesce(p -> 'variants', '[]'::jsonb) else variants end,
        photo = case when p ? 'photo' and coalesce(p ->> 'photo', '') <> '' then p ->> 'photo' else photo end,
        packing_fee = case when p ? 'packing_fee' then (p ->> 'packing_fee')::numeric else packing_fee end
      where id = m.id;
      select * into m from food_menu_items where id = m.id;
      if m.price is null and jsonb_array_length(m.variants) = 0 then raise exception 'The dish needs a price or sizes.'; end if;
    end if;
  end if;

  update food_menu_requests set status = 'approved', payload = p, note = left(btrim(coalesce(p_note, '')), 300),
    menu_item_id = case when q.kind = 'remove' then null else v_dish end,
    decided_at = now(), decided_by = auth.uid(), updated_at = now()
  where id = q.id;
  return jsonb_build_object('status', 'approved', 'dish_id', case when q.kind = 'remove' then null else v_dish end);
end
$$;

revoke all on function public.admin_food_requests(text), public.admin_food_requests_waiting(),
  public.admin_decide_food_request(uuid, boolean, text, jsonb) from public, anon;
grant execute on function public.admin_food_requests(text), public.admin_food_requests_waiting(),
  public.admin_decide_food_request(uuid, boolean, text, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- Check: the table and 6 functions.
select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'food_menu_requests') as tables,
       (select count(*) from pg_proc where proname in ('restaurant_request_dish', 'restaurant_my_requests', 'restaurant_withdraw_request',
          'admin_food_requests', 'admin_food_requests_waiting', 'admin_decide_food_request')) as functions;
