-- 101: OTP on WhatsApp (arrives in a few seconds), with SMS as before.
-- The apps show "Get the code on WhatsApp" once the owner has an approved WhatsApp "Authentication" template and
-- has set its name in the WA_OTP_TEMPLATE secret (phone-otp says so to the apps). The code is made by phone-otp,
-- kept only as a hash, works for 10 minutes and allows 5 tries; a used code can't be used again.
-- Run once in Supabase → SQL Editor, after 100. Safe to run again. Then deploy phone-otp again.

alter table public.otp_requests add column if not exists channel text not null default 'sms';
alter table public.otp_requests add column if not exists tries int not null default 0;

notify pgrst, 'reload schema';
