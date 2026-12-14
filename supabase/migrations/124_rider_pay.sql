-- 124: rider pay. The owner sets each rider's pay: monthly salary, a fixed amount per delivered order, or both.
-- The rider sees today's / this month's / last month's work and money, the next pay date and past payments.
-- The owner sees every rider's month and marks a month paid.
-- Same on TEST and live (no push URLs or secrets here).

alter table riders add column if not exists pay_type text not null default 'salary';
alter table riders add column if not exists monthly_salary numeric not null default 0;
alter table riders add column if not exists per_order_rate numeric not null default 15;
alter table riders add column if not exists pay_day int not null default 1;
do $$ begin
  alter table riders add constraint riders_pay_type_chk check (pay_type in ('salary', 'per_order', 'both'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table riders add constraint riders_pay_day_chk check (pay_day between 1 and 28);
exception when duplicate_object then null; end $$;

create table if not exists rider_payouts (
  id uuid primary key default gen_random_uuid(),
  rider_id uuid not null references riders(user_id) on delete cascade,
  month date not null,              -- first day of the month this pays for
  amount numeric not null check (amount > 0),
  note text not null default '',
  paid_at timestamptz not null default now(),
  paid_by uuid
);
create index if not exists rider_payouts_rider_idx on rider_payouts (rider_id, month);
alter table rider_payouts enable row level security;   -- read and written only through the functions below

-- Delivered orders of one rider between two times: counts and the value of those orders.
create or replace function rider_work(p_rider uuid, p_from timestamptz, p_to timestamptz)
returns table (orders int, food int, grocery int, order_value numeric)
language sql stable security definer set search_path = public as $$
  with f as (select count(*)::int n, coalesce(sum(total), 0) v from food_orders
             where rider_id = p_rider and status = 'delivered' and delivered_at >= p_from and delivered_at < p_to),
       g as (select count(*)::int n, coalesce(sum(total), 0) v from orders
             where rider_id = p_rider and status = 'completed' and completed_at >= p_from and completed_at < p_to)
  select f.n + g.n, f.n, g.n, f.v + g.v from f, g
$$;
revoke all on function rider_work(uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- What one rider earns for a period: per-order money, plus the salary for a whole month.
create or replace function rider_pay_json(r riders, p_from timestamptz, p_to timestamptz, p_salary boolean)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare w record; v_per numeric; v_sal numeric;
begin
  select * into w from rider_work(r.user_id, p_from, p_to);
  v_per := case when r.pay_type in ('per_order', 'both') then w.orders * r.per_order_rate else 0 end;
  v_sal := case when p_salary and r.pay_type in ('salary', 'both') and coalesce(r.joined_at, r.created_at) < p_to then r.monthly_salary else 0 end;
  return jsonb_build_object('orders', w.orders, 'food', w.food, 'grocery', w.grocery, 'order_value', w.order_value,
    'per_order_money', v_per, 'salary', v_sal, 'total', v_per + v_sal);
end $$;
revoke all on function rider_pay_json(riders, timestamptz, timestamptz, boolean) from public, anon, authenticated;

-- The rider's own money page.
create or replace function partner_earnings()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  r riders;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_day timestamptz := v_today::timestamp at time zone 'Asia/Kolkata';
  v_m date := date_trunc('month', v_today)::date;
  v_lm date := (date_trunc('month', v_today) - interval '1 month')::date;
  v_mt timestamptz := v_m::timestamp at time zone 'Asia/Kolkata';
  v_lmt timestamptz := v_lm::timestamp at time zone 'Asia/Kolkata';
  v_next date;
  v_last jsonb;
begin
  select * into r from riders where user_id = auth.uid() and active;
  if not found then raise exception 'Riders only.'; end if;
  v_next := (v_m + (r.pay_day - 1));
  if v_next < v_today then v_next := (v_m + interval '1 month')::date + (r.pay_day - 1); end if;
  v_last := rider_pay_json(r, v_lmt, v_mt, true);
  return jsonb_build_object(
    'pay_type', r.pay_type, 'monthly_salary', r.monthly_salary, 'per_order_rate', r.per_order_rate, 'pay_day', r.pay_day,
    'next_pay_date', v_next,
    'today', rider_pay_json(r, v_day, now() + interval '1 minute', false),
    'month', rider_pay_json(r, v_mt, now() + interval '1 minute', true) || jsonb_build_object('label', to_char(v_m, 'FMMonth')),
    'last_month', v_last || jsonb_build_object('label', to_char(v_lm, 'FMMonth'),
        'paid', (select coalesce(sum(amount), 0) from rider_payouts where rider_id = r.user_id and month = v_lm)),
    'days', (select coalesce(jsonb_agg(jsonb_build_object('day', d::date, 'orders', (select orders from rider_work(r.user_id,
                  d::timestamp at time zone 'Asia/Kolkata', (d + interval '1 day')::timestamp at time zone 'Asia/Kolkata'))) order by d), '[]')
             from generate_series(v_today - 6, v_today, interval '1 day') d),
    'payouts', (select coalesce(jsonb_agg(jsonb_build_object('month', month, 'amount', amount, 'note', note, 'paid_at', paid_at) order by paid_at desc), '[]')
                from (select * from rider_payouts where rider_id = r.user_id order by paid_at desc limit 12) p));
end $$;
grant execute on function partner_earnings() to authenticated;

-- Owner: set one rider's pay.
create or replace function admin_set_rider_pay(p_id uuid, p_type text, p_salary numeric, p_rate numeric, p_pay_day int default 1)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  if p_type not in ('salary', 'per_order', 'both') then raise exception 'Pick salary, per order, or both.'; end if;
  if coalesce(p_salary, 0) < 0 or coalesce(p_rate, 0) < 0 then raise exception 'Amounts can''t be negative.'; end if;
  update riders set pay_type = p_type, monthly_salary = coalesce(p_salary, 0), per_order_rate = coalesce(p_rate, 0),
    pay_day = greatest(1, least(28, coalesce(p_pay_day, 1)))
  where user_id = p_id;
  if not found then raise exception 'Rider not found.'; end if;
  perform ops_log('owner', p_id, 'pay_set', '', null,
    p_type || ' · salary ' || coalesce(p_salary, 0) || ' · per order ' || coalesce(p_rate, 0) || ' · pay day ' || coalesce(p_pay_day, 1));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function admin_set_rider_pay(uuid, text, numeric, numeric, int) to authenticated;

-- Owner: every rider's pay for a month (p_month = any day in it; null = this month).
create or replace function admin_rider_pay_board(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_m date := date_trunc('month', coalesce(p_month, (now() at time zone 'Asia/Kolkata')::date))::date;
  v_from timestamptz := v_m::timestamp at time zone 'Asia/Kolkata';
  v_to timestamptz := (v_m + interval '1 month')::timestamp at time zone 'Asia/Kolkata';
  v_today timestamptz := ((now() at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata';
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  return jsonb_build_object('month', v_m, 'label', to_char(v_m, 'FMMonth YYYY'), 'riders', (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.user_id, 'name', r.name, 'phone', r.phone, 'active', r.active, 'role', r.role,
      'pay_type', r.pay_type, 'monthly_salary', r.monthly_salary, 'per_order_rate', r.per_order_rate, 'pay_day', r.pay_day,
      'today', rider_pay_json(r, v_today, now() + interval '1 minute', false),
      'month', rider_pay_json(r, v_from, v_to, true),
      'last_month', rider_pay_json(r, v_from - (v_to - v_from), v_from, true),
      'paid', (select coalesce(sum(amount), 0) from rider_payouts p where p.rider_id = r.user_id and p.month = v_m),
      'payouts', (select coalesce(jsonb_agg(jsonb_build_object('amount', amount, 'note', note, 'paid_at', paid_at) order by paid_at desc), '[]')
                  from rider_payouts p where p.rider_id = r.user_id and p.month = v_m)
    ) order by r.active desc, r.name), '[]') from riders r));
end $$;
grant execute on function admin_rider_pay_board(date) to authenticated;

-- Owner: record a payment for a rider's month.
create or replace function admin_rider_mark_paid(p_id uuid, p_month date, p_amount numeric, p_note text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_m date := date_trunc('month', p_month)::date;
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Write the amount paid.'; end if;
  if not exists (select 1 from riders where user_id = p_id) then raise exception 'Rider not found.'; end if;
  insert into rider_payouts (rider_id, month, amount, note, paid_by) values (p_id, v_m, p_amount, left(coalesce(p_note, ''), 200), auth.uid());
  perform ops_log('owner', p_id, 'paid', '', null, 'Paid ' || p_amount || ' for ' || to_char(v_m, 'Mon YYYY'));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function admin_rider_mark_paid(uuid, date, numeric, text) to authenticated;
