-- Update 136: the full story of every order, and Hisaab's delivery days written by themselves.
--  1. order_steps: every step of a grocery or food order (placed, taken, taken over, given back, restaurant has it,
--     on the way, picked up, delivered, cancelled): when, which account, and from which phone. The phone is what the
--     request itself says (its browser line), so no app update is needed.
--  2. Admin → Delivery → Who delivered: every delivered order of any dates with the account, the phone and the story.
--  3. Hisaab: "Delivered" ticks the order for that account's person by itself. An account is matched to the person of
--     the same name; a new rider gets a new person. Several accounts can be one person (an old and a new login).
--  4. Orders ticked by hand before are NOT changed. The owner can compare them with the accounts, change them, and
--     put them back.
-- Run once in Supabase → SQL Editor, after 112 and 121. Safe to run again.

/* ---------- 1. the steps ---------- */

create table if not exists public.order_steps (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null check (kind in ('grocery', 'food')),
  order_id uuid not null,
  order_number text not null default '',
  step text not null,
  actor_id uuid,
  actor_name text not null default '',
  actor_role text not null default '',
  rider_id uuid,                          -- whose order it is after this step
  rider_name text not null default '',
  from_name text not null default '',     -- taken over from / given back by
  session_id uuid,                        -- one login on one phone
  phone text not null default '',         -- "RMX3660", "iPhone", "Windows computer"; '' = not known
  via text not null default ''            -- Partner app / Partner app (call screen) / Browser
);
create index if not exists order_steps_order_idx on public.order_steps (order_id, at);
create index if not exists order_steps_at_idx on public.order_steps (at);
alter table public.order_steps enable row level security;
revoke all on public.order_steps from anon, authenticated;

-- "RMX3660" from a browser line. '' when it does not say.
create or replace function public.phone_from_ua(p_ua text) returns text
language sql immutable set search_path = public as $$
  select case
    when p_ua ~ 'iPhone' then 'iPhone'
    when p_ua ~ 'iPad' then 'iPad'
    when p_ua ~ 'Android' then coalesce(nullif(nullif(btrim(regexp_replace(coalesce(substring(p_ua from 'Android [0-9.]+; ([^;)]+)'), ''), '\s*Build/.*$', '')), 'K'), ''), 'Android phone')
    when p_ua ~ 'Windows' then 'Windows computer'
    when p_ua ~ 'Macintosh' then 'Mac computer'
    else '' end
$$;

-- Who is doing this and from which phone, read from the request.
create or replace function public.step_actor() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_ua text := '';
  v_sid uuid;
  v_phone text;
  v_via text := '';
  v_name text;
  v_role text;
begin
  begin v_ua := coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'user-agent', ''); exception when others then v_ua := ''; end;
  begin v_sid := nullif(auth.jwt() ->> 'session_id', '')::uuid; exception when others then v_sid := null; end;
  if v_uid is null then return jsonb_build_object('name', 'System', 'role', 'system', 'phone', '', 'via', ''); end if;

  select name, role into v_name, v_role from riders where user_id = v_uid;
  if is_admin() then
    v_role := 'owner'; v_name := 'Owner';
  elsif v_role is null then
    select name into v_name from restaurant_logins where user_id = v_uid limit 1;
    if found then v_role := 'restaurant'; else v_role := 'customer'; v_name := 'Customer'; end if;
  end if;

  v_phone := phone_from_ua(v_ua);
  if v_ua ~* 'okhttp|CFNetwork|Darwin' then
    -- The ringing call screen has a login of its own, made together with the page's login on the same phone.
    v_via := 'Partner app (call screen)';
    select phone_from_ua(s.user_agent) into v_phone from auth.sessions s
      join auth.sessions me on me.id = v_sid
     where s.user_id = v_uid and s.id <> me.id and phone_from_ua(s.user_agent) <> ''
       and abs(extract(epoch from s.created_at - me.created_at)) < 600
     order by abs(extract(epoch from s.created_at - me.created_at)) limit 1;
  elsif v_ua ~ '; wv\)|JholzoPartner' then v_via := 'Partner app';
  elsif v_ua <> '' then v_via := 'Browser';
  end if;
  return jsonb_build_object('id', v_uid, 'name', coalesce(nullif(btrim(v_name), ''), v_role), 'role', v_role, 'sid', v_sid,
                            'phone', coalesce(v_phone, ''), 'via', v_via);
end
$$;

create or replace function public.order_step_add(p_kind text, p_order uuid, p_number text, p_step text, p_rider uuid, p_from uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  a jsonb := step_actor();
begin
  insert into order_steps (kind, order_id, order_number, step, actor_id, actor_name, actor_role, rider_id, rider_name, from_name, session_id, phone, via)
  values (p_kind, p_order, coalesce(p_number, ''), p_step, (a ->> 'id')::uuid, a ->> 'name', a ->> 'role',
          p_rider, coalesce((select name from riders where user_id = p_rider), ''), coalesce((select name from riders where user_id = p_from), ''),
          (a ->> 'sid')::uuid, a ->> 'phone', a ->> 'via');
end
$$;

create or replace function public.orders_step_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_kind text := case when tg_table_name = 'food_orders' then 'food' else 'grocery' end;
  n jsonb := to_jsonb(new);
  o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  v_stage text := case when tg_table_name = 'food_orders' then 'rider_stage' else 'dispatch' end;
begin
  if tg_op = 'INSERT' then
    perform order_step_add(v_kind, new.id, new.order_number, 'placed', null);
  end if;
  if new.rider_id is distinct from (o ->> 'rider_id')::uuid then
    perform order_step_add(v_kind, new.id, new.order_number,
      case when new.rider_id is null then 'gave_back'
           when new.rider_id is distinct from auth.uid() then 'given_to'
           when o ->> 'rider_id' is null then 'took' else 'took_over' end,
      new.rider_id, (o ->> 'rider_id')::uuid);
  end if;
  if coalesce(n ->> v_stage, '') is distinct from coalesce(o ->> v_stage, '') and coalesce(n ->> v_stage, '') <> '' then
    perform order_step_add(v_kind, new.id, new.order_number, n ->> v_stage, new.rider_id);
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    perform order_step_add(v_kind, new.id, new.order_number,
      case when new.status in ('completed', 'delivered') then 'delivered'
           when old.status in ('completed', 'delivered') then 'undone'
           when new.status = 'confirmed' and v_kind = 'food' then 'restaurant_has'
           else new.status end, new.rider_id);
  end if;
  return null;
exception when others then
  return null;   -- the log never stops an order
end
$$;
drop trigger if exists orders_step_log on public.orders;
create trigger orders_step_log after insert or update of status, rider_id, dispatch on public.orders
  for each row execute function public.orders_step_log();
drop trigger if exists food_orders_step_log on public.food_orders;
create trigger food_orders_step_log after insert or update of status, rider_id, rider_stage on public.food_orders
  for each row execute function public.orders_step_log();

-- Orders from before this update: their steps from the activity log (who and when; the phone was not kept then).
insert into order_steps (at, kind, order_id, order_number, step, actor_id, actor_name, actor_role, rider_id, rider_name, from_name)
select x.at, x.kind, x.order_id, x.num, x.step, x.actor_id, x.actor_name, x.actor_role, x.rider, coalesce((select name from riders r where r.user_id = x.rider), ''),
       coalesce((select name from riders r where r.user_id = x.was), '')
from (
  select a.at, case when a.entity = 'orders' then 'grocery' else 'food' end kind, a.entity_id::uuid order_id, a.label num,
         a.actor_id, case when a.actor_role = 'owner' then 'Owner' else a.actor_name end actor_name, a.actor_role, c.step, c.rider, c.was, c.n
  from admin_activity a
  cross join lateral (
    select 1 n, case when a.changes -> 'rider_id' ->> 1 is null then 'gave_back'
                     when a.changes -> 'rider_id' ->> 1 <> a.actor_id::text then 'given_to'
                     when a.changes -> 'rider_id' ->> 0 is null then 'took' else 'took_over' end step,
           (select r.user_id from riders r where r.user_id::text = a.changes -> 'rider_id' ->> 1) rider,
           (select r.user_id from riders r where r.user_id::text = a.changes -> 'rider_id' ->> 0) was
     where jsonb_typeof(a.changes -> 'rider_id') = 'array'
    union all
    select 2, a.changes -> 'dispatch' ->> 1, null, null
     where jsonb_typeof(a.changes -> 'dispatch') = 'array' and coalesce(a.changes -> 'dispatch' ->> 1, '') <> ''
    union all
    select 3, case when s.new in ('completed', 'delivered') then 'delivered' when s.old in ('completed', 'delivered') then 'undone'
                   when s.new = 'confirmed' and a.entity = 'food_orders' then 'restaurant_has' else s.new end, null, null
      from (select a.changes -> 'status' ->> 0 old, a.changes -> 'status' ->> 1 new) s
     where jsonb_typeof(a.changes -> 'status') = 'array' and s.new is not null
  ) c
  where a.entity in ('orders', 'food_orders') and a.action = 'update' and a.entity_id ~ '^[0-9a-f-]{36}$'
) x
where not exists (select 1 from order_steps)   -- only the first time this runs
order by x.at, x.n;

/* ---------- 3. Hisaab by itself ---------- */

create table if not exists public.book_logins (
  rider_id uuid primary key references auth.users on delete cascade,
  person_id uuid references public.book_people on delete cascade,   -- null: the owner said "nobody", don't count it
  created_at timestamptz not null default now()
);
create index if not exists book_logins_person_idx on public.book_logins (person_id);
alter table public.book_logins enable row level security;
revoke all on public.book_logins from anon, authenticated;
insert into book_logins (rider_id, person_id) select rider_id, id from book_people where rider_id is not null on conflict (rider_id) do nothing;

alter table public.book_deliveries add column if not exists by_hand boolean not null default true;
alter table public.book_deliveries add column if not exists was_person_id uuid references public.book_people on delete set null;

-- Any write that is not the automatic one is the owner's own choice.
create or replace function public.book_deliveries_hand() returns trigger
language plpgsql set search_path = public as $$
begin
  if coalesce(current_setting('jholzo.auto_tick', true), '') <> 'on' then
    new.by_hand := true;
    new.was_person_id := null;
  end if;
  return new;
end
$$;
drop trigger if exists book_deliveries_hand on public.book_deliveries;
create trigger book_deliveries_hand before insert or update on public.book_deliveries
  for each row execute function public.book_deliveries_hand();

-- The Hisaab person of an account: the owner's choice, else the one person with the same name. Null: nobody fits.
create or replace function public.book_person_of(p_rider uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from book_logins where rider_id = p_rider) then (select person_id from book_logins where rider_id = p_rider)
    else (select (array_agg(p.id))[1] from book_people p join riders r on r.user_id = p_rider
           where p.active and lower(btrim(p.name)) = lower(btrim(r.name)) having count(*) = 1) end
$$;

-- The same, and a rider nobody fits gets a new person.
create or replace function public.book_person_make(p_rider uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v uuid;
  r riders;
begin
  if exists (select 1 from book_logins where rider_id = p_rider) then return (select person_id from book_logins where rider_id = p_rider); end if;
  select * into r from riders where user_id = p_rider and role = 'rider';
  if r.user_id is null then return null; end if;
  perform pg_advisory_xact_lock(hashtext('book_person_make'));
  v := book_person_of(p_rider);
  if v is null then
    insert into book_people (name, role, phone) values (left(coalesce(nullif(btrim(r.name), ''), 'New rider'), 60), 'delivery', left(coalesce(r.phone, ''), 20)) returning id into v;
  end if;
  insert into book_logins (rider_id, person_id) values (p_rider, v) on conflict (rider_id) do update set person_id = coalesce(book_logins.person_id, excluded.person_id);
  return v;
end
$$;

-- A rider's name written later ("XYZ" → "Rahul") also changes the person that was made for that account.
create or replace function public.riders_name_to_book() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update book_people p set name = left(btrim(new.name), 60)
   where p.name = left(btrim(old.name), 60) and btrim(new.name) <> ''
     and (select count(*) from book_logins l where l.person_id = p.id) = 1
     and exists (select 1 from book_logins l where l.person_id = p.id and l.rider_id = new.user_id);
  return null;
exception when others then return null;
end
$$;
drop trigger if exists riders_name_to_book on public.riders;
create trigger riders_name_to_book after update of name on public.riders
  for each row when (old.name is distinct from new.name) execute function public.riders_name_to_book();

-- Whose delivery it is: the rider account that tapped Delivered; when the owner or the desk tapped it, the rider who had it.
create or replace function public.delivery_account(p_delivered_by uuid, p_rider uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from riders where user_id = p_delivered_by and role = 'rider') then p_delivered_by else coalesce(p_rider, p_delivered_by) end
$$;

create or replace function public.book_auto_tick(p_kind text, p_order_id uuid, p_number text, p_rider uuid, p_at timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_person uuid := case when p_rider is not null then book_person_make(p_rider) end;
begin
  if v_person is null then return; end if;
  perform set_config('jholzo.auto_tick', 'on', true);
  insert into book_deliveries (order_kind, order_id, order_number, day, person_id, by_hand)
  values (p_kind, p_order_id, coalesce(p_number, ''), (coalesce(p_at, now()) at time zone 'Asia/Kolkata')::date, v_person, false)
  on conflict (order_kind, order_id) do nothing;   -- never over the owner's own tick
  perform set_config('jholzo.auto_tick', '', true);
end
$$;

create or replace function public.orders_book_tick() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'completed' and old.status is distinct from 'completed' then
    perform book_auto_tick('grocery', new.id, new.order_number, delivery_account(new.delivered_by, new.rider_id), new.completed_at);
  elsif old.status = 'completed' and new.status is distinct from 'completed' then
    delete from book_deliveries where order_kind = 'grocery' and order_id = new.id and not by_hand;   -- "Delivered" undone
  end if;
  return null;
exception when others then
  return null;   -- the day book must never stop a delivery
end
$$;
create or replace function public.food_orders_book_tick() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'delivered' and old.status is distinct from 'delivered' then
    perform book_auto_tick('food', new.id, new.order_number, delivery_account(new.delivered_by, new.rider_id), new.delivered_at);
  elsif old.status = 'delivered' and new.status is distinct from 'delivered' then
    delete from book_deliveries where order_kind = 'food' and order_id = new.id and not by_hand;
  end if;
  return null;
exception when others then
  return null;
end
$$;

-- Every delivered order of these India dates with its account and its person. Used by the pages below.
create or replace function public.delivered_orders(p_from date, p_to date)
returns table (kind text, id uuid, num text, at timestamptz, day date, total numeric, payment text, cash numeric, customer text, place text,
               account uuid, tapped_by uuid)
language sql stable security definer set search_path = public as $$
  select 'grocery', o.id, o.order_number, coalesce(o.completed_at, o.created_at), (coalesce(o.completed_at, o.created_at) at time zone 'Asia/Kolkata')::date,
         o.total::numeric, o.payment_method, (case when o.payment_method = 'cash' then coalesce(nullif(o.cash_collected, 0), o.total) else 0 end)::numeric,
         o.customer_name, o.area, delivery_account(o.delivered_by, o.rider_id), o.delivered_by
    from orders o where o.status = 'completed'
     and coalesce(o.completed_at, o.created_at) >= (p_from::timestamp at time zone 'Asia/Kolkata')
     and coalesce(o.completed_at, o.created_at) < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata')
  union all
  select 'food', f.id, f.order_number, coalesce(f.delivered_at, f.created_at), (coalesce(f.delivered_at, f.created_at) at time zone 'Asia/Kolkata')::date,
         f.total::numeric, f.payment_method, (case when f.payment_method = 'cash' then f.total else 0 end)::numeric,
         f.customer_name, f.restaurant_name, delivery_account(f.delivered_by, f.rider_id), f.delivered_by
    from food_orders f where f.status = 'delivered'
     and coalesce(f.delivered_at, f.created_at) >= (p_from::timestamp at time zone 'Asia/Kolkata')
     and coalesce(f.delivered_at, f.created_at) < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata')
$$;

-- Hand ticks that don't agree with the account that delivered. p_do: '' only looks, 'change' follows the accounts,
-- 'back' puts the owner's own ticks back.
create or replace function public.book_compare_days(p_from date, p_to date, p_do text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v jsonb;
  n int := 0;
  v_back int;
begin
  if not is_admin() then raise exception 'Only the owner can do this.'; end if;
  if p_from is null or p_to < p_from or p_to - p_from > 400 then raise exception 'Pick up to 400 days.'; end if;
  perform set_config('jholzo.auto_tick', 'on', true);
  if p_do = 'back' then
    update book_deliveries set person_id = was_person_id, was_person_id = null, by_hand = true where day between p_from and p_to and was_person_id is not null;
    get diagnostics n = row_count;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'kind', d.kind, 'id', d.id, 'number', d.num, 'account', r.name,
           'now', coalesce(bp.name, ''), 'to', tp.name, 'to_id', tp.id) order by d.day desc, d.at), '[]') into v
    from delivered_orders(p_from, p_to) d
    join riders r on r.user_id = d.account
    join book_people tp on tp.id = book_person_of(d.account)
    left join book_deliveries bd on bd.order_kind = d.kind and bd.order_id = d.id
    left join book_people bp on bp.id = bd.person_id
   where bd.person_id is distinct from tp.id;
  if p_do = 'change' then
    insert into book_deliveries as b (order_kind, order_id, order_number, day, person_id, by_hand)
    select x ->> 'kind', (x ->> 'id')::uuid, x ->> 'number', (x ->> 'day')::date, (x ->> 'to_id')::uuid, false from jsonb_array_elements(v) x
    on conflict (order_kind, order_id) do update set was_person_id = coalesce(b.was_person_id, b.person_id), person_id = excluded.person_id, by_hand = false;
    get diagnostics n = row_count;
  end if;
  perform set_config('jholzo.auto_tick', '', true);
  select count(*) into v_back from book_deliveries where day between p_from and p_to and was_person_id is not null;
  return jsonb_build_object('rows', v, 'changed', n, 'can_go_back', v_back);
end
$$;

-- Which person an account is in Hisaab (null: nobody, its deliveries are not counted).
create or replace function public.book_link_login(p_rider uuid, p_person uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner can do this.'; end if;
  if not exists (select 1 from riders where user_id = p_rider) then raise exception 'This account was not found.'; end if;
  insert into book_logins (rider_id, person_id) values (p_rider, p_person) on conflict (rider_id) do update set person_id = excluded.person_id;
end
$$;

/* ---------- 2. the page ---------- */

create or replace function public.admin_delivery_log(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner can see this.'; end if;
  if p_from is null or p_to < p_from or p_to - p_from > 400 then raise exception 'Pick up to 400 days.'; end if;
  return jsonb_build_object(
    'orders', (select coalesce(jsonb_agg(jsonb_build_object(
        'kind', d.kind, 'id', d.id, 'number', d.num, 'at', d.at, 'day', d.day, 'total', d.total, 'payment', d.payment, 'cash', d.cash,
        'customer', d.customer, 'place', d.place, 'account_id', d.account, 'account', coalesce(r.name, 'Not known'),
        'tapped_by', case when d.tapped_by is distinct from d.account then coalesce((select name from riders where user_id = d.tapped_by), 'Owner') else '' end,
        'person', coalesce(bp.name, ''), 'by_hand', coalesce(bd.by_hand, false),
        'phone', coalesce(s.phone, ''), 'takes', coalesce(s.takes, 0), 'takers', coalesce(s.takers, '[]'::jsonb),
        'way_by', coalesce(s.way_by, ''), 'way_at', s.way_at) order by d.at desc), '[]')
      from delivered_orders(p_from, p_to) d
      left join riders r on r.user_id = d.account
      left join book_deliveries bd on bd.order_kind = d.kind and bd.order_id = d.id
      left join book_people bp on bp.id = bd.person_id
      left join lateral (
        select (array_agg(x.phone order by x.at desc) filter (where x.step = 'delivered'))[1] phone,
               count(*) filter (where x.step in ('took', 'took_over', 'given_to')) takes,
               to_jsonb(array_agg(x.rider_name order by x.at, x.id) filter (where x.step in ('took', 'took_over', 'given_to'))) takers,
               (array_agg(x.actor_name order by x.at desc) filter (where x.step in ('on_the_way', 'picked')))[1] way_by,
               max(x.at) filter (where x.step in ('on_the_way', 'picked')) way_at
          from order_steps x where x.order_id = d.id) s on true),
    -- What each rider account did in these days, delivered or not.
    'accounts', (select coalesce(jsonb_agg(jsonb_build_object('id', a.actor_id, 'name', r.name, 'active', r.active, 'took', a.took, 'took_over', a.took_over,
                          'gave_back', a.gave_back, 'on_the_way', a.way, 'delivered', a.delivered, 'phones', a.phones) order by a.delivered desc, r.name), '[]')
      from (select q.actor_id, sum(q.took) took, sum(q.took_over) took_over, sum(q.gave_back) gave_back, sum(q.way) way, sum(q.delivered) delivered,
                   coalesce(jsonb_agg(jsonb_build_object('phone', q.phone, 'delivered', q.delivered, 'steps', q.steps, 'last', q.last) order by q.delivered desc, q.last desc) filter (where q.phone <> ''), '[]') phones
              from (select actor_id, phone, count(*) steps, max(at) last, count(*) filter (where step = 'took') took, count(*) filter (where step = 'took_over') took_over,
                           count(*) filter (where step = 'gave_back') gave_back, count(*) filter (where step in ('on_the_way', 'picked')) way, count(*) filter (where step = 'delivered') delivered
                      from order_steps where actor_role = 'rider' and at >= (p_from::timestamp at time zone 'Asia/Kolkata') and at < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata')
                     group by 1, 2) q group by 1) a
      join riders r on r.user_id = a.actor_id));
end
$$;

-- Everything about one order, by its number ("DG-1200", or only "1200").
create or replace function public.admin_order_story(p_number text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v text := upper(btrim(coalesce(p_number, '')));
begin
  if not is_admin() then raise exception 'Only the owner can see this.'; end if;
  if v !~ '^([A-Z]+-)?[A-Z]?[0-9]{1,9}$' then raise exception 'Write the order number, like DG-1200.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('kind', t.kind, 'id', t.id, 'number', t.num, 'status', t.status, 'created_at', t.created_at, 'total', t.total,
      'payment', t.payment, 'customer', t.customer, 'customer_phone', t.cphone, 'place', t.place, 'rider', coalesce((select name from riders where user_id = t.rider), ''),
      'cancel_reason', t.reason, 'person', coalesce((select p.name from book_deliveries b join book_people p on p.id = b.person_id where b.order_kind = t.kind and b.order_id = t.id), ''),
      'photo', t.photo, 'items', t.items,
      'steps', (select coalesce(jsonb_agg(to_jsonb(z) - 'ord' order by z.at, z.ord), '[]') from (
          select t.created_at at, 0::bigint ord, 'placed' step, t.customer who, 'customer' role, '' rider, '' from_name, '' phone, '' via, '' note
           where not exists (select 1 from order_steps s where s.order_id = t.id and s.step = 'placed')
          union all
          select s.at, s.id, s.step, case when s.step = 'placed' and s.actor_role in ('customer', 'system') then t.customer else s.actor_name end, s.actor_role, s.rider_name, s.from_name, s.phone, s.via, ''
            from order_steps s where s.order_id = t.id
          union all
          select e.at, e.id, e.event, coalesce(e.rider_name, ''), 'rider', '', '', '', '', coalesce(e.note, '')
            from delivery_events e where e.order_id = t.id and e.event <> 'take_over') z)) order by t.created_at desc), '[]')
    from (
      select 'grocery' kind, o.id, o.order_number num, o.status, o.created_at, o.total, o.payment_method payment, o.customer_name customer, o.customer_phone cphone, o.area place, o.rider_id rider,
             o.cancel_reason reason, coalesce(o.delivery_photo, '') photo,
             (select coalesce(jsonb_agg(i.name_snapshot || ' ×' || i.quantity), '[]') from order_items i where i.order_id = o.id) items
        from orders o where upper(o.order_number) = v or (v ~ '^[0-9]+$' and upper(o.order_number) like '%-' || v)
      union all
      select 'food', f.id, f.order_number, f.status, f.created_at, f.total, f.payment_method, f.customer_name, f.customer_phone, f.restaurant_name, f.rider_id, f.cancel_reason, '', null
        from food_orders f where upper(f.order_number) = v or (v ~ '^[0-9]+$' and upper(f.order_number) like '%-' || v)
    ) t);
end
$$;

-- The accounts with their Hisaab person (replaces update 112's: several accounts can now be one person).
create or replace function public.admin_rider_links() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner can see this.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('rider_id', r.user_id, 'name', r.name, 'role', r.role, 'active', r.active, 'email', u.email,
            'person_id', book_person_of(r.user_id), 'nobody', exists (select 1 from book_logins l where l.rider_id = r.user_id and l.person_id is null),
            'chosen', exists (select 1 from book_logins l where l.rider_id = r.user_id)) order by r.active desc, r.name), '[]')
          from riders r join auth.users u on u.id = r.user_id where r.role = 'rider');
end
$$;
-- The old page's link button, for an Admin tab still open from before.
create or replace function public.book_link_rider(p_person uuid, p_rider uuid) returns int
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner can do this.'; end if;
  if p_rider is null then delete from book_logins where person_id = p_person; else perform book_link_login(p_rider, p_person); end if;
  return 0;
end
$$;

revoke execute on function public.phone_from_ua(text), public.step_actor(), public.order_step_add(text, uuid, text, text, uuid, uuid), public.orders_step_log(),
  public.book_deliveries_hand(), public.book_person_of(uuid), public.book_person_make(uuid), public.riders_name_to_book(), public.delivery_account(uuid, uuid),
  public.book_auto_tick(text, uuid, text, uuid, timestamptz), public.orders_book_tick(), public.food_orders_book_tick(), public.delivered_orders(date, date)
  from public, anon, authenticated;
revoke execute on function public.book_compare_days(date, date, text), public.book_link_login(uuid, uuid), public.admin_delivery_log(date, date),
  public.admin_order_story(text), public.admin_rider_links(), public.book_link_rider(uuid, uuid) from public, anon;
grant execute on function public.book_compare_days(date, date, text), public.book_link_login(uuid, uuid), public.admin_delivery_log(date, date),
  public.admin_order_story(text), public.admin_rider_links(), public.book_link_rider(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
