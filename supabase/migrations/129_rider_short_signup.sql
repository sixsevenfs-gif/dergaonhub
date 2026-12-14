-- 129: a shorter rider sign-up (owner, 2026-12-14). The Partner app asks only for the name and an SOS number (someone
-- to call in an emergency); the phone is already checked by the OTP, the rider terms are agreed on the login screen,
-- and the owner checks the person before tapping Approve in Admin. No Aadhaar, PAN, photos or date of birth needed
-- (the app can still send them; they are kept if sent). Safe to run again.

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
    -- Update 129: only the name and an SOS number; the phone is checked by the OTP and the owner checks the rest.
    if length(a.name) < 2 then raise exception 'Write your full name.'; end if;
    if a.emergency_phone = '' then raise exception 'Add a number to call in an emergency (SOS).'; end if;
    if a.agreed_at is null then a.agreed_at := now(); a.terms_version := 'login'; end if;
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

revoke all on function public.rider_save_application(jsonb, boolean) from public, anon;
grant execute on function public.rider_save_application(jsonb, boolean) to authenticated;

notify pgrst, 'reload schema';
