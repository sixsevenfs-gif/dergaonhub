-- Update 138: Admin → Delivery → Pay, one page for what every rider gets. ONLY THE OWNER sees it.
--  * Salary: an amount for every N working days (30). A working day = a day with at least one delivered order in
--    Hisaab. The owner can add a day (came, no order) or not count a day.
--  * Per order: ₹ for each delivered order.
--  * What is due now, the day the next salary is due, and every payment made (it can also write itself in Hisaab).
-- It counts by Hisaab person, so someone with an old and a new login is one person.
-- New amounts never change money already earned: each amount has the day it starts from.
-- The amounts are in their own tables, not on "riders", because a rider's login can read its own row there.
-- Run once in Supabase → SQL Editor, after 136. Safe to run again.

create table if not exists public.pay_staff (
  person_id uuid primary key references public.book_people on delete cascade,
  cycle_days int not null default 30 check (cycle_days between 1 and 365),
  count_from date,                        -- count working days from here; null = from the first delivery
  updated_at timestamptz not null default now()
);
create table if not exists public.pay_rates (
  person_id uuid not null references public.pay_staff on delete cascade,
  from_day date not null,
  salary numeric(10, 2) not null default 0 check (salary between 0 and 1000000),
  per_order numeric(10, 2) not null default 0 check (per_order between 0 and 10000),
  primary key (person_id, from_day)
);
create table if not exists public.pay_marks (
  person_id uuid not null references public.book_people on delete cascade,
  day date not null,
  worked boolean not null,                -- true: came, no order. false: don't count this day
  primary key (person_id, day)
);
create table if not exists public.pay_payments (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.book_people on delete restrict,
  kind text not null check (kind in ('salary', 'orders')),
  amount numeric(10, 2) not null check (amount > 0 and amount <= 1000000),
  paid_on date not null,
  note text not null default '' check (char_length(note) <= 200),
  entry_id uuid references public.book_entries on delete set null,   -- its line in Hisaab → Expenses
  created_at timestamptz not null default now(),
  paid_by uuid default auth.uid()
);
create index if not exists pay_payments_person_idx on public.pay_payments (person_id, paid_on);

-- No policies on purpose: nobody reads these tables from outside, only the owner's functions below.
alter table public.pay_staff enable row level security;
alter table public.pay_rates enable row level security;
alter table public.pay_marks enable row level security;
alter table public.pay_payments enable row level security;
revoke all on public.pay_staff, public.pay_rates, public.pay_marks, public.pay_payments from public, anon, authenticated;

-- Everything about one person's pay.
create or replace function public.pay_person_json(p_person uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  s pay_staff;
  r pay_rates;
  v jsonb;
begin
  select * into s from pay_staff where person_id = p_person;
  select * into r from pay_rates where person_id = p_person order by (from_day <= v_today) desc,
    case when from_day <= v_today then from_day end desc, from_day limit 1;
  with o as (select day, count(*)::int n from book_deliveries where person_id = p_person and day <= v_today group by day),
  d as (
    select coalesce(o.day, m.day) as day, coalesce(o.n, 0) as n, coalesce(m.worked, true) as worked, m.worked as mark
      from o full join (select * from pay_marks where person_id = p_person and day <= v_today) m on m.day = o.day),
  w as (select d.*, row_number() over (order by day) as rn from d where d.worked and (s.count_from is null or d.day >= s.count_from)),
  c as (   -- each finished round of N days, and the salary that was set on its last day
    select w.rn / s.cycle_days as no, w.day,
           coalesce((select x.salary from pay_rates x where x.person_id = p_person and x.from_day <= w.day order by x.from_day desc limit 1),
                    (select x.salary from pay_rates x where x.person_id = p_person order by x.from_day limit 1), 0) as salary
      from w where s.person_id is not null and w.rn % s.cycle_days = 0),
  e as (
    select d.day, d.n, d.n * coalesce((select x.per_order from pay_rates x where x.person_id = p_person and x.from_day <= d.day order by x.from_day desc limit 1), 0) as money from d),
  t as (
    select (select count(*) from w)::int as days, (select min(day) from w) as first_day, (select max(day) from w) as last_day,
           exists (select 1 from w where day = v_today) as today_done,
           (select count(*) from w where day > v_today - 14)::int as recent,
           coalesce((select sum(salary) from c), 0) as sal_earned,
           coalesce((select sum(money) from e), 0) as ord_earned,
           coalesce((select sum(amount) from pay_payments where person_id = p_person and kind = 'salary'), 0) as sal_paid,
           coalesce((select sum(amount) from pay_payments where person_id = p_person and kind = 'orders'), 0) as ord_paid)
  select jsonb_build_object(
    'set', s.person_id is not null, 'salary', coalesce(r.salary, 0), 'per_order', coalesce(r.per_order, 0), 'rate_from', r.from_day,
    'cycle', coalesce(s.cycle_days, 30), 'count_from', s.count_from, 'first_day', t.first_day, 'last_day', t.last_day,
    'days', t.days, 'round', t.days / coalesce(s.cycle_days, 30) + 1, 'round_days', t.days % coalesce(s.cycle_days, 30),
    'days_left', coalesce(s.cycle_days, 30) - t.days % coalesce(s.cycle_days, 30),
    'today_done', t.today_done, 'recent', t.recent,
    -- the day the next round ends when there is an order every day
    'next_day', v_today + (coalesce(s.cycle_days, 30) - t.days % coalesce(s.cycle_days, 30)) - (case when t.today_done then 0 else 1 end),
    'salary_earned', t.sal_earned, 'salary_paid', t.sal_paid, 'salary_due', greatest(0, t.sal_earned - t.sal_paid), 'salary_ahead', greatest(0, t.sal_paid - t.sal_earned),
    'salary_since', (select z.day from (select c.day, sum(c.salary) over (order by c.no) as upto from c) z where z.upto > t.sal_paid order by z.day limit 1),
    'orders_earned', t.ord_earned, 'orders_paid', t.ord_paid, 'orders_due', greatest(0, t.ord_earned - t.ord_paid), 'orders_ahead', greatest(0, t.ord_paid - t.ord_earned),
    'today_orders', coalesce((select n from e where day = v_today), 0), 'today_money', coalesce((select money from e where day = v_today), 0),
    'month_orders', coalesce((select sum(n) from e where day >= date_trunc('month', v_today)::date), 0),
    'month_money', coalesce((select sum(money) from e where day >= date_trunc('month', v_today)::date), 0),
    'all_orders', coalesce((select sum(n) from e), 0),
    'log', (select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'orders', d.n, 'worked', d.worked, 'mark', d.mark, 'money', e.money, 'no', w.rn) order by d.day), '[]')
              from d join e on e.day = d.day left join w on w.day = d.day where d.day > v_today - 120),
    'payments', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'amount', amount, 'paid_on', paid_on, 'note', note, 'in_hisaab', entry_id is not null) order by paid_on desc, created_at desc), '[]')
              from pay_payments where person_id = p_person)
  ) into v from t;
  return v;
end
$$;
revoke all on function public.pay_person_json(uuid) from public, anon, authenticated;

-- The page: every delivery person, and rider accounts that have no Hisaab person yet (no delivery so far).
create or replace function public.admin_pay_board() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner can see this.'; end if;
  return jsonb_build_object('today', (now() at time zone 'Asia/Kolkata')::date,
    'people', (select coalesce(jsonb_agg(j.x order by j.name), '[]') from (
      select lower(p.name) as name, pay_person_json(p.id) || jsonb_build_object('person_id', p.id, 'rider_id', null, 'name', p.name, 'phone', p.phone, 'active', p.active,
               'logins', (select coalesce(jsonb_agg(r.name order by r.created_at), '[]') from riders r where r.role = 'rider' and book_person_of(r.user_id) = p.id)) as x
        from book_people p
       where p.role = 'delivery' or exists (select 1 from pay_staff s where s.person_id = p.id)
          or exists (select 1 from book_deliveries b where b.person_id = p.id)
      union all
      select lower(r.name), pay_person_json(null) || jsonb_build_object('person_id', null, 'rider_id', r.user_id, 'name', r.name, 'phone', coalesce(r.phone, ''), 'active', true, 'logins', jsonb_build_array(r.name))
        from riders r where r.role = 'rider' and r.active and book_person_of(r.user_id) is null
         and not exists (select 1 from book_logins l where l.rider_id = r.user_id)) j),
    'payers', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name), '[]') from book_people where active and role <> 'delivery'));
end
$$;

-- Set someone's pay. The amounts start on p_from; what was earned before that day stays as it was.
create or replace function public.admin_pay_set(p_person uuid, p_rider uuid, p_salary numeric, p_cycle int, p_count_from date, p_per_order numeric, p_from date)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v uuid := p_person;
  v_from date := coalesce(p_from, (now() at time zone 'Asia/Kolkata')::date);
begin
  if not is_admin() then raise exception 'Only the owner can do this.'; end if;
  if coalesce(p_salary, 0) not between 0 and 1000000 then raise exception 'Check the salary amount.'; end if;
  if coalesce(p_per_order, 0) not between 0 and 10000 then raise exception 'Check the amount per order.'; end if;
  if coalesce(p_cycle, 30) not between 1 and 365 then raise exception 'Days must be between 1 and 365.'; end if;
  if v is null then v := book_person_make(p_rider); end if;
  if v is null or not exists (select 1 from book_people where id = v) then raise exception 'This person was not found.'; end if;
  insert into pay_staff (person_id, cycle_days, count_from) values (v, coalesce(p_cycle, 30), p_count_from)
  on conflict (person_id) do update set cycle_days = excluded.cycle_days, count_from = excluded.count_from, updated_at = now();
  delete from pay_rates where person_id = v and from_day >= v_from;
  insert into pay_rates (person_id, from_day, salary, per_order) values (v, v_from, coalesce(p_salary, 0), coalesce(p_per_order, 0));
  return v;
end
$$;

-- One day: true = came (no order), false = don't count it, null = back to automatic.
create or replace function public.admin_pay_mark(p_person uuid, p_day date, p_worked boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner can do this.'; end if;
  if p_day is null or p_day > (now() at time zone 'Asia/Kolkata')::date then raise exception 'Pick today or a day before.'; end if;
  if p_worked is null then delete from pay_marks where person_id = p_person and day = p_day; return; end if;
  insert into pay_marks (person_id, day, worked) values (p_person, p_day, p_worked) on conflict (person_id, day) do update set worked = excluded.worked;
end
$$;

-- Write down a payment. p_payer: '' = only here; 'company' or a person's id = also an expense in Hisaab.
create or replace function public.admin_pay_paid(p_person uuid, p_kind text, p_amount numeric, p_on date default null, p_note text default '', p_payer text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_on date := coalesce(p_on, (now() at time zone 'Asia/Kolkata')::date);
  v_name text := (select name from book_people where id = p_person);
  v_entry uuid;
  v uuid;
begin
  if not is_admin() then raise exception 'Only the owner can do this.'; end if;
  if v_name is null then raise exception 'This person was not found.'; end if;
  if p_kind not in ('salary', 'orders') then raise exception 'Pick salary or per order.'; end if;
  if coalesce(p_amount, 0) <= 0 or p_amount > 1000000 then raise exception 'Write the amount paid.'; end if;
  if v_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'Pick today or a day before.'; end if;
  if coalesce(p_payer, '') <> '' then
    insert into book_entries (kind, entry_date, amount, title, note, category, person_id, from_company)
    values ('expense', v_on, p_amount, left(v_name || case when p_kind = 'salary' then ' salary' else ' per order pay' end, 120), left(coalesce(p_note, ''), 200),
            'Delivery boy pay', case when p_payer = 'company' then null else p_payer::uuid end, p_payer = 'company') returning id into v_entry;
  end if;
  insert into pay_payments (person_id, kind, amount, paid_on, note, entry_id)
  values (p_person, p_kind, p_amount, v_on, left(btrim(coalesce(p_note, '')), 200), v_entry) returning id into v;
  return v;
end
$$;

-- A payment written by mistake: gone here and in Hisaab.
create or replace function public.admin_pay_undo(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_entry uuid;
begin
  if not is_admin() then raise exception 'Only the owner can do this.'; end if;
  delete from pay_payments where id = p_id returning entry_id into v_entry;
  if v_entry is not null then delete from book_entries where id = v_entry; end if;
end
$$;

revoke all on function public.admin_pay_board(), public.admin_pay_set(uuid, uuid, numeric, int, date, numeric, date), public.admin_pay_mark(uuid, date, boolean),
  public.admin_pay_paid(uuid, text, numeric, date, text, text), public.admin_pay_undo(uuid) from public, anon;
grant execute on function public.admin_pay_board(), public.admin_pay_set(uuid, uuid, numeric, int, date, numeric, date), public.admin_pay_mark(uuid, date, boolean),
  public.admin_pay_paid(uuid, text, numeric, date, text, text), public.admin_pay_undo(uuid) to authenticated;
