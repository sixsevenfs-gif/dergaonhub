-- 119: riders sign up from the Jholzo Partner iPhone app (anyone; the owner approves).
-- A new rider verifies their phone with an OTP (phone-otp action 'rider_apply_login' makes a login that can only fill
-- its own sign-up), then fills in steps: about you, Aadhaar (last 4 digits + photos of both sides), PAN (number +
-- photo), optional driving licence and bike number, emergency contact, and the rider terms. Admin → Delivery →
-- Sign-ups shows everything; Approve turns that same login into a rider (table riders), so the app opens at once.
-- Riders stay on salary (all cash collected belongs to the store, update 044).
-- Aadhaar: only the last 4 digits are kept as text (the photos are in the private bucket "rider-docs").
-- Old riders (email + password) can also log in to the new app with their phone: phone-otp 'rider_login' looks up
-- riders.phone and signs that same login in, without touching its password.
-- Run once in Supabase → SQL Editor, after 118. Then deploy phone-otp. Safe to run again.

create table if not exists public.rider_applications (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  user_id uuid unique references auth.users on delete set null,
  phone text not null unique check (phone ~ '^[6-9][0-9]{9}$'),
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'rejected')),
  name text not null default '',
  photo text not null default '',                -- rider-docs path: a clear face photo
  dob date,
  address text not null default '',
  area text not null default '',
  languages text[] not null default '{}',
  aadhaar_last4 text not null default '' check (aadhaar_last4 = '' or aadhaar_last4 ~ '^[0-9]{4}$'),
  pan_number text not null default '' check (pan_number = '' or pan_number ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  licence_number text not null default '',
  bike_number text not null default '',
  emergency_name text not null default '',
  emergency_phone text not null default '',
  emergency_relation text not null default '',
  upi_id text not null default '',
  docs jsonb not null default '[]'::jsonb,       -- [{kind: aadhaar_front|aadhaar_back|pan|licence|bike|other, path}] in rider-docs
  terms_version text not null default '',
  agreed_at timestamptz,
  submitted_at timestamptz,
  note text not null default '',                 -- the owner's note back
  decided_at timestamptz,
  decided_by uuid,
  tg_sent_at timestamptz
);
create index if not exists rider_applications_status on public.rider_applications (status, submitted_at);
alter table public.rider_applications enable row level security;
revoke all on public.rider_applications from anon, authenticated;

alter table public.riders
  add column if not exists photo text not null default '',
  add column if not exists application_id uuid,
  add column if not exists joined_at timestamptz,
  add column if not exists blocked_reason text not null default '',
  add column if not exists emergency_name text not null default '',
  add column if not exists emergency_phone text not null default '';

insert into storage.buckets (id, name, public) values ('rider-docs', 'rider-docs', false) on conflict (id) do nothing;

create or replace function public.my_rider_application_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from rider_applications where auth.uid() is not null and user_id = auth.uid() limit 1
$$;
grant execute on function public.my_rider_application_id() to authenticated;

-- phone-otp (server key): the login of an active rider with this phone (old riders log in with their phone too).
create or replace function public.rider_user_by_phone(p_phone text) returns uuid
language sql stable security definer set search_path = public as $$
  select user_id from riders where active and role = 'rider' and right(regexp_replace(phone, '\D', '', 'g'), 10) = p_phone
  order by created_at limit 1
$$;
revoke all on function public.rider_user_by_phone(text) from public, anon, authenticated;
grant execute on function public.rider_user_by_phone(text) to service_role;

-- phone-otp (server key) makes the sign-up row when an OTP-verified number starts one.
create or replace function public.rider_application_start(p_phone text, p_user uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v uuid;
begin
  if p_phone !~ '^[6-9][0-9]{9}$' then raise exception 'Enter a valid 10-digit mobile number.'; end if;
  insert into rider_applications (phone, user_id) values (p_phone, p_user)
  on conflict (phone) do update set user_id = excluded.user_id, updated_at = now()
  returning id into v;
  return v;
end
$$;
revoke all on function public.rider_application_start(text, uuid) from public, anon, authenticated;
grant execute on function public.rider_application_start(text, uuid) to service_role;

/* ---------- the person signing up ---------- */

create or replace function public.rider_application_json(a rider_applications) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', a.id, 'phone', a.phone, 'status', a.status, 'name', a.name, 'photo', a.photo,
    'dob', a.dob, 'address', a.address, 'area', a.area, 'languages', to_jsonb(a.languages),
    'aadhaar_last4', a.aadhaar_last4, 'pan_number', a.pan_number, 'licence_number', a.licence_number,
    'bike_number', a.bike_number, 'emergency_name', a.emergency_name, 'emergency_phone', a.emergency_phone,
    'emergency_relation', a.emergency_relation, 'upi_id', a.upi_id, 'docs', a.docs, 'terms_version', a.terms_version,
    'agreed_at', a.agreed_at, 'submitted_at', a.submitted_at, 'note', a.note, 'decided_at', a.decided_at,
    'created_at', a.created_at, 'updated_at', a.updated_at)
$$;
revoke all on function public.rider_application_json(rider_applications) from public, anon, authenticated;

create or replace function public.rider_my_application() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  a rider_applications;
begin
  select * into a from rider_applications where id = my_rider_application_id();
  if not found then return null; end if;
  return rider_application_json(a) || jsonb_build_object('is_rider', is_rider());
end
$$;

-- Saves the fields the app sends (any subset). p_submit: check everything and send it to Jholzo.
create or replace function public.rider_save_application(p jsonb, p_submit boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a rider_applications;
  v_dir text := 'applications/' || auth.uid()::text || '/';
  x jsonb;
  t text;
  v_docs jsonb := '[]'::jsonb;
  v_first boolean;
begin
  select * into a from rider_applications where id = my_rider_application_id() for update;
  if not found then raise exception 'Please verify your phone number again.'; end if;
  if a.status = 'approved' then raise exception 'You are already a Jholzo rider. Close and open the app.'; end if;
  p := coalesce(p, '{}'::jsonb);

  if p ? 'name' then a.name := left(btrim(coalesce(p ->> 'name', '')), 60); end if;
  if p ? 'photo' then
    t := coalesce(p ->> 'photo', '');
    if t <> '' and t !~ ('^' || v_dir || '[A-Za-z0-9._-]+$') then raise exception 'Please add your photo again.'; end if;
    a.photo := t;
  end if;
  if p ? 'dob' then
    begin a.dob := nullif(p ->> 'dob', '')::date; exception when others then raise exception 'Choose your date of birth.'; end;
    if a.dob is not null and (a.dob > current_date - interval '18 years' or a.dob < current_date - interval '70 years') then
      raise exception 'Riders must be 18 or older.';
    end if;
  end if;
  if p ? 'address' then a.address := left(btrim(coalesce(p ->> 'address', '')), 200); end if;
  if p ? 'area' then a.area := left(btrim(coalesce(p ->> 'area', '')), 60); end if;
  if p ? 'languages' then
    a.languages := coalesce((select array_agg(left(btrim(c), 20)) from jsonb_array_elements_text(
      case when jsonb_typeof(p -> 'languages') = 'array' then p -> 'languages' else '[]'::jsonb end) c where btrim(c) <> ''), '{}');
  end if;
  if p ? 'aadhaar_last4' then
    -- Only the last 4 digits are ever kept, even if the whole number is sent.
    t := right(regexp_replace(coalesce(p ->> 'aadhaar_last4', ''), '\D', '', 'g'), 4);
    if t <> '' and t !~ '^[0-9]{4}$' then raise exception 'Write the last 4 digits of your Aadhaar.'; end if;
    a.aadhaar_last4 := t;
  end if;
  if p ? 'pan_number' then
    t := upper(regexp_replace(coalesce(p ->> 'pan_number', ''), '\s', '', 'g'));
    if t <> '' and t !~ '^[A-Z]{5}[0-9]{4}[A-Z]$' then raise exception 'Check the PAN number (like ABCDE1234F).'; end if;
    a.pan_number := t;
  end if;
  if p ? 'licence_number' then a.licence_number := upper(left(regexp_replace(coalesce(p ->> 'licence_number', ''), '\s', '', 'g'), 20)); end if;
  if p ? 'bike_number' then a.bike_number := upper(left(regexp_replace(coalesce(p ->> 'bike_number', ''), '\s', '', 'g'), 12)); end if;
  if p ? 'emergency_name' then a.emergency_name := left(btrim(coalesce(p ->> 'emergency_name', '')), 60); end if;
  if p ? 'emergency_relation' then a.emergency_relation := left(btrim(coalesce(p ->> 'emergency_relation', '')), 30); end if;
  if p ? 'emergency_phone' then
    t := right(regexp_replace(coalesce(p ->> 'emergency_phone', ''), '\D', '', 'g'), 10);
    if t <> '' and t !~ '^[6-9][0-9]{9}$' then raise exception 'Enter a valid 10-digit number for your emergency contact.'; end if;
    if t <> '' and t = a.phone then raise exception 'The emergency contact must be someone else''s number.'; end if;
    a.emergency_phone := t;
  end if;
  if p ? 'upi_id' then
    a.upi_id := lower(btrim(coalesce(p ->> 'upi_id', '')));
    if a.upi_id <> '' and a.upi_id !~ '^[a-z0-9._-]{2,}@[a-z0-9.-]{2,}$' then raise exception 'Check the UPI ID (like name@okaxis).'; end if;
  end if;
  if p ? 'docs' then
    for x in select * from jsonb_array_elements(case when jsonb_typeof(p -> 'docs') = 'array' then p -> 'docs' else '[]'::jsonb end) loop
      if coalesce(x ->> 'kind', '') not in ('aadhaar_front', 'aadhaar_back', 'pan', 'licence', 'bike', 'other') then continue; end if;
      if coalesce(x ->> 'path', '') !~ ('^' || v_dir || '[A-Za-z0-9._-]+$') then raise exception 'Please add the document photo again.'; end if;
      v_docs := v_docs || jsonb_build_array(jsonb_build_object('kind', x ->> 'kind', 'path', x ->> 'path'));
    end loop;
    if jsonb_array_length(v_docs) > 12 then raise exception 'Up to 12 document photos.'; end if;
    a.docs := v_docs;
  end if;
  if p ? 'agreed' then
    if coalesce((p ->> 'agreed')::boolean, false) then
      a.agreed_at := coalesce(a.agreed_at, now());
      a.terms_version := left(coalesce(p ->> 'terms_version', ''), 20);
    else
      a.agreed_at := null; a.terms_version := '';
    end if;
  end if;

  if p_submit then
    if a.name = '' then raise exception 'Write your full name.'; end if;
    if a.photo = '' then raise exception 'Add a clear photo of your face.'; end if;
    if a.dob is null then raise exception 'Choose your date of birth.'; end if;
    if a.address = '' then raise exception 'Write your address.'; end if;
    if a.aadhaar_last4 = '' then raise exception 'Write the last 4 digits of your Aadhaar.'; end if;
    if not exists (select 1 from jsonb_array_elements(a.docs) e where e ->> 'kind' = 'aadhaar_front')
       or not exists (select 1 from jsonb_array_elements(a.docs) e where e ->> 'kind' = 'aadhaar_back') then
      raise exception 'Add photos of both sides of your Aadhaar.';
    end if;
    if a.pan_number = '' then raise exception 'Write your PAN number.'; end if;
    if not exists (select 1 from jsonb_array_elements(a.docs) e where e ->> 'kind' = 'pan') then raise exception 'Add a photo of your PAN card.'; end if;
    if a.emergency_name = '' or a.emergency_phone = '' then raise exception 'Add an emergency contact (name and number).'; end if;
    if a.agreed_at is null then raise exception 'Read the rider terms and tick "I agree".'; end if;
    v_first := a.status <> 'submitted';
    a.status := 'submitted';
    a.submitted_at := now();
  end if;

  update rider_applications set name = a.name, photo = a.photo, dob = a.dob, address = a.address, area = a.area,
    languages = a.languages, aadhaar_last4 = a.aadhaar_last4, pan_number = a.pan_number, licence_number = a.licence_number,
    bike_number = a.bike_number, emergency_name = a.emergency_name, emergency_phone = a.emergency_phone,
    emergency_relation = a.emergency_relation, upi_id = a.upi_id, docs = a.docs, terms_version = a.terms_version,
    agreed_at = a.agreed_at, status = a.status, submitted_at = a.submitted_at, updated_at = now()
  where id = a.id;

  if p_submit and coalesce(v_first, false) then
    begin
      perform net.http_post(
        url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/telegram-notify',
        body := jsonb_build_object('kind', 'rider_application', 'application_id', a.id),
        headers := '{"Content-Type": "application/json"}'::jsonb);
    exception when undefined_function or invalid_schema_name then null;
    end;
  end if;
  return rider_application_json(a);
end
$$;

revoke all on function public.rider_my_application(), public.rider_save_application(jsonb, boolean) from public, anon;
grant execute on function public.rider_my_application(), public.rider_save_application(jsonb, boolean) to authenticated;

-- Files: only under applications/<own login>/ in rider-docs, and only while the sign-up exists. The owner reads all.
drop policy if exists "rider application files add" on storage.objects;
create policy "rider application files add" on storage.objects for insert to authenticated
  with check (bucket_id = 'rider-docs' and (storage.foldername(name))[1] = 'applications'
              and (storage.foldername(name))[2] = auth.uid()::text and my_rider_application_id() is not null);
drop policy if exists "rider application files read" on storage.objects;
create policy "rider application files read" on storage.objects for select to authenticated
  using (bucket_id = 'rider-docs' and (is_admin() or ((storage.foldername(name))[1] = 'applications'
         and (storage.foldername(name))[2] = auth.uid()::text)));
drop policy if exists "rider application files change" on storage.objects;
create policy "rider application files change" on storage.objects for update to authenticated
  using (bucket_id = 'rider-docs' and (storage.foldername(name))[1] = 'applications'
         and (storage.foldername(name))[2] = auth.uid()::text and my_rider_application_id() is not null)
  with check (bucket_id = 'rider-docs' and (storage.foldername(name))[1] = 'applications'
              and (storage.foldername(name))[2] = auth.uid()::text and my_rider_application_id() is not null);

/* ---------- the owner ---------- */

create or replace function public.admin_rider_applications(p_status text default 'submitted') returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  return (select coalesce(jsonb_agg(rider_application_json(a) order by coalesce(a.submitted_at, a.updated_at) desc), '[]')
          from rider_applications a
          where case coalesce(p_status, 'submitted') when 'all' then true else a.status = p_status end);
end
$$;

create or replace function public.admin_rider_applications_waiting() returns int
language sql stable security definer set search_path = public as $$
  select case when is_admin() then (select count(*)::int from rider_applications where status = 'submitted') else 0 end
$$;

-- Approve: the sign-up's login becomes an active rider. Refuse: a note saying what to fix.
create or replace function public.admin_decide_rider(p_id uuid, p_approve boolean, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a rider_applications;
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  select * into a from rider_applications where id = p_id for update;
  if not found then raise exception 'Sign-up not found.'; end if;
  if a.status = 'approved' then raise exception 'This rider is already approved.'; end if;
  if not coalesce(p_approve, false) then
    if btrim(coalesce(p_note, '')) = '' then raise exception 'Write what the rider should fix (they see it in the app).'; end if;
    update rider_applications set status = 'rejected', note = left(btrim(p_note), 300), decided_at = now(), decided_by = auth.uid(),
      updated_at = now() where id = p_id;
    return jsonb_build_object('status', 'rejected');
  end if;
  if a.status <> 'submitted' then raise exception 'Only a sent sign-up can be approved.'; end if;
  if a.user_id is null then raise exception 'This sign-up has no login any more. Ask the rider to verify the phone again.'; end if;
  insert into riders (user_id, name, phone, active, role, photo, application_id, joined_at, emergency_name, emergency_phone)
  values (a.user_id, a.name, a.phone, true, 'rider', a.photo, a.id, now(), a.emergency_name, a.emergency_phone)
  on conflict (user_id) do update set name = excluded.name, phone = excluded.phone, active = true, role = 'rider',
    photo = excluded.photo, application_id = excluded.application_id, joined_at = coalesce(riders.joined_at, now()),
    emergency_name = excluded.emergency_name, emergency_phone = excluded.emergency_phone, blocked_reason = '';
  update rider_applications set status = 'approved', note = left(btrim(coalesce(p_note, '')), 300), decided_at = now(),
    decided_by = auth.uid(), updated_at = now() where id = p_id;
  return jsonb_build_object('status', 'approved', 'rider_id', a.user_id);
end
$$;

revoke all on function public.admin_rider_applications(text), public.admin_rider_applications_waiting(),
  public.admin_decide_rider(uuid, boolean, text) from public, anon;
grant execute on function public.admin_rider_applications(text), public.admin_rider_applications_waiting(),
  public.admin_decide_rider(uuid, boolean, text) to authenticated;

notify pgrst, 'reload schema';
