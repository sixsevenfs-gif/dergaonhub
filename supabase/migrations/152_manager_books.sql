-- Update 152: the manager keeps their Hisaab on the same pages as the owner: Home, Day book, Expenses, Balance, People,
-- Notes. The manager's lines are in tables of their own (mbook_*), never in the owner's (book_*).
--  * Profit is written by hand: in the Day book (for the ticked orders) or on Balance (then it adds to the balance).
--  * The delivery boys, their days and orders are the owner's list, filled in by itself (update 136), to read only.
--  * Rider pay: "also write it in Hisaab" writes in the manager's book, for salary, per order money and petrol.
--  * Day book (the owner's too): what the restaurant really gets, when its bill was changed, not the menu total.
--  * What was written with 150 and 151 is moved here. manager_entries, manager_notes and their functions stay empty and
--    unused, so the older website keeps opening; manager_hisaab() still counts the orders of each day for Admin → Manager.
-- Run once in Supabase → SQL Editor, after 151 (and 144). Safe to run again. If 144, 150 or 151 is run again, run this after it.
-- With more than one town (update 147), afterwards:  select * from town_tools.sync('bokakhat');

create table if not exists public.mbook_people (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  role text not null default 'partner' check (role in ('partner', 'delivery', 'other')),
  phone text not null default '' check (char_length(phone) <= 20),
  note text not null default '' check (char_length(note) <= 200),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  manager_id uuid unique references public.managers on delete set null      -- the manager, added by itself
);

create table if not exists public.mbook_entries (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('profit', 'expense', 'money_in', 'balance_set', 'balance_out')),
  entry_date date not null default (now() at time zone 'Asia/Kolkata')::date,
  amount numeric not null check (amount >= 0 and amount <= 100000000),
  title text not null default '' check (char_length(title) <= 120),
  note text not null default '' check (char_length(note) <= 500),
  category text not null default '' check (char_length(category) <= 40),
  person_id uuid,                                    -- in mbook_people, or a delivery boy in book_people
  from_company boolean not null default false,
  orders jsonb not null default '[]' check (jsonb_typeof(orders) = 'array'),
  pay_id uuid unique references public.pay_payments on delete cascade,       -- written by Rider pay; undone there, gone here
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check ((kind = 'expense' and (person_id is not null or from_company)) or (kind = 'money_in' and person_id is not null and not from_company)
      or (kind in ('profit', 'balance_set', 'balance_out') and not from_company))
);
create index if not exists mbook_entries_day_idx on public.mbook_entries (entry_date);

create table if not exists public.mbook_notes (
  id uuid primary key default gen_random_uuid(),
  note_date date not null default (now() at time zone 'Asia/Kolkata')::date,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  person_id uuid,
  amount numeric check (amount is null or (amount > 0 and amount <= 100000000)),
  direction text not null default 'note' check (direction in ('took', 'gave', 'note')),
  settled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check ((direction = 'note') = (amount is null))
);

do $$
declare
  t text;
begin
  foreach t in array array['mbook_people', 'mbook_entries', 'mbook_notes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_desk', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t || '_desk', t);
  end loop;
end
$$;

-- Someone with lines in the book is switched off, not deleted.
create or replace function public.mbook_person_keep() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from mbook_entries where person_id = old.id) then raise exception 'This person has lines in the book. Switch them off instead.'; end if;
  if auth.uid() is not null and old.manager_id is not null then raise exception 'This is the manager. Switch them off instead.'; end if;
  update mbook_notes set person_id = null where person_id = old.id;
  return old;
end
$$;
revoke all on function public.mbook_person_keep() from public, anon, authenticated;
drop trigger if exists mbook_person_keep on public.mbook_people;
create trigger mbook_person_keep before delete on public.mbook_people for each row execute function public.mbook_person_keep();

/* ---------- what was written before ---------- */

do $$
declare
  v_who uuid;
begin
  if exists (select 1 from manager_entries where kind = 'in' or own) then
    select id into v_who from mbook_people where role <> 'delivery' order by manager_id is null, created_at limit 1;
    if v_who is null then insert into mbook_people (name, manager_id) select name, id from managers order by created_at limit 1 returning id into v_who; end if;
    if v_who is null then insert into mbook_people (name) values ('Manager') returning id into v_who; end if;
  end if;
  with m as (delete from manager_entries returning *)
  insert into mbook_entries (id, kind, entry_date, amount, title, note, category, person_id, from_company, pay_id, created_at)
  select id, case kind when 'balance' then 'balance_set' when 'in' then 'money_in' when 'out' then 'balance_out' else kind end, day, amount,
         case when title <> '' or kind <> 'expense' then title else 'Expense' end, note,
         case when kind = 'profit' then 'Company balance' when pay_id is not null then 'Delivery boy pay' else '' end,
         case when kind = 'in' or own then v_who end, kind = 'expense' and not own, (select p.id from pay_payments p where p.id = pay_id), created_at from m;
  with m as (delete from manager_notes returning *)
  insert into mbook_notes (id, note_date, body, created_at, updated_at) select id, (created_at at time zone 'Asia/Kolkata')::date, body, created_at, updated_at from m;
  -- The book starts at zero.
  if not exists (select 1 from mbook_entries) then
    insert into mbook_entries (kind, entry_date, amount, title) values ('balance_set', least((select start_day from manager_books where id = 1), (now() at time zone 'Asia/Kolkata')::date), 0, 'Balance written');
  end if;
end
$$;

/* ---------- people and deliveries ---------- */

-- Everyone the manager can pick: the managers, whoever they added, and the delivery boys (from the owner's list, `shared`).
create or replace function public.mbook_people_list() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner or the manager can see this.'; end if;
  insert into mbook_people (name, role, phone, manager_id) select left(btrim(name), 60), 'partner', left(phone, 20), id from managers on conflict (manager_id) do nothing;
  return (select coalesce(jsonb_agg(x.j order by x.shared, x.at), '[]') from (
    select false as shared, created_at as at, to_jsonb(p) - 'manager_id' || jsonb_build_object('shared', false, 'manager', manager_id is not null) as j from mbook_people p
    union all
    select true, created_at, jsonb_build_object('id', id, 'name', name, 'role', 'delivery', 'phone', phone, 'note', '', 'active', active, 'created_at', created_at, 'shared', true, 'manager', false)
      from book_people b where role = 'delivery'
        or exists (select 1 from book_deliveries d where d.person_id = b.id and d.day >= (select start_day from manager_books where id = 1))) x);
end
$$;

create or replace function public.mbook_deliveries(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner or the manager can see this.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('order_kind', order_kind, 'order_id', order_id, 'order_number', order_number, 'day', day, 'person_id', person_id, 'by_hand', by_hand) order by day), '[]')
            from book_deliveries where day between p_from and p_to);
end
$$;
revoke all on function public.mbook_people_list(), public.mbook_deliveries(date, date) from public, anon;
grant execute on function public.mbook_people_list(), public.mbook_deliveries(date, date) to authenticated;

-- 090's list of a day's orders, with the restaurant's bill.
create or replace function public.books_orders(p_from date, p_to date default null) returns jsonb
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
        'total', f.total, 'menu_total', f.menu_total, 'restaurant_bill', f.restaurant_bill, 'restaurant', f.restaurant_name, 'status', f.status,
        'created_at', f.created_at, 'day', (f.created_at at time zone 'Asia/Kolkata')::date)
      from food_orders f
      where (f.created_at at time zone 'Asia/Kolkata')::date between p_from and v_to
        and f.status <> 'cancelled'
    ) x(o)
  ), '[]'::jsonb);
end
$$;

/* ---------- Rider pay ---------- */

drop trigger if exists pay_to_manager_book on public.pay_payments;
drop function if exists public.pay_to_manager_book();

-- 144's "save as paid". p_payer: '' = not in Hisaab, 'company', or a person. A manager, and the owner in the manager's
-- panel (p_book = 'manager'), write it in the manager's book.
drop function if exists public.admin_pay_paid(uuid, text, numeric, date, text, text);
create or replace function public.admin_pay_paid(p_person uuid, p_kind text, p_amount numeric, p_on date default null, p_note text default '', p_payer text default '', p_book text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_on date := coalesce(p_on, (now() at time zone 'Asia/Kolkata')::date);
  v_name text := (select name from book_people where id = p_person);
  v_manager boolean := p_book = 'manager' or not is_owner();
  v_title text;
  v_category text := case when p_kind = 'petrol' then 'Petrol / Delivery' else 'Delivery boy pay' end;
  v_company boolean := p_payer = 'company';
  v_payer uuid := case when coalesce(p_payer, '') not in ('', 'company') then p_payer::uuid end;
  v_entry uuid;
  v uuid;
begin
  if not is_admin() then raise exception 'Only the owner can do this.'; end if;
  if v_name is null then raise exception 'This person was not found.'; end if;
  if p_kind not in ('salary', 'orders', 'petrol') then raise exception 'Pick salary, per order or petrol.'; end if;
  if coalesce(p_amount, 0) <= 0 or p_amount > 1000000 then raise exception 'Write the amount paid.'; end if;
  if v_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'Pick today or a day before.'; end if;
  v_title := left(v_name || case p_kind when 'salary' then ' salary' when 'petrol' then ' petrol' else ' per order pay' end, 120);
  if coalesce(p_payer, '') <> '' and not v_manager then
    insert into book_entries (kind, entry_date, amount, title, note, category, person_id, from_company)
    values ('expense', v_on, p_amount, v_title, left(coalesce(p_note, ''), 200), v_category, v_payer, v_company) returning id into v_entry;
  end if;
  insert into pay_payments (person_id, kind, amount, paid_on, note, entry_id)
  values (p_person, p_kind, p_amount, v_on, left(btrim(coalesce(p_note, '')), 200), v_entry) returning id into v;
  if coalesce(p_payer, '') <> '' and v_manager then
    insert into mbook_entries (kind, entry_date, amount, title, note, category, person_id, from_company, pay_id)
    values ('expense', v_on, p_amount, v_title, left(coalesce(p_note, ''), 200), v_category, v_payer, v_company, v);
  end if;
  return v;
end
$$;
revoke all on function public.admin_pay_paid(uuid, text, numeric, date, text, text, text) from public, anon;
grant execute on function public.admin_pay_paid(uuid, text, numeric, date, text, text, text) to authenticated;

/* ---------- what the manager did ---------- */

-- 150's log, with the new book.
create or replace function public.manager_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  r jsonb := coalesce(n, o);
  a jsonb;
  v_label text;
  v_changes jsonb;
begin
  begin
    if auth.uid() is null or not is_manager() or is_owner() or (r ->> 'pay_id') is not null then return coalesce(new, old); end if;
    a := activity_actor();
    v_label := case tg_table_name
      when 'product_costs' then (select btrim(name || ' ' || coalesce(size, '')) from products where id = (r ->> 'product_id')::uuid)
      when 'pay_payments' then (select name from book_people where id = (r ->> 'person_id')::uuid)
      when 'renewals' then r ->> 'name'
      when 'mbook_entries' then case when r ->> 'kind' = 'expense' then r ->> 'title' else r ->> 'note' end
      else r ->> 'title' end;
    select coalesce(jsonb_object_agg(k, jsonb_build_array(o -> k, n -> k)), '{}') into v_changes
      from unnest(case tg_table_name when 'product_costs' then array['cost'] when 'pay_payments' then array['kind', 'amount'] when 'renewals' then array['last_paid', 'amount', 'next_due']
                    when 'mbook_entries' then array['kind', 'amount', 'entry_date', 'title', 'from_company', 'person_id'] else array['kind', 'amount'] end) k
     where o -> k is distinct from n -> k;
    if tg_op = 'UPDATE' and v_changes = '{}' then return new; end if;
    insert into admin_activity (actor_id, actor_role, actor_name, area, entity, entity_id, label, action, changes)
    values (auth.uid(), 'manager', coalesce(a ->> 'name', 'Manager'), case tg_table_name when 'product_costs' then 'catalog' else 'money' end, tg_table_name,
            coalesce(r ->> 'id', r ->> 'product_id', ''), coalesce(v_label, ''), lower(tg_op), v_changes);
  exception when others then null;   -- the log never stops the work
  end;
  return coalesce(new, old);
end
$$;
revoke all on function public.manager_log() from public, anon, authenticated;
drop trigger if exists manager_log on public.mbook_entries;
create trigger manager_log after insert or update or delete on public.mbook_entries for each row execute function public.manager_log();

notify pgrst, 'reload schema';
