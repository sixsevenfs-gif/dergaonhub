-- Update 139: notifications with the customer's first name.
--  * Write {name} in the title or the message. Each phone gets its own first name ("Priya, have you eaten?").
--    A phone whose name is not known gets the second wording, without a name (title_plain, body_plain).
--  * Names come from the app login, else the customer list. "Md", "Mr", numbers and made-up names are left out.
--  * 40 notifications can wait at once (6 before), so a whole month can be planned.
--  * The list of phones comes as one JSON value: the old way stops at 1,000 phones.
-- Run once in Supabase → SQL Editor, after 078, and deploy push-notify. Safe to run again.

alter table public.push_campaigns
  add column if not exists title_plain text not null default '' check (char_length(title_plain) <= 80),
  add column if not exists body_plain text not null default '' check (char_length(body_plain) <= 300);

create or replace function public.push_first_name(p text) returns text
language plpgsql immutable set search_path = public as $$
declare
  w text;
begin
  -- Letters of English only, so the name reads the same on every phone. "Rahul123" → "Rahul".
  foreach w in array regexp_split_to_array(btrim(regexp_replace(coalesce(p, ''), '[^A-Za-z]+', ' ', 'g')), ' +') loop
    if lower(w) = any (array['md', 'mohd', 'mr', 'mrs', 'ms', 'miss', 'dr', 'er', 'sri', 'shri', 'smt', 'sir', 'madam', 'the', 'i', 'am', 'my', 'me']) then continue; end if;
    if length(w) < 3 or length(w) > 12 then return ''; end if;   -- "A Das": no safe first name
    if lower(w) !~ '[aeiouy]' or lower(w) ~ '(.)\1\1' then return ''; end if;
    if lower(w) = any (array['user', 'test', 'testing', 'guest', 'name', 'customer', 'jholzo', 'admin', 'app', 'unknown', 'none', 'null', 'abc', 'xyz', 'abcd', 'asdf', 'qwerty', 'hello', 'king', 'boss', 'queen', 'love', 'shop', 'store', 'food', 'home', 'phone', 'mobile', 'realme', 'vivo', 'oppo', 'redmi', 'samsung', 'owner', 'rider', 'lucifer', 'peasants', 'baby']) then return ''; end if;
    return initcap(lower(w));
  end loop;
  return '';
end
$$;
revoke all on function public.push_first_name(text) from public, anon, authenticated;

-- The phones of one notification, each with a first name ('' = not known). push-notify only.
create or replace function public.push_campaign_people(p_campaign uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('token', t.token, 'platform', t.platform, 'env', t.env, 'name', coalesce(nullif(i.name, ''), nullif(c.name, ''), ''))), '[]')
    from push_campaigns p
    cross join lateral push_campaign_targets(p.audience, p.phones) t
    join device_tokens d on d.token = t.token
    left join lateral (select push_first_name(a.name) as name from app_installs a where d.phone <> '' and a.phone = d.phone and push_first_name(a.name) <> '' order by a.last_seen_at desc limit 1) i on true
    left join lateral (select push_first_name(x.name) as name from customers x where d.phone <> '' and x.phone = d.phone limit 1) c on true
   where p.id = p_campaign
$$;
revoke all on function public.push_campaign_people(uuid) from public, anon, authenticated;
grant execute on function public.push_campaign_people(uuid) to service_role;

-- {name} needs the wording without a name too, so "{name}" itself can never reach a phone.
create or replace function public.push_campaign_name_check() returns trigger
language plpgsql set search_path = public as $$
begin
  if position('{name}' in new.title || new.body) > 0 then
    if btrim(new.title_plain) = '' or btrim(new.body_plain) = '' then raise exception 'Write it without the name too, for phones whose name we don''t know.'; end if;
    if position('{' in new.title_plain || new.body_plain) > 0 then raise exception 'The second wording must not have {name}.'; end if;
  end if;
  return new;
end
$$;
drop trigger if exists push_campaigns_name on public.push_campaigns;
create trigger push_campaigns_name before insert or update of title, body, title_plain, body_plain on public.push_campaigns
  for each row execute function public.push_campaign_name_check();

create or replace function public.push_campaign_schedule_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status <> 'scheduled' then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'scheduled' and new.send_at is not distinct from old.send_at then return new; end if;
  if new.send_at is null then raise exception 'Choose the date and time to send it.'; end if;
  if new.send_at < now() + interval '1 minute' then raise exception 'Choose a time at least 2 minutes from now.'; end if;
  if new.send_at > now() + interval '60 days' then raise exception 'Choose a time within the next 60 days.'; end if;
  if (select count(*) from push_campaigns where status = 'scheduled' and id <> new.id) >= 40 then
    raise exception 'You can schedule at most 40 notifications. Cancel one, or wait until one is sent.';
  end if;
  new.tries := 0;
  new.kicked_at := null;
  return new;
end
$$;

notify pgrst, 'reload schema';
