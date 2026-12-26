-- Update 149: a manager who runs everything while the owner is away.
--  * A manager logs in on /manage with their own phone number and an OTP, and may do what the owner may do: orders,
--    restaurants, timings, dish and product prices, riders, payments, the money pages.
--  * Locked for a manager, in the database itself: the delivery charges and every other setting that is not in the list
--    in manager_settings_lock() below, the app part (banners, notifications, WhatsApp offers, app update, maintenance),
--    the owner's login, the managers, the store's name. Deleting orders for good still needs the delete code.
--  * Both can be logged in together: a manager's login never logs the owner out.
--  * The activity log shows what the manager changed, under the manager's name.
--  * A restaurant can be closed for an hour or for today from Admin (before: only the restaurant itself could); it opens
--    again by itself.
-- How it works: is_admin(), asked everywhere, now says yes to the owner or an active manager; is_owner() is the old
-- is_admin(), used only for the few things above. Asked directly from outside (/rpc/is_admin), it still means the owner:
-- that is how the server functions that send notifications and WhatsApp offers check who is calling.
-- Run once in Supabase → SQL Editor, after 141. Safe to run again. If 095, 072 or 147 is ever run again, run this after it.
-- With more than one town (update 147), afterwards:  select * from town_tools.sync('bokakhat');

create table if not exists public.managers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  phone text not null unique check (phone ~ '^[6-9][0-9]{9}$'),
  active boolean not null default true,
  user_id uuid,                    -- the login that last passed the OTP for this number
  logged_in_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.managers enable row level security;
-- No policies: only the functions below read and write it.
revoke all on public.managers from public, anon, authenticated;

/* ---------- who is who ---------- */

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when (select phone from owner_login where id = 1) is not null
      then auth.uid() is not null and auth.uid() = (select current_uid from owner_login where id = 1)
    else exists (select 1 from admins where user_id = auth.uid())
  end
$$;

create or replace function public.is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from managers where user_id = auth.uid() and active)
$$;
revoke all on function public.is_owner(), public.is_manager() from public;
grant execute on function public.is_owner(), public.is_manager() to anon, authenticated;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select is_owner() or (is_manager() and coalesce(current_setting('request.path', true), '') <> '/rpc/is_admin')
$$;

/* ---------- the owner's own login: the owner only ---------- */

create or replace function public.owner_login_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  o owner_login;
begin
  if not is_owner() then raise exception 'Owner only.'; end if;
  select * into o from owner_login where id = 1;
  return jsonb_build_object('otp', o.phone is not null, 'phone_end', right(coalesce(o.phone, ''), 4), 'since', o.claimed_at);
end
$$;

create or replace function public.owner_set_phone(p_phone text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'Owner only.'; end if;
  if coalesce(p_phone, '') !~ '^[6-9][0-9]{9}$' then raise exception 'Enter a valid 10-digit mobile number.'; end if;
  if exists (select 1 from managers where phone = p_phone) then raise exception 'This number is a manager''s. Remove the manager first.'; end if;
  if not owner_fresh_otp(p_phone) then raise exception 'Verify the OTP for this number first.'; end if;
  update owner_login set phone = p_phone, current_uid = auth.uid(), claimed_at = now() where id = 1;
  -- The same OTP can't be used again.
  update verified_phones set verified_at = now() - interval '1 day' where user_id = auth.uid() and phone = p_phone;
end
$$;

/* ---------- a manager's login: number + OTP, on the same login page ---------- */

create or replace function public.manager_phone_ok(p_phone text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from managers where phone = p_phone and active)
$$;
revoke all on function public.manager_phone_ok(text) from public;
grant execute on function public.manager_phone_ok(text) to anon, authenticated;

-- After the OTP: this login is the manager's. Their login on another phone stops; the owner's is not touched.
create or replace function public.manager_otp_login(p_phone text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please reload the page and try again.'; end if;
  if not manager_phone_ok(p_phone) then raise exception 'This number is not a manager''s.'; end if;
  if not owner_fresh_otp(p_phone) then raise exception 'Verify the OTP first.'; end if;
  update managers set user_id = null where user_id = auth.uid() and phone <> p_phone;
  update managers set user_id = auth.uid(), logged_in_at = now() where phone = p_phone;
  update verified_phones set verified_at = now() - interval '1 day' where user_id = auth.uid() and phone = p_phone;
end
$$;
revoke all on function public.manager_otp_login(text) from public, anon;
grant execute on function public.manager_otp_login(text) to authenticated;

/* ---------- Settings → Manager: the owner only ---------- */

create or replace function public.owner_managers() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'Owner only.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'phone', phone, 'active', active,
    'logged_in', user_id is not null, 'logged_in_at', logged_in_at) order by created_at), '[]') from managers);
end
$$;

create or replace function public.owner_manager_add(p_name text, p_phone text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v uuid;
begin
  if not is_owner() then raise exception 'Owner only.'; end if;
  if btrim(coalesce(p_name, '')) = '' then raise exception 'Write the manager''s name.'; end if;
  if coalesce(p_phone, '') !~ '^[6-9][0-9]{9}$' then raise exception 'Enter a valid 10-digit mobile number.'; end if;
  if p_phone = (select phone from owner_login where id = 1) then raise exception 'This is your own login number. Use the manager''s number.'; end if;
  insert into managers (name, phone) values (left(btrim(p_name), 60), p_phone)
  on conflict (phone) do update set name = excluded.name, active = true returning id into v;
  return v;
end
$$;

-- Off: they are out at once, on every phone. On again: they log in with a new OTP.
create or replace function public.owner_manager_active(p_id uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'Owner only.'; end if;
  update managers set active = coalesce(p_on, false), user_id = case when coalesce(p_on, false) then user_id end where id = p_id;
  if not found then raise exception 'This manager was not found.'; end if;
end
$$;

create or replace function public.owner_manager_remove(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'Owner only.'; end if;
  delete from managers where id = p_id;
end
$$;

revoke all on function public.owner_managers(), public.owner_manager_add(text, text), public.owner_manager_active(uuid, boolean),
  public.owner_manager_remove(uuid) from public, anon;
grant execute on function public.owner_managers(), public.owner_manager_add(text, text), public.owner_manager_active(uuid, boolean),
  public.owner_manager_remove(uuid) to authenticated;

/* ---------- locked for a manager ---------- */

-- Settings: a manager may change only these. Everything else (delivery charges, distances, packing, food fees and GST,
-- free delivery, rewards, UPI: cash only, the ₹1 deal, app update, maintenance, the store's name) stays as the owner
-- left it.
create or replace function public.manager_settings_lock() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v text;
begin
  if auth.uid() is null or not is_manager() or is_owner() then return new; end if;
  select n.key into v from jsonb_each(to_jsonb(new)) n
   where n.value is distinct from to_jsonb(old) -> n.key
     and n.key <> all (array['phone', 'whatsapp', 'open_time', 'close_time', 'cutoff_time', 'slot_start', 'slot_end', 'paused', 'food_on',
       'otp_required', 'otp_credits_left', 'otp_alert_at', 'otp_auto_off', 'otp_failures',
       'otp_failed_at', 'rain_on', 'rain_message', 'rain_place', 'riders_confirm', 'riders_buy', 'food_leave_minutes', 'updated_at'])
   limit 1;
  if v is not null then raise exception 'This is locked. Only the owner can change it (%).', replace(v, '_', ' '); end if;
  return new;
end
$$;
revoke all on function public.manager_settings_lock() from public, anon, authenticated;
drop trigger if exists store_name_owner_only on public.store_settings;
drop function if exists public.store_name_owner_only();
drop trigger if exists manager_settings_lock on public.store_settings;
create trigger manager_settings_lock before update on public.store_settings for each row execute function public.manager_settings_lock();

-- The app part: a manager reads it and changes nothing.
create or replace function public.manager_table_lock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and is_manager() and not is_owner() then
    raise exception 'This is locked. Only the owner can change it.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;
revoke all on function public.manager_table_lock() from public, anon, authenticated;
do $$
declare
  t text;
begin
  foreach t in array array['app_banners', 'push_campaigns', 'wa_campaigns', 'towns'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop trigger if exists manager_table_lock on public.%I', t);
    execute format('create trigger manager_table_lock before insert or update or delete on public.%I for each row execute function public.manager_table_lock()', t);
  end loop;
end
$$;
-- Restaurants: a manager changes them, switches them on and off, and never adds or deletes one.
drop trigger if exists manager_table_lock on public.food_restaurants;
create trigger manager_table_lock before insert or delete on public.food_restaurants for each row execute function public.manager_table_lock();
-- Hisaab: the owner's own books. A manager has books of their own (update 150).
do $$
declare
  t text;
begin
  foreach t in array array['book_entries', 'book_deliveries', 'book_people', 'book_notes'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('alter policy %I on public.%I using (is_owner()) with check (is_owner())', t || '_owner', t);
  end loop;
end
$$;
drop trigger if exists manager_table_lock on public.book_entries;
create trigger manager_table_lock before insert or update or delete on public.book_entries for each row execute function public.manager_table_lock();

/* ---------- Home: login SMS left, and how fast they go ---------- */

create or replace function public.desk_sms_left() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner or a manager can see this.'; end if;
  return jsonb_build_object('left', (select otp_credits_left from store_settings where id = 1),
    'per_day', (select round(count(*) / 7.0, 1) from otp_requests
      where created_at > now() - interval '7 days' and coalesce(channel, '') <> 'whatsapp' and verification_id not in ('failed', 'review')));
end
$$;
revoke all on function public.desk_sms_left() from public, anon;
grant execute on function public.desk_sms_left() to authenticated;

/* ---------- the activity log: the manager under their own name ---------- */

create or replace function public.activity_actor() returns jsonb
language sql stable security definer set search_path = public as $$
  select case
    when auth.uid() is null then null
    when is_owner() then
      jsonb_build_object('role', 'owner', 'name', coalesce(
        (select nullif(trim(r.name), '') from public.riders r where r.user_id = auth.uid()),
        (select nullif(trim(u.raw_user_meta_data ->> 'name'), '') from auth.users u where u.id = auth.uid()),
        'Owner'))
    when is_manager() then
      (select jsonb_build_object('role', 'manager', 'name', m.name) from public.managers m where m.user_id = auth.uid() and m.active limit 1)
    else (select jsonb_build_object('role', r.role, 'name', coalesce(nullif(trim(r.name), ''), nullif(r.phone, ''), r.role))
          from public.riders r where r.user_id = auth.uid() and r.active)
  end
$$;

/* ---------- a restaurant closed for an hour or for today, from Admin ---------- */

-- p_for when closing: 'hour', 'today' (opens at 6 AM, its own timings still count), '' = off until someone opens it.
create or replace function public.desk_restaurant_open(p_id uuid, p_open boolean, p_for text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r food_restaurants;
  v_local timestamp := now() at time zone 'Asia/Kolkata';
  v_until timestamptz;
begin
  if not (is_admin() or is_executive()) then raise exception 'Only the owner, a manager or an executive can do this.'; end if;
  select * into r from food_restaurants where id = p_id for update;
  if r.id is null then raise exception 'This restaurant was not found.'; end if;
  if r.status not in ('live', 'paused') and not coalesce(p_open, false) then raise exception 'This restaurant is not in the app.'; end if;
  if coalesce(p_open, false) then
    if btrim(coalesce(r.fssai_number, '')) = '' then raise exception 'Add the FSSAI number first (open the restaurant, Papers).'; end if;
    update food_restaurants set status = 'live', closed_by_restaurant = false, closed_until = null where id = p_id;
  else
    v_until := case coalesce(p_for, '')
      when 'hour' then now() + interval '1 hour'
      when 'today' then ((v_local - interval '6 hours')::date + 1 + time '06:00') at time zone 'Asia/Kolkata' end;
    update food_restaurants set status = 'paused' where id = p_id and status <> 'paused';
    -- A second step on purpose: a change of status clears these two (update 141).
    update food_restaurants set closed_by_restaurant = v_until is not null, closed_until = v_until where id = p_id;
  end if;
  select * into r from food_restaurants where id = p_id;
  return jsonb_build_object('status', r.status, 'closed_until', r.closed_until);
end
$$;
revoke all on function public.desk_restaurant_open(uuid, boolean, text) from public, anon;
grant execute on function public.desk_restaurant_open(uuid, boolean, text) to authenticated;

-- With more than one town: one manager list for every town, like the owner's login.
do $$
declare
  v text;
begin
  if to_regprocedure('town_tools.shared_tables()') is null then return; end if;
  v := pg_get_functiondef('town_tools.shared_tables()'::regprocedure);
  if position('''managers''' in v) = 0 then
    v := replace(v, '''owner_login'',', '''owner_login'', ''managers'',');
    if position('''managers''' in v) = 0 then raise exception 'shared_tables is not as expected'; end if;
    execute v;
  end if;
end
$$;

notify pgrst, 'reload schema';
