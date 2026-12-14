-- 122: SOS from the Jholzo Partner iPhone app. The rider's place goes into the log (Admin → Delivery → Log shows
-- it in red) and Telegram tells the owner at once. At most one SOS a minute per rider.
create or replace function public.partner_sos(p_kind text default 'sos', p_lat double precision default null,
  p_lng double precision default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r riders;
  v_id bigint;
begin
  select * into r from riders where user_id = auth.uid() and active;
  if not found then raise exception 'Riders only.'; end if;
  if exists (select 1 from ops_events where who_kind = 'rider' and who_id = r.user_id and kind = 'sos' and at > now() - interval '1 minute') then
    return jsonb_build_object('ok', true, 'again', true);
  end if;
  insert into ops_events (who_kind, who_id, kind, note, lat, lng)
  values ('rider', r.user_id, 'sos', left(coalesce(nullif(p_kind, 'sos'), 'SOS from the app'), 100),
          coalesce(p_lat, r.last_lat), coalesce(p_lng, r.last_lng))
  returning id into v_id;
  begin
    perform net.http_post(
      url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/telegram-notify',
      body := jsonb_build_object('kind', 'rider_sos', 'event_id', v_id),
      headers := '{"Content-Type": "application/json"}'::jsonb);
  exception when others then null;
  end;
  return jsonb_build_object('ok', true);
end
$$;
revoke all on function public.partner_sos(text, double precision, double precision) from public, anon;
grant execute on function public.partner_sos(text, double precision, double precision) to authenticated;

notify pgrst, 'reload schema';
