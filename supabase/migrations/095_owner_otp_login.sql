-- 095: the owner logs in to Admin with their phone number and an OTP (no email and password), and only one
-- owner login works at a time: logging in on a new phone or laptop logs out the one before.
-- How to switch: Admin → Settings → "Owner login": write your number, get the OTP, verify. From then on:
--   * jholzo.com/admin → "Owner" → number → OTP;
--   * the old email + password no longer opens the owner's Admin (team logins: executive, viewer, riders,
--     collector, supplier keep their email + password as before);
--   * a new owner login (OTP) makes every other owner login stop working at once.
-- Needs the phone-otp function deployed again (it now notes the time of each OTP check).
-- Locked out (no SMS, lost phone)? Supabase → SQL Editor:  update public.owner_login set phone = null;
-- brings back the email + password login.
-- Run once in Supabase → SQL Editor, after 094. Safe to run again.

create table if not exists public.owner_login (
  id int primary key default 1 check (id = 1),
  phone text check (phone is null or phone ~ '^[6-9][0-9]{9}$'),
  current_uid uuid,          -- the one login that is the owner now
  claimed_at timestamptz
);
insert into public.owner_login (id) values (1) on conflict (id) do nothing;
alter table public.owner_login enable row level security;
-- No policies: read and changed only by the functions below.
revoke all on public.owner_login from anon, authenticated;

-- verified_phones.verified_at is the time of the latest OTP check (phone-otp sets it on every check from now on).
alter table public.verified_phones alter column verified_at set default now();

-- The owner: with a phone set, only the login that last verified that phone's OTP; before that, the admins table.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when (select phone from owner_login where id = 1) is not null
      then auth.uid() is not null and auth.uid() = (select current_uid from owner_login where id = 1)
    else exists (select 1 from admins where user_id = auth.uid())
  end
$$;

-- Admin → Settings: whether the owner logs in by OTP, and the number (the last 4 digits only).
create or replace function public.owner_login_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  o owner_login;
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  select * into o from owner_login where id = 1;
  return jsonb_build_object('otp', o.phone is not null, 'phone_end', right(coalesce(o.phone, ''), 4), 'since', o.claimed_at);
end
$$;
revoke execute on function public.owner_login_status() from public, anon;
grant execute on function public.owner_login_status() to authenticated;

-- The login page asks first, so an OTP is never sent to a number that can't open Admin.
create or replace function public.owner_phone_ok(p_phone text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select phone from owner_login where id = 1) = p_phone, false)
$$;
revoke execute on function public.owner_phone_ok(text) from public;
grant execute on function public.owner_phone_ok(text) to anon, authenticated;

-- An OTP for this number checked by this login in the last 5 minutes (phone-otp writes it).
create or replace function public.owner_fresh_otp(p_phone text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from verified_phones
                  where user_id = auth.uid() and phone = p_phone and verified_at > now() - interval '5 minutes')
$$;
revoke execute on function public.owner_fresh_otp(text) from public, anon, authenticated;

-- Settings: the owner (logged in) sets or changes the number, after verifying its OTP here. This login stays in.
create or replace function public.owner_set_phone(p_phone text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  if coalesce(p_phone, '') !~ '^[6-9][0-9]{9}$' then raise exception 'Enter a valid 10-digit mobile number.'; end if;
  if not owner_fresh_otp(p_phone) then raise exception 'Verify the OTP for this number first.'; end if;
  update owner_login set phone = p_phone, current_uid = auth.uid(), claimed_at = now() where id = 1;
  -- The same OTP can't be used again.
  update verified_phones set verified_at = now() - interval '1 day' where user_id = auth.uid() and phone = p_phone;
end
$$;
revoke execute on function public.owner_set_phone(text) from public, anon;
grant execute on function public.owner_set_phone(text) to authenticated;

-- Login page: after the OTP, this login becomes the owner and every other owner login stops.
create or replace function public.owner_otp_login(p_phone text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please reload the page and try again.'; end if;
  if not owner_phone_ok(p_phone) then raise exception 'This number is not the owner''s.'; end if;
  if not owner_fresh_otp(p_phone) then raise exception 'Verify the OTP first.'; end if;
  update owner_login set current_uid = auth.uid(), claimed_at = now() where id = 1;
  update verified_phones set verified_at = now() - interval '1 day' where user_id = auth.uid() and phone = p_phone;
end
$$;
revoke execute on function public.owner_otp_login(text) from public, anon;
grant execute on function public.owner_otp_login(text) to authenticated;

-- Activity log: the owner is whoever is_admin() says (update 072 looked at the admins table only).
create or replace function public.activity_actor() returns jsonb
language sql stable security definer set search_path = public as $$
  select case
    when auth.uid() is null then null
    when is_admin() then
      jsonb_build_object('role', 'owner', 'name', coalesce(
        (select nullif(trim(r.name), '') from public.riders r where r.user_id = auth.uid()),
        (select nullif(trim(u.raw_user_meta_data ->> 'name'), '') from auth.users u where u.id = auth.uid()),
        'Owner'))
    else (select jsonb_build_object('role', r.role, 'name', coalesce(nullif(trim(r.name), ''), nullif(r.phone, ''), r.role))
          from public.riders r where r.user_id = auth.uid() and r.active)
  end
$$;

notify pgrst, 'reload schema';
