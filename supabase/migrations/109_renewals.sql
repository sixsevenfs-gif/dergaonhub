-- 109: Admin → Hisaab → Bills: every online service Jholzo pays for, how much, and the exact date to pay or renew.
-- Kept apart from the company balance and expenses (paying a bill is still written in Expenses as before).
-- "Paid today" moves the next date one month / one year on. The Admin home shows a warning 7 days before.
-- The list starts with what we know; dates or amounts not known yet are left empty to fill in.
-- Run once in Supabase → SQL Editor, after 108. Safe to run again (the starting list is added only once).

create table if not exists public.renewals (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  what text not null default '',
  amount numeric(12,2) check (amount is null or amount >= 0),
  currency text not null default 'INR' check (currency in ('INR', 'USD')),
  cycle text not null default 'yearly' check (cycle in ('monthly', 'yearly', 'one_time', 'top_up')),
  last_paid date,
  next_due date,
  account text not null default '',
  how_to_pay text not null default '',
  note text not null default '',
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.renewals enable row level security;
drop policy if exists renewals_owner on public.renewals;
create policy renewals_owner on public.renewals for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.renewals from anon;
grant select, insert, update, delete on public.renewals to authenticated;

-- The starting list (only when the table is still empty).
insert into public.renewals (name, what, amount, currency, cycle, last_paid, next_due, account, how_to_pay, note, sort)
select * from (values
  ('Supabase Pro', 'Database, logins, photos, app backend', 25::numeric, 'USD', 'monthly', date '2026-12-03', date '2027-01-03',
   'Supabase (your login)', 'supabase.com → Organization → Billing',
   'If a payment fails Supabase emails an invoice; pay it within a few days or the project can be limited. Indian cards often need a manual payment each month.', 1),
  ('jholzo.com domain', 'Website address, app links, privacy policy link', null, 'INR', 'yearly', date '2026-10-31', date '2027-10-30',
   'Hostinger (Bittu''s login)', 'Hostinger → Domains → jholzo.com → Renew',
   'Renew at least 2 weeks before. If it expires the website and links stop (the apps still take orders). Move it to your own account.', 2),
  ('Apple Developer Program', 'iPhone app on the App Store', 99, 'USD', 'yearly', null, null,
   'Apple (your Apple ID)', 'developer.apple.com → Account → Membership details',
   'Write the date from Membership details. If it expires the iPhone app is removed from the App Store.', 3),
  ('FSSAI registration', 'Food licence 20326120001321', 100, 'INR', 'yearly', date '2026-10-28', date '2027-10-27',
   'FoSCoS (Pinku Chetry)', 'foscos.fssai.gov.in → Renewal',
   'Renew 30 days before it ends (October 2027).', 4),
  ('MSG91 SMS credits', 'OTP SMS for customer login', null, 'INR', 'top_up', null, null,
   'MSG91', 'msg91.com → Wallet → Recharge',
   'Recharge when Admin shows few OTPs left, then update "OTP credits left" in Admin → Settings.', 5),
  ('WhatsApp Business (Meta)', 'Order messages and WhatsApp OTP', null, 'INR', 'top_up', null, null,
   'Meta Business', 'business.facebook.com → Billing → Payment methods',
   'Charged per message. Keep a payment method and some balance, or messages stop.', 6),
  ('Google Play Console', 'Android apps on Google Play', 25, 'USD', 'one_time', null, null,
   'Google (Bittu''s Gmail)', '—', 'Paid once, no renewal. Move the apps to your own account.', 7)
) as v(name, what, amount, currency, cycle, last_paid, next_due, account, how_to_pay, note, sort)
where not exists (select 1 from public.renewals);

-- "Paid today": the next date moves on by the cycle (monthly / yearly), from the old date when there was one.
create or replace function public.renewal_paid(p_id uuid, p_on date default null, p_amount numeric default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  r renewals;
  v_on date := coalesce(p_on, (now() at time zone 'Asia/Kolkata')::date);
  v_from date;
begin
  if not is_admin() then raise exception 'Only the owner can do this.'; end if;
  select * into r from renewals where id = p_id for update;
  if r.id is null then raise exception 'Not found.'; end if;
  v_from := coalesce(r.next_due, v_on);
  update renewals set last_paid = v_on, amount = coalesce(p_amount, amount), updated_at = now(),
    next_due = case r.cycle when 'monthly' then (v_from + interval '1 month')::date
                            when 'yearly' then (v_from + interval '1 year')::date
                            else r.next_due end
  where id = r.id;
end
$$;
revoke execute on function public.renewal_paid(uuid, date, numeric) from public, anon;
grant execute on function public.renewal_paid(uuid, date, numeric) to authenticated;

notify pgrst, 'reload schema';
