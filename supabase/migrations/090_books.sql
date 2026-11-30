-- 090: Hisaab (Admin → Hisaab, the owner only). The owner's own money book, all written by hand:
--   book_people      names: partners (who put money in / pay bills), delivery boys, others
--   book_entries     one line each:
--                      profit       what one order, or several orders together, earned (the owner writes it)
--                      expense      what was spent: what, why, which kind (database, WhatsApp OTP, petrol …),
--                                   paid by a person or from the company balance
--                      money_in     a person put money into the company balance
--                      balance_set  "on this date the company had ₹X" (the counting starts again from here)
--                      balance_out  money taken out of the company balance (not an expense)
--   book_deliveries  which delivery boy took which order (ticked by hand): days worked and orders delivered
-- Nothing here changes orders or anything customers see. Profit is shown as written, nothing is taken off it.
-- Run once in Supabase → SQL Editor. Safe to run again; nothing is deleted.

create table if not exists public.book_people (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 60),
  role text not null default 'partner' check (role in ('partner', 'delivery', 'other')),
  phone text not null default '' check (char_length(phone) <= 20),
  note text not null default '' check (char_length(note) <= 200),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.book_entries (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('profit', 'expense', 'money_in', 'balance_set', 'balance_out')),
  entry_date date not null default ((now() at time zone 'Asia/Kolkata')::date),
  amount numeric(12, 2) not null check (amount >= 0 and amount <= 100000000),
  title text not null default '' check (char_length(title) <= 120),      -- what (expense) / short line
  note text not null default '' check (char_length(note) <= 500),        -- why, what for, details
  category text not null default '' check (char_length(category) <= 40),
  person_id uuid references public.book_people (id) on delete restrict,  -- who paid / who put money in
  from_company boolean not null default false,                           -- expense paid from the company balance
  orders jsonb not null default '[]'::jsonb check (jsonb_typeof(orders) = 'array'),  -- [{kind, id, number}]
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  constraint book_entries_who_ok check (
    (kind = 'expense' and (person_id is not null or from_company)) or
    (kind = 'money_in' and person_id is not null and not from_company) or
    (kind in ('profit', 'balance_set', 'balance_out') and not from_company))
);
create index if not exists book_entries_day_idx on public.book_entries (entry_date, kind);
create index if not exists book_entries_person_idx on public.book_entries (person_id);

create table if not exists public.book_deliveries (
  order_kind text not null check (order_kind in ('grocery', 'food')),
  order_id uuid not null,
  order_number text not null default '',
  day date not null,
  person_id uuid not null references public.book_people (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (order_kind, order_id)
);
create index if not exists book_deliveries_person_idx on public.book_deliveries (person_id, day);

-- The owner only (the admins table). Executives, riders and customers see nothing.
alter table public.book_people enable row level security;
alter table public.book_entries enable row level security;
alter table public.book_deliveries enable row level security;
drop policy if exists book_people_owner on public.book_people;
create policy book_people_owner on public.book_people for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists book_entries_owner on public.book_entries;
create policy book_entries_owner on public.book_entries for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists book_deliveries_owner on public.book_deliveries;
create policy book_deliveries_owner on public.book_deliveries for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.book_people, public.book_entries, public.book_deliveries from anon;
grant select, insert, update, delete on public.book_people, public.book_entries, public.book_deliveries to authenticated;

-- The orders of some days (India dates), grocery and food together, for the day page: what to write profit for
-- and who delivered. Cancelled and deleted orders are left out. The owner only.
create or replace function public.books_orders(p_from date, p_to date default null)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_to date := coalesce(p_to, p_from);
begin
  if not public.is_admin() then raise exception 'Only the owner can open Hisaab'; end if;
  if p_from is null or v_to < p_from or v_to - p_from > 400 then raise exception 'Pick up to 400 days'; end if;
  return coalesce((
    select jsonb_agg(o order by o->>'created_at') from (
      select jsonb_build_object('kind', 'grocery', 'id', g.id, 'number', g.order_number, 'name', g.customer_name,
        'total', g.total, 'status', g.status, 'created_at', g.created_at,
        'day', (g.created_at at time zone 'Asia/Kolkata')::date) o
      from orders g
      where (g.created_at at time zone 'Asia/Kolkata')::date between p_from and v_to
        and g.status not in ('cancelled', 'deleted')
      union all
      select jsonb_build_object('kind', 'food', 'id', f.id, 'number', f.order_number, 'name', f.customer_name,
        'total', f.total, 'menu_total', f.menu_total, 'restaurant', f.restaurant_name, 'status', f.status,
        'created_at', f.created_at, 'day', (f.created_at at time zone 'Asia/Kolkata')::date)
      from food_orders f
      where (f.created_at at time zone 'Asia/Kolkata')::date between p_from and v_to
        and f.status <> 'cancelled'
    ) x(o)
  ), '[]'::jsonb);
end
$$;
revoke all on function public.books_orders(date, date) from public, anon;
grant execute on function public.books_orders(date, date) to authenticated;

notify pgrst, 'reload schema';

select (select count(*) from public.book_people) as people, (select count(*) from public.book_entries) as entries;
