-- 097: Hisaab → Notes. The owner's own notebook inside Hisaab: who took how much, from where, and anything that
-- doesn't fit the balance or the expenses ("Babu took ₹500 from the company bank account for petrol, will give
-- back the change"). A note never changes the company balance, profit or expenses: it is only written down.
-- Each note: a date, the text, and if wanted a person (from Hisaab → People), an amount, whether that person
-- took or gave it, and a "settled" tick for when it's sorted out.
-- The owner only, like the rest of Hisaab. Run once in Supabase → SQL Editor, after 090. Safe to run again.

create table if not exists public.book_notes (
  id uuid primary key default gen_random_uuid(),
  note_date date not null default ((now() at time zone 'Asia/Kolkata')::date),
  body text not null check (char_length(trim(body)) between 1 and 2000),
  person_id uuid references public.book_people (id) on delete set null,
  amount numeric(12, 2) check (amount is null or (amount > 0 and amount <= 100000000)),
  direction text not null default 'note' check (direction in ('took', 'gave', 'note')),
  settled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  constraint book_notes_amount_ok check ((direction = 'note') = (amount is null))
);
create index if not exists book_notes_day_idx on public.book_notes (note_date desc, created_at desc);
create index if not exists book_notes_person_idx on public.book_notes (person_id);

alter table public.book_notes enable row level security;
drop policy if exists book_notes_owner on public.book_notes;
create policy book_notes_owner on public.book_notes for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.book_notes from anon;
grant select, insert, update, delete on public.book_notes to authenticated;

notify pgrst, 'reload schema';

select count(*) as notes from public.book_notes;
