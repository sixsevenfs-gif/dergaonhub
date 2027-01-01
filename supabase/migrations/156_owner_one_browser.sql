-- 156: the owner is the phone or laptop where the OTP was typed, not the account that was open in it.
--
-- Before (update 095) the OTP made the whole account the owner. When a shop's or a rider's account was open in that
-- browser, everybody else logged in with that account was the owner too. Now the owner is that one login (session) only:
-- the same account on another phone keeps just its own page.
-- Nothing changes in how the owner logs in: number + OTP, one phone or laptop at a time.
-- current_session null (not logged in again since this update): as before.
-- Safe to run again.

alter table public.owner_login add column if not exists current_session text;

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when (select phone from owner_login where id = 1) is not null
      then auth.uid() is not null and exists (
        select 1 from owner_login where id = 1 and current_uid = auth.uid()
           and (current_session is null or current_session = auth.jwt() ->> 'session_id'))
    else exists (select 1 from admins where user_id = auth.uid())
  end
$$;
revoke all on function public.is_owner() from public;
grant execute on function public.is_owner() to anon, authenticated;

create or replace function public.owner_otp_login(p_phone text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please reload the page and try again.'; end if;
  if not owner_phone_ok(p_phone) then raise exception 'This number is not the owner''s.'; end if;
  if not owner_fresh_otp(p_phone) then raise exception 'Verify the OTP first.'; end if;
  update owner_login set current_uid = auth.uid(), current_session = auth.jwt() ->> 'session_id', claimed_at = now() where id = 1;
  update verified_phones set verified_at = now() - interval '1 day' where user_id = auth.uid() and phone = p_phone;
end
$$;
revoke execute on function public.owner_otp_login(text) from public, anon;
grant execute on function public.owner_otp_login(text) to authenticated;

create or replace function public.owner_set_phone(p_phone text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'Owner only.'; end if;
  if coalesce(p_phone, '') !~ '^[6-9][0-9]{9}$' then raise exception 'Enter a valid 10-digit mobile number.'; end if;
  if exists (select 1 from managers where phone = p_phone) then raise exception 'This number is a manager''s. Remove the manager first.'; end if;
  if not owner_fresh_otp(p_phone) then raise exception 'Verify the OTP for this number first.'; end if;
  update owner_login set phone = p_phone, current_uid = auth.uid(), current_session = auth.jwt() ->> 'session_id', claimed_at = now() where id = 1;
  -- The same OTP can't be used again.
  update verified_phones set verified_at = now() - interval '1 day' where user_id = auth.uid() and phone = p_phone;
end
$$;

notify pgrst, 'reload schema';
