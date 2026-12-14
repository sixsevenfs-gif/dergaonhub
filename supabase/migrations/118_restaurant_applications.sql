-- 118: new restaurants join Jholzo from the Jholzo Restaurant app (phase 3).
-- A restaurant owner installs the app, taps "Join Jholzo as a new restaurant", verifies their phone with an OTP
-- (phone-otp action 'restaurant_apply_login' makes a login that can only fill its own application) and fills it in
-- steps: details, map pin, timings, papers (FSSAI photo, GST, UPI), photos, menu, and the agreement ("I have read
-- and agree"). Submitting sends the owner a Telegram note. Admin → Food → Applications shows everything; Approve (with
-- the deal, e.g. markup 15%) makes the restaurant (status Agreed, not visible to customers), its dishes, its papers
-- and its app login in one step. The same phone then opens the normal Orders screen; the owner checks the shop and
-- turns it Live in the Food Desk.
-- Photos go to the public "food" bucket and papers to the private "food-docs" bucket, under applications/<login>/.
-- Run once in Supabase → SQL Editor, after 117. Then deploy phone-otp and telegram-notify. Safe to run again.

create table if not exists public.restaurant_applications (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  user_id uuid unique references auth.users on delete set null,
  phone text not null unique check (phone ~ '^[6-9][0-9]{9}$'),
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'rejected')),
  name text not null default '',
  owner_name text not null default '',
  whatsapp text not null default '',
  address text not null default '',
  area text not null default '',
  lat double precision,
  lng double precision,
  cuisines text[] not null default '{}',
  food_type text not null default '' check (food_type in ('', 'veg', 'nonveg', 'both')),
  opens_at text not null default '',
  closes_at text not null default '',
  closed_on text not null default '',
  prep_minutes int check (prep_minutes between 5 and 120),
  packing_fee numeric(10,2) check (packing_fee >= 0 and packing_fee <= 100),
  fssai_number text not null default '',
  fssai_expiry date,
  gst_number text not null default '',
  upi_id text not null default '',
  pay_when text not null default '' check (pay_when in ('', 'pickup', 'daily', 'weekly')),
  papers jsonb not null default '[]'::jsonb,     -- [{kind: fssai|gst|upi|menu|shop|other, path}] in food-docs
  photos text[] not null default '{}',           -- shop / best dish photos in food
  menu jsonb not null default '[]'::jsonb,       -- [{section, name, diet, price (for Jholzo), counter_price, variants, description, photo}]
  agreement_version text not null default '',
  agreed_at timestamptz,
  submitted_at timestamptz,
  note text not null default '',                 -- the owner's note back (why not approved, what to fix)
  decided_at timestamptz,
  decided_by uuid,
  restaurant_id uuid references public.food_restaurants on delete set null,
  tg_sent_at timestamptz
);
create index if not exists restaurant_applications_status on public.restaurant_applications (status, submitted_at);
alter table public.restaurant_applications enable row level security;
-- No policies: read and changed only through the functions below.
revoke all on public.restaurant_applications from anon, authenticated;

create or replace function public.my_application_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from restaurant_applications where auth.uid() is not null and user_id = auth.uid() limit 1
$$;
grant execute on function public.my_application_id() to authenticated;

-- phone-otp (server key) makes the application row when an OTP-verified number starts one.
create or replace function public.restaurant_application_start(p_phone text, p_user uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v uuid;
begin
  if p_phone !~ '^[6-9][0-9]{9}$' then raise exception 'Enter a valid 10-digit mobile number.'; end if;
  insert into restaurant_applications (phone, user_id, whatsapp) values (p_phone, p_user, p_phone)
  on conflict (phone) do update set user_id = excluded.user_id, updated_at = now()
  returning id into v;
  return v;
end
$$;
revoke all on function public.restaurant_application_start(text, uuid) from public, anon, authenticated;
grant execute on function public.restaurant_application_start(text, uuid) to service_role;

/* ---------- the applicant ---------- */

create or replace function public.application_json(a restaurant_applications) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', a.id, 'phone', a.phone, 'status', a.status, 'name', a.name, 'owner_name', a.owner_name,
    'whatsapp', a.whatsapp, 'address', a.address, 'area', a.area, 'lat', a.lat, 'lng', a.lng, 'cuisines', to_jsonb(a.cuisines),
    'food_type', a.food_type, 'opens_at', a.opens_at, 'closes_at', a.closes_at, 'closed_on', a.closed_on,
    'prep_minutes', a.prep_minutes, 'packing_fee', a.packing_fee, 'fssai_number', a.fssai_number, 'fssai_expiry', a.fssai_expiry,
    'gst_number', a.gst_number, 'upi_id', a.upi_id, 'pay_when', a.pay_when, 'papers', a.papers, 'photos', to_jsonb(a.photos),
    'menu', a.menu, 'agreement_version', a.agreement_version, 'agreed_at', a.agreed_at, 'submitted_at', a.submitted_at,
    'note', a.note, 'decided_at', a.decided_at, 'created_at', a.created_at, 'updated_at', a.updated_at)
$$;
revoke all on function public.application_json(restaurant_applications) from public, anon, authenticated;

create or replace function public.restaurant_my_application() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  a restaurant_applications;
begin
  select * into a from restaurant_applications where id = my_application_id();
  if not found then return null; end if;
  return application_json(a) || jsonb_build_object('is_restaurant', is_restaurant());
end
$$;

-- Saves the fields the app sends (any subset). p_submit: check everything and send it to Jholzo.
create or replace function public.restaurant_save_application(p jsonb, p_submit boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a restaurant_applications;
  v_dir text := 'applications/' || auth.uid()::text || '/';
  x jsonb;
  t text;
  n numeric;
  v_menu jsonb := '[]'::jsonb;
  v_papers jsonb := '[]'::jsonb;
  v_first boolean;
begin
  select * into a from restaurant_applications where id = my_application_id() for update;
  if not found then raise exception 'Please verify your phone number again.'; end if;
  if a.status = 'approved' then raise exception 'Your restaurant is already approved. Close and open the app.'; end if;
  p := coalesce(p, '{}'::jsonb);

  if p ? 'name' then a.name := left(btrim(coalesce(p ->> 'name', '')), 80); end if;
  if p ? 'owner_name' then a.owner_name := left(btrim(coalesce(p ->> 'owner_name', '')), 60); end if;
  if p ? 'whatsapp' then
    t := right(regexp_replace(coalesce(p ->> 'whatsapp', ''), '\D', '', 'g'), 10);
    if t <> '' and t !~ '^[6-9][0-9]{9}$' then raise exception 'Enter a valid 10-digit WhatsApp number.'; end if;
    a.whatsapp := t;
  end if;
  if p ? 'address' then a.address := left(btrim(coalesce(p ->> 'address', '')), 200); end if;
  if p ? 'area' then a.area := left(btrim(coalesce(p ->> 'area', '')), 60); end if;
  if p ? 'lat' or p ? 'lng' then
    if jsonb_typeof(p -> 'lat') = 'number' and jsonb_typeof(p -> 'lng') = 'number'
       and (p ->> 'lat')::float8 between 6 and 37 and (p ->> 'lng')::float8 between 68 and 98 then
      a.lat := (p ->> 'lat')::float8; a.lng := (p ->> 'lng')::float8;
    else
      a.lat := null; a.lng := null;
    end if;
  end if;
  if p ? 'cuisines' then
    a.cuisines := coalesce((select array_agg(left(btrim(c), 30)) from jsonb_array_elements_text(
      case when jsonb_typeof(p -> 'cuisines') = 'array' then p -> 'cuisines' else '[]'::jsonb end) c where btrim(c) <> ''), '{}');
  end if;
  if p ? 'food_type' then
    t := coalesce(p ->> 'food_type', '');
    if t not in ('', 'veg', 'nonveg', 'both') then raise exception 'Choose veg only, or veg and non-veg.'; end if;
    a.food_type := t;
  end if;
  if p ? 'opens_at' then a.opens_at := left(btrim(coalesce(p ->> 'opens_at', '')), 5); end if;
  if p ? 'closes_at' then a.closes_at := left(btrim(coalesce(p ->> 'closes_at', '')), 5); end if;
  if p ? 'closed_on' then a.closed_on := left(btrim(coalesce(p ->> 'closed_on', '')), 30); end if;
  if p ? 'prep_minutes' then
    a.prep_minutes := case when coalesce(p ->> 'prep_minutes', '') ~ '^[0-9]{1,3}$' then (p ->> 'prep_minutes')::int end;
    if a.prep_minutes is not null and (a.prep_minutes < 5 or a.prep_minutes > 120) then raise exception 'Food ready time: 5 to 120 minutes.'; end if;
  end if;
  if p ? 'packing_fee' then
    a.packing_fee := case when coalesce(p ->> 'packing_fee', '') ~ '^[0-9]+(\.[0-9]+)?$' then (p ->> 'packing_fee')::numeric end;
    if a.packing_fee > 100 then raise exception 'Packing charge: up to ₹100.'; end if;
  end if;
  if p ? 'fssai_number' then
    a.fssai_number := regexp_replace(coalesce(p ->> 'fssai_number', ''), '\s', '', 'g');
    if a.fssai_number <> '' and a.fssai_number !~ '^[0-9]{14}$' then raise exception 'The FSSAI number has 14 digits.'; end if;
  end if;
  if p ? 'fssai_expiry' then
    begin a.fssai_expiry := nullif(p ->> 'fssai_expiry', '')::date; exception when others then raise exception 'Choose the FSSAI valid-till date.'; end;
  end if;
  if p ? 'gst_number' then
    a.gst_number := upper(regexp_replace(coalesce(p ->> 'gst_number', ''), '\s', '', 'g'));
    if a.gst_number <> '' and a.gst_number !~ '^[0-9]{2}[A-Z0-9]{13}$' then raise exception 'The GST number has 15 letters and digits.'; end if;
  end if;
  if p ? 'upi_id' then
    a.upi_id := lower(btrim(coalesce(p ->> 'upi_id', '')));
    if a.upi_id <> '' and a.upi_id !~ '^[a-z0-9._-]{2,}@[a-z0-9.-]{2,}$' then raise exception 'Check the UPI ID (like name@okaxis).'; end if;
  end if;
  if p ? 'pay_when' then
    t := coalesce(p ->> 'pay_when', '');
    if t not in ('', 'pickup', 'daily', 'weekly') then raise exception 'Choose when you want to be paid.'; end if;
    a.pay_when := t;
  end if;
  if p ? 'papers' then
    for x in select * from jsonb_array_elements(case when jsonb_typeof(p -> 'papers') = 'array' then p -> 'papers' else '[]'::jsonb end) loop
      if coalesce(x ->> 'kind', '') not in ('fssai', 'gst', 'upi', 'menu', 'shop', 'other') then continue; end if;
      if coalesce(x ->> 'path', '') !~ ('^' || v_dir || '[A-Za-z0-9._-]+$') then raise exception 'Please add the paper photo again.'; end if;
      v_papers := v_papers || jsonb_build_array(jsonb_build_object('kind', x ->> 'kind', 'path', x ->> 'path'));
    end loop;
    if jsonb_array_length(v_papers) > 20 then raise exception 'Up to 20 paper photos.'; end if;
    a.papers := v_papers;
  end if;
  if p ? 'photos' then
    a.photos := coalesce((select array_agg(ph) from jsonb_array_elements_text(
      case when jsonb_typeof(p -> 'photos') = 'array' then p -> 'photos' else '[]'::jsonb end) ph), '{}');
    if exists (select 1 from unnest(a.photos) ph where ph !~ ('^' || v_dir || '[A-Za-z0-9._-]+$')) then raise exception 'Please add the photos again.'; end if;
    if cardinality(a.photos) > 6 then raise exception 'Up to 6 photos.'; end if;
  end if;
  if p ? 'menu' then
    for x in select * from jsonb_array_elements(case when jsonb_typeof(p -> 'menu') = 'array' then p -> 'menu' else '[]'::jsonb end) loop
      -- Each dish is checked like a dish request (update 117); its photo must be in this login's folder.
      if coalesce(x ->> 'photo', '') <> '' and (x ->> 'photo') !~ ('^' || v_dir || '[A-Za-z0-9._-]+$') then
        raise exception 'Please add the photo of % again.', coalesce(x ->> 'name', 'a dish');
      end if;
      v_menu := v_menu || jsonb_build_array(
        food_request_clean(gen_random_uuid(), 'new', jsonb_build_object('name', x -> 'name', 'section', coalesce(x -> 'section', '"Dishes"'::jsonb),
          'diet', coalesce(x -> 'diet', '""'::jsonb), 'description', coalesce(x -> 'description', '""'::jsonb),
          'price', x -> 'price', 'counter_price', x -> 'counter_price', 'shop_price', x -> 'shop_price',
          'variants', coalesce(x -> 'variants', '[]'::jsonb)))
        || jsonb_build_object('photo', coalesce(x ->> 'photo', '')));
    end loop;
    if jsonb_array_length(v_menu) > 300 then raise exception 'Up to 300 dishes. Send the rest to Jholzo on WhatsApp.'; end if;
    a.menu := v_menu;
  end if;
  if p ? 'agreed' then
    if coalesce((p ->> 'agreed')::boolean, false) then
      a.agreed_at := coalesce(a.agreed_at, now());
      a.agreement_version := left(coalesce(p ->> 'agreement_version', ''), 20);
    else
      a.agreed_at := null; a.agreement_version := '';
    end if;
  end if;

  if p_submit then
    if a.name = '' then raise exception 'Write the restaurant name.'; end if;
    if a.owner_name = '' then raise exception 'Write the owner''s name.'; end if;
    if a.address = '' then raise exception 'Write the address.'; end if;
    if a.lat is null then raise exception 'Put your restaurant on the map.'; end if;
    if a.opens_at = '' or a.closes_at = '' then raise exception 'Choose your opening time and closing time.'; end if;
    if a.fssai_number = '' then raise exception 'Write your FSSAI licence or registration number.'; end if;
    if a.fssai_expiry is null or a.fssai_expiry < current_date then raise exception 'Choose the FSSAI valid-till date (it must not be over).'; end if;
    if not exists (select 1 from jsonb_array_elements(a.papers) e where e ->> 'kind' = 'fssai') then raise exception 'Add a photo of your FSSAI certificate.'; end if;
    if a.upi_id = '' then raise exception 'Write the UPI ID for your payments.'; end if;
    if jsonb_array_length(a.menu) < 3 and not exists (select 1 from jsonb_array_elements(a.papers) e where e ->> 'kind' = 'menu') then
      raise exception 'Add at least 3 dishes, or photos of your menu card.';
    end if;
    if a.agreed_at is null then raise exception 'Read the agreement and tick "I agree".'; end if;
    v_first := a.status <> 'submitted';
    a.status := 'submitted';
    a.submitted_at := now();
  end if;

  update restaurant_applications set name = a.name, owner_name = a.owner_name, whatsapp = a.whatsapp, address = a.address,
    area = a.area, lat = a.lat, lng = a.lng, cuisines = a.cuisines, food_type = a.food_type, opens_at = a.opens_at,
    closes_at = a.closes_at, closed_on = a.closed_on, prep_minutes = a.prep_minutes, packing_fee = a.packing_fee,
    fssai_number = a.fssai_number, fssai_expiry = a.fssai_expiry, gst_number = a.gst_number, upi_id = a.upi_id,
    pay_when = a.pay_when, papers = a.papers, photos = a.photos, menu = a.menu, agreement_version = a.agreement_version,
    agreed_at = a.agreed_at, status = a.status, submitted_at = a.submitted_at, updated_at = now()
  where id = a.id;

  if p_submit and coalesce(v_first, false) then
    begin
      perform net.http_post(
        url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/telegram-notify',
        body := jsonb_build_object('kind', 'restaurant_application', 'application_id', a.id),
        headers := '{"Content-Type": "application/json"}'::jsonb);
    exception when undefined_function or invalid_schema_name then null;
    end;
  end if;
  return application_json(a);
end
$$;

revoke all on function public.restaurant_my_application(), public.restaurant_save_application(jsonb, boolean) from public, anon;
grant execute on function public.restaurant_my_application(), public.restaurant_save_application(jsonb, boolean) to authenticated;

-- Files for an application: only under applications/<own login>/, and only while the application exists.
drop policy if exists "restaurant application files add" on storage.objects;
create policy "restaurant application files add" on storage.objects for insert to authenticated
  with check (bucket_id in ('food', 'food-docs') and (storage.foldername(name))[1] = 'applications'
              and (storage.foldername(name))[2] = auth.uid()::text and my_application_id() is not null);
drop policy if exists "restaurant application files read" on storage.objects;
create policy "restaurant application files read" on storage.objects for select to authenticated
  using (bucket_id in ('food', 'food-docs') and (storage.foldername(name))[1] = 'applications'
         and (storage.foldername(name))[2] = auth.uid()::text and my_application_id() is not null);
drop policy if exists "restaurant application files change" on storage.objects;
create policy "restaurant application files change" on storage.objects for update to authenticated
  using (bucket_id in ('food', 'food-docs') and (storage.foldername(name))[1] = 'applications'
         and (storage.foldername(name))[2] = auth.uid()::text and my_application_id() is not null)
  with check (bucket_id in ('food', 'food-docs') and (storage.foldername(name))[1] = 'applications'
              and (storage.foldername(name))[2] = auth.uid()::text and my_application_id() is not null);

/* ---------- the owner ---------- */

create or replace function public.admin_restaurant_applications(p_status text default 'submitted') returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_desk() then raise exception 'Team only.'; end if;
  return (select coalesce(jsonb_agg(application_json(a) || jsonb_build_object('restaurant_id', a.restaurant_id)
            order by coalesce(a.submitted_at, a.updated_at) desc), '[]')
          from restaurant_applications a
          where case coalesce(p_status, 'submitted')
                  when 'all' then true
                  else a.status = p_status end);
end
$$;

create or replace function public.admin_restaurant_applications_waiting() returns int
language sql stable security definer set search_path = public as $$
  select case when is_desk() then (select count(*)::int from restaurant_applications where status = 'submitted') else 0 end
$$;

-- Approve: makes the restaurant (Agreed), its dishes, its papers and the applicant's login. Refuse: a note to fix.
create or replace function public.admin_decide_application(p_id uuid, p_approve boolean, p_note text default '',
  p_deal_type text default 'markup', p_deal_value numeric default 15) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a restaurant_applications;
  r_id uuid;
  d jsonb;
  i int := 0;
  v_other text;
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  select * into a from restaurant_applications where id = p_id for update;
  if not found then raise exception 'Application not found.'; end if;
  if a.status = 'approved' then raise exception 'This restaurant is already approved.'; end if;

  if not coalesce(p_approve, false) then
    if btrim(coalesce(p_note, '')) = '' then raise exception 'Write what the restaurant should fix (it shows in their app).'; end if;
    update restaurant_applications set status = 'rejected', note = left(btrim(p_note), 500), decided_at = now(),
      decided_by = auth.uid(), updated_at = now() where id = a.id;
    return jsonb_build_object('status', 'rejected');
  end if;

  if coalesce(p_deal_type, '') not in ('', 'markup', 'commission', 'monthly') then raise exception 'Choose the deal.'; end if;
  select btrim(r.name) into v_other from restaurant_logins l join food_restaurants r on r.id = l.restaurant_id where l.phone = a.phone;
  if v_other is not null then raise exception 'This number is already a login of %.', v_other; end if;

  insert into food_restaurants (status, name, owner_name, phone, whatsapp, address, area, lat, lng,
    maps_link, cuisines, food_type, opens_at, closes_at, closed_on, prep_minutes, packing_fee, deal_type, deal_value,
    pay_when, upi_id, fssai_number, fssai_expiry, gst_number, agreement_signed, cover_photo, cover_photos, notes)
  values ('agreed', a.name, a.owner_name, a.phone, a.whatsapp, a.address, a.area, a.lat, a.lng,
    case when a.lat is not null then 'https://maps.google.com/?q=' || a.lat || ',' || a.lng else '' end,
    a.cuisines, a.food_type, a.opens_at, a.closes_at, a.closed_on, a.prep_minutes, a.packing_fee,
    coalesce(p_deal_type, ''), p_deal_value, a.pay_when, a.upi_id, a.fssai_number, a.fssai_expiry, a.gst_number,
    a.agreed_at is not null, coalesce(a.photos[1], ''), a.photos,
    'Joined from the Jholzo Restaurant app on ' || to_char(coalesce(a.submitted_at, now()) at time zone 'Asia/Kolkata', 'DD Mon YYYY')
      || case when a.agreed_at is not null then '. Agreed to agreement ' || a.agreement_version || ' in the app on '
              || to_char(a.agreed_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH24:MI') || '.' else '.' end)
  returning id into r_id;

  for d in select * from jsonb_array_elements(a.menu) loop
    i := i + 1;
    insert into food_menu_items (restaurant_id, section, name, description, diet, price, shop_price, variants, photo, available, sort)
    values (r_id, coalesce(d ->> 'section', ''), d ->> 'name', coalesce(d ->> 'description', ''), coalesce(d ->> 'diet', ''),
      (d ->> 'price')::numeric, (d ->> 'shop_price')::numeric, coalesce(d -> 'variants', '[]'::jsonb), coalesce(d ->> 'photo', ''), true, i);
  end loop;
  insert into food_restaurant_files (restaurant_id, kind, path, note)
  select r_id, e ->> 'kind', e ->> 'path', 'From the app application' from jsonb_array_elements(a.papers) e;

  insert into restaurant_logins (restaurant_id, phone, name, user_id)
  values (r_id, a.phone, left(coalesce(nullif(a.owner_name, ''), 'Owner'), 60), a.user_id)
  on conflict (phone) do update set restaurant_id = excluded.restaurant_id, user_id = excluded.user_id, active = true;

  update restaurant_applications set status = 'approved', note = left(btrim(coalesce(p_note, '')), 500), decided_at = now(),
    decided_by = auth.uid(), restaurant_id = r_id, updated_at = now() where id = a.id;
  return jsonb_build_object('status', 'approved', 'restaurant_id', r_id, 'dishes', i);
end
$$;

revoke all on function public.admin_restaurant_applications(text), public.admin_restaurant_applications_waiting(),
  public.admin_decide_application(uuid, boolean, text, text, numeric) from public, anon;
grant execute on function public.admin_restaurant_applications(text), public.admin_restaurant_applications_waiting(),
  public.admin_decide_application(uuid, boolean, text, text, numeric) to authenticated;

notify pgrst, 'reload schema';

-- Check: the table and the functions.
select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'restaurant_applications') as tables,
       (select count(*) from pg_proc where proname in ('restaurant_my_application', 'restaurant_save_application', 'restaurant_application_start',
          'admin_restaurant_applications', 'admin_restaurant_applications_waiting', 'admin_decide_application')) as functions;
