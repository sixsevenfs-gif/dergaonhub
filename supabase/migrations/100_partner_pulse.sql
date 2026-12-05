-- 100: every phone on the rider page sees each step within seconds.
-- The rider page used to check only for new orders (partner_alerts). When one phone tapped "On the way" or
-- "Delivered", the other phones logged in to the same account kept showing the old button for up to 5 minutes.
-- partner_pulse() is a tiny fingerprint (one short text) of every order's step for the day: grocery (status, on the
-- way, rider, payment, items) and food (status, rider step, rider). The page checks it every few seconds and loads
-- the orders again only when it changes.
-- Also: the Partner app (1.3) sends a note when it crashes (app version, phone model, the error), the next time it
-- opens. Admin → App → App users shows the latest ones, so the real cause can be fixed.
-- Run once in Supabase → SQL Editor, after 099. Safe to run again.

create or replace function public.partner_pulse(p_date date default null) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v_day date := coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date);
begin
  if not (is_staff() or is_desk()) then raise exception 'Delivery partners only.'; end if;
  return md5(
    coalesce((
      select string_agg(concat_ws(':', o.id, o.status, coalesce(o.dispatch, ''), coalesce(o.rider_id::text, ''),
               coalesce(o.payment_status, ''), coalesce(o.delivered_by::text, ''),
               (select count(*) from order_items i where i.order_id = o.id)), ',' order by o.id)
      from orders o
      where o.delivery_date = v_day or (o.status in ('placed', 'confirmed') and o.delivery_date < v_day)
    ), '')
    || '|' ||
    coalesce((
      select string_agg(concat_ws(':', f.id, f.status, coalesce(f.rider_stage, ''), coalesce(f.rider_id::text, '')), ',' order by f.id)
      from food_orders f
      where f.created_at > now() - interval '20 hours'
    ), ''));
end
$$;
revoke execute on function public.partner_pulse(date) from public, anon;
grant execute on function public.partner_pulse(date) to authenticated;

-- Partner app crashes (Partner 1.3).
create table if not exists public.app_crashes (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  app text not null default 'partner',
  app_version text not null default '',
  device text not null default '',
  thread text not null default '',
  happened_at timestamptz,
  user_id uuid,
  error text not null default ''
);
alter table public.app_crashes enable row level security;
revoke all on public.app_crashes from anon, authenticated;

create or replace function public.partner_crash(p_app_version text, p_device text, p_thread text, p_at bigint, p_error text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  -- At most 50 a day from everyone together, so nobody can fill the table.
  if (select count(*) from app_crashes where created_at > now() - interval '1 day') >= 50 then return; end if;
  insert into app_crashes (app_version, device, thread, happened_at, user_id, error)
  values (left(coalesce(p_app_version, ''), 40), left(coalesce(p_device, ''), 120), left(coalesce(p_thread, ''), 60),
          case when p_at > 0 then to_timestamp(p_at / 1000.0) end, auth.uid(), left(coalesce(p_error, ''), 4000));
end
$$;
revoke execute on function public.partner_crash(text, text, text, bigint, text) from public;
grant execute on function public.partner_crash(text, text, text, bigint, text) to anon, authenticated;

-- Admin → App → App users: the latest crashes (owner and desk).
create or replace function public.admin_app_crashes() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_admin() or is_desk()) then raise exception 'Not allowed.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'at', coalesce(c.happened_at, c.created_at), 'app_version', c.app_version,
            'device', c.device, 'rider', coalesce((select r.name from riders r where r.user_id = c.user_id), ''),
            'error', c.error) order by c.id desc), '[]')
          from (select * from app_crashes order by id desc limit 30) c);
end
$$;
revoke execute on function public.admin_app_crashes() from public, anon;
grant execute on function public.admin_app_crashes() to authenticated;

notify pgrst, 'reload schema';
