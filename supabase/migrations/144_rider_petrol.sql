-- Update 144: petrol on Admin → Delivery → Pay. ONLY THE OWNER sees it.
--  * Petrol per km: an amount for each km of a delivered order (the order's distance_km: the app's km from the shop to
--    the customer, one way). ₹4.5 per app km ≈ there and back at about ₹2.25 a km. 0 = no petrol for this person.
--  * Each day: the orders, where they went, the km and the petrol, rounded to ₹10. An order without km counts as 4 km.
--  * Petrol paid is written like salary and per order money ('petrol' payments, Hisaab → Petrol / Delivery).
-- Like the other amounts it has the day it starts from, so a new amount never changes days before it.
-- Run once in Supabase → SQL Editor, after 138. Safe to run again. If 138 is ever run again, run 144 after it.

alter table public.pay_rates add column if not exists petrol_per_km numeric(6, 2) not null default 0;
alter table public.pay_rates drop constraint if exists pay_rates_petrol_check;
alter table public.pay_rates add constraint pay_rates_petrol_check check (petrol_per_km between 0 and 100);

alter table public.pay_payments drop constraint if exists pay_payments_kind_check;
alter table public.pay_payments add constraint pay_payments_kind_check check (kind in ('salary', 'orders', 'petrol'));

-- One person's petrol: each day's km and ₹, today's orders one by one, what is due.
create or replace function public.pay_petrol_json(p_person uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_rate numeric := coalesce((select petrol_per_km from pay_rates where person_id = p_person and from_day <= v_today order by from_day desc limit 1), 0);
  v jsonb;
begin
  if p_person is null then
    return jsonb_build_object('petrol_per_km', 0, 'petrol_due', 0, 'petrol_ahead', 0, 'petrol_earned', 0, 'petrol_paid', 0,
      'today_km', 0, 'today_petrol', 0, 'month_km', 0, 'month_petrol', 0, 'petrol_log', '[]'::jsonb, 'today_list', '[]'::jsonb);
  end if;
  with k as (
    select b.day, b.order_kind, b.order_number, b.created_at,
           case when b.order_kind = 'food' then f.distance_km else o.distance_km end as app_km,
           case when b.order_kind = 'food' then coalesce(nullif(btrim(f.restaurant_name), ''), 'Food') else 'Grocery' end as what,
           left(coalesce(case when b.order_kind = 'food' then f.address else o.address end, ''), 80) as address,
           case when b.order_kind = 'food' then f.delivered_at end as delivered_at
      from book_deliveries b
      left join food_orders f on b.order_kind = 'food' and f.id = b.order_id
      left join orders o on b.order_kind <> 'food' and o.id = b.order_id
     where b.person_id = p_person and b.day <= v_today),
  d as (
    select day, count(*)::int as n, round(sum(coalesce(app_km, 4)), 1) as km, count(*) filter (where app_km is null)::int as no_km,
           coalesce((select x.petrol_per_km from pay_rates x where x.person_id = p_person and x.from_day <= k.day order by x.from_day desc limit 1), 0) as rate
      from k group by day),
  e as (select d.*, round(d.km * d.rate / 10) * 10 as petrol from d),
  t as (
    select coalesce((select sum(petrol) from e), 0) as earned,
           coalesce((select sum(amount) from pay_payments where person_id = p_person and kind = 'petrol'), 0) as paid)
  select jsonb_build_object(
    'petrol_per_km', v_rate,
    'petrol_earned', t.earned, 'petrol_paid', t.paid,
    'petrol_due', greatest(0, t.earned - t.paid), 'petrol_ahead', greatest(0, t.paid - t.earned),
    'today_km', coalesce((select km from e where day = v_today), 0),
    'today_petrol', coalesce((select petrol from e where day = v_today), 0),
    'month_km', coalesce((select sum(km) from e where day >= date_trunc('month', v_today)::date), 0),
    'month_petrol', coalesce((select sum(petrol) from e where day >= date_trunc('month', v_today)::date), 0),
    'petrol_log', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'km', km, 'petrol', petrol, 'no_km', no_km) order by day), '[]')
                     from e where day > v_today - 120),
    'today_list', (select coalesce(jsonb_agg(jsonb_build_object('no', order_number, 'kind', order_kind, 'what', what, 'address', address,
                     'km', app_km, 'at', coalesce(delivered_at, created_at)) order by coalesce(delivered_at, created_at)), '[]')
                     from k where day = v_today)
  ) into v from t;
  return v;
end
$$;
revoke all on function public.pay_petrol_json(uuid) from public, anon, authenticated;

-- 138's page, now with the petrol of each person.
create or replace function public.admin_pay_board() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner can see this.'; end if;
  return jsonb_build_object('today', (now() at time zone 'Asia/Kolkata')::date,
    'hour', extract(hour from now() at time zone 'Asia/Kolkata')::int,
    'people', (select coalesce(jsonb_agg(j.x order by j.name), '[]') from (
      select lower(p.name) as name, pay_person_json(p.id) || pay_petrol_json(p.id) || jsonb_build_object('person_id', p.id, 'rider_id', null, 'name', p.name, 'phone', p.phone, 'active', p.active,
               'logins', (select coalesce(jsonb_agg(r.name order by r.created_at), '[]') from riders r where r.role = 'rider' and book_person_of(r.user_id) = p.id)) as x
        from book_people p
       where p.role = 'delivery' or exists (select 1 from pay_staff s where s.person_id = p.id)
          or exists (select 1 from book_deliveries b where b.person_id = p.id)
      union all
      select lower(r.name), pay_person_json(null) || pay_petrol_json(null) || jsonb_build_object('person_id', null, 'rider_id', r.user_id, 'name', r.name, 'phone', coalesce(r.phone, ''), 'active', true, 'logins', jsonb_build_array(r.name))
        from riders r where r.role = 'rider' and r.active and book_person_of(r.user_id) is null
         and not exists (select 1 from book_logins l where l.rider_id = r.user_id)) j),
    'payers', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name), '[]') from book_people where active and role <> 'delivery'));
end
$$;

-- 138's "set pay" with petrol per km. p_petrol null = keep the petrol amount that was set before p_from.
drop function if exists public.admin_pay_set(uuid, uuid, numeric, int, date, numeric, date);
create or replace function public.admin_pay_set(p_person uuid, p_rider uuid, p_salary numeric, p_cycle int, p_count_from date, p_per_order numeric, p_from date, p_petrol numeric default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v uuid := p_person;
  v_from date := coalesce(p_from, (now() at time zone 'Asia/Kolkata')::date);
  v_petrol numeric;
begin
  if not is_admin() then raise exception 'Only the owner can do this.'; end if;
  if coalesce(p_salary, 0) not between 0 and 1000000 then raise exception 'Check the salary amount.'; end if;
  if coalesce(p_per_order, 0) not between 0 and 10000 then raise exception 'Check the amount per order.'; end if;
  if coalesce(p_petrol, 0) not between 0 and 100 then raise exception 'Petrol per km must be between 0 and 100.'; end if;
  if coalesce(p_cycle, 30) not between 1 and 365 then raise exception 'Days must be between 1 and 365.'; end if;
  if v is null then v := book_person_make(p_rider); end if;
  if v is null or not exists (select 1 from book_people where id = v) then raise exception 'This person was not found.'; end if;
  v_petrol := coalesce(p_petrol, (select petrol_per_km from pay_rates where person_id = v and from_day <= v_from order by from_day desc limit 1), 0);
  insert into pay_staff (person_id, cycle_days, count_from) values (v, coalesce(p_cycle, 30), p_count_from)
  on conflict (person_id) do update set cycle_days = excluded.cycle_days, count_from = excluded.count_from, updated_at = now();
  delete from pay_rates where person_id = v and from_day >= v_from;
  insert into pay_rates (person_id, from_day, salary, per_order, petrol_per_km) values (v, v_from, coalesce(p_salary, 0), coalesce(p_per_order, 0), v_petrol);
  return v;
end
$$;

-- 138's "save as paid", now also for petrol.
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
  if p_kind not in ('salary', 'orders', 'petrol') then raise exception 'Pick salary, per order or petrol.'; end if;
  if coalesce(p_amount, 0) <= 0 or p_amount > 1000000 then raise exception 'Write the amount paid.'; end if;
  if v_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'Pick today or a day before.'; end if;
  if coalesce(p_payer, '') <> '' then
    insert into book_entries (kind, entry_date, amount, title, note, category, person_id, from_company)
    values ('expense', v_on, p_amount,
            left(v_name || case p_kind when 'salary' then ' salary' when 'petrol' then ' petrol' else ' per order pay' end, 120), left(coalesce(p_note, ''), 200),
            case when p_kind = 'petrol' then 'Petrol / Delivery' else 'Delivery boy pay' end,
            case when p_payer = 'company' then null else p_payer::uuid end, p_payer = 'company') returning id into v_entry;
  end if;
  insert into pay_payments (person_id, kind, amount, paid_on, note, entry_id)
  values (p_person, p_kind, p_amount, v_on, left(btrim(coalesce(p_note, '')), 200), v_entry) returning id into v;
  return v;
end
$$;

revoke all on function public.admin_pay_board(), public.admin_pay_set(uuid, uuid, numeric, int, date, numeric, date, numeric),
  public.admin_pay_paid(uuid, text, numeric, date, text, text) from public, anon;
grant execute on function public.admin_pay_board(), public.admin_pay_set(uuid, uuid, numeric, int, date, numeric, date, numeric),
  public.admin_pay_paid(uuid, text, numeric, date, text, text) to authenticated;
