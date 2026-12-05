-- 099: Jholzo Assistant, an automatic helper in Help & support (both apps, no app update needed).
-- Two engines (Admin → Support):
--   * Free bot (the default, costs nothing): answers inside the database at once, by the request's topic and the
--     customer's words (English, Hinglish or Hindi): where the order is (from the order itself), what to do when an
--     item is missing or damaged (asks which item, how many, and a photo), cancel, refund, payment, login, address,
--     store hours. It writes a one-line summary for the team.
--   * Claude AI (needs an Anthropic key, a few paise a chat): the support-ai function writes the answer, in the
--     customer's own language, for any question.
-- It never decides money: no refund, Jholzo Money, replacement, discount or cancellation; the team does that.
-- The answer shows in the apps as a reply from "Jholzo Assistant" (the apps already show team replies and send a
-- notification for them). As soon as someone from the team replies in a request, the assistant stops there.
-- Admin → Support → when it answers: Off, Only when the store is closed, or Always (on, with the free bot, after
-- this update). Claude needs the support-ai function deployed and the ANTHROPIC_API_KEY secret set in Supabase.
-- Run once in Supabase → SQL Editor, after 098. Safe to run again; nothing is deleted.

-- Added as 'always' with the free bot: on from the first run (switch it in Admin → Support).
alter table public.store_settings add column if not exists ai_support text not null default 'always';
alter table public.store_settings add column if not exists ai_engine text not null default 'bot';
do $$ begin
  alter table public.store_settings add constraint store_settings_ai_support_check check (ai_support in ('off', 'closed', 'always'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.store_settings add constraint store_settings_ai_engine_check check (ai_engine in ('bot', 'claude'));
exception when duplicate_object then null; end $$;

alter table public.support_tickets add column if not exists ai_summary text not null default '';
alter table public.support_tickets add column if not exists ai_off boolean not null default false;   -- the team took over
alter table public.support_tickets add column if not exists ai_replies int not null default 0;
alter table public.support_tickets add column if not exists ai_needs_team boolean not null default false;  -- the assistant said a person must act

-- The assistant's name in the conversation (team replies carry the staff member's name).
create or replace function public.support_ai_name() returns text language sql immutable as $$ select 'Jholzo Assistant' $$;

-- Is the assistant meant to answer right now? (Off / only while the store is closed / always.)
create or replace function public.support_ai_on_now() returns boolean
language sql stable security definer set search_path = public as $$
  select case s.ai_support
    when 'always' then true
    when 'closed' then s.open_time is null or s.close_time is null
      or (now() at time zone 'Asia/Kolkata')::time < s.open_time or (now() at time zone 'Asia/Kolkata')::time >= s.close_time
      or coalesce(s.paused, false)
    else false end
  from store_settings s where s.id = 1
$$;

-- A team reply → the assistant stops in that request.
create or replace function public.support_ai_kick() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.sender = 'support' and not new.internal and new.staff_id is not null then
    update support_tickets set ai_off = true where id = new.ticket_id and not ai_off;
  end if;
  return new;
exception when others then
  return new;
end
$$;
drop trigger if exists support_messages_ai on public.support_messages;
create trigger support_messages_ai after insert on public.support_messages for each row execute function public.support_ai_kick();

-- A new customer message → the free bot answers, or support-ai (Claude) is asked. This runs when the customer's
-- request has been fully saved (end of the transaction), so the answer comes after their message.
create or replace function public.support_ai_answer() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  t support_tickets;
begin
  if new.sender <> 'customer' then return new; end if;
  select * into t from support_tickets where id = new.ticket_id;
  if t.id is null or t.ai_off or t.ai_replies >= 8 or t.status = 'resolved' or not support_ai_on_now() then return new; end if;
  -- Only the latest customer message is answered.
  if exists (select 1 from support_messages where ticket_id = t.id and sender = 'customer' and created_at > new.created_at) then return new; end if;
  if (select ai_engine from store_settings where id = 1) = 'claude' then
    perform net.http_post(
      url := 'https://nyzwehemganasxwcxeai.supabase.co/functions/v1/support-ai',
      body := jsonb_build_object('message_id', new.id),
      headers := '{"Content-Type": "application/json"}'::jsonb);
  else
    perform support_bot_answer(new.id);
  end if;
  return new;
exception when others then
  return new;
end
$$;
drop trigger if exists support_messages_ai_answer on public.support_messages;
create constraint trigger support_messages_ai_answer after insert on public.support_messages
  deferrable initially deferred for each row execute function public.support_ai_answer();

-- What the assistant reads (support-ai only): the request, its conversation, the order, the store's hours.
-- Money the restaurant gets, costs and other people's data are left out.
create or replace function public.support_ai_context(p_message_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  m support_messages;
  t support_tickets;
  s store_settings;
  v_order jsonb := null;
begin
  select * into m from support_messages where id = p_message_id;
  if m.id is null or m.sender <> 'customer' then return null; end if;
  select * into t from support_tickets where id = m.ticket_id;
  select * into s from store_settings where id = 1;
  if t.order_id is not null then
    select (to_jsonb(o) - 'lat' - 'lng' - 'placed_by' - 'customer_id' - 'cash_collected' - 'wa_placed_sent' - 'tg_cancel_sent'
              - 'delivery_photo')
           || jsonb_build_object('kind', 'grocery', 'items', (select coalesce(jsonb_agg(jsonb_build_object(
                'name', i.name_snapshot, 'qty', i.quantity, 'price', i.price_snapshot, 'line_total', i.line_total) order by i.name_snapshot), '[]')
                from order_items i where i.order_id = o.id))
      into v_order from orders o where o.id = t.order_id;
  elsif t.food_order_id is not null then
    select (to_jsonb(f) - 'lat' - 'lng' - 'placed_by' - 'menu_total' - 'deal_type' - 'deal_value' - 'rider_id' - 'confirmed_by'
              - 'delivered_by' - 'cancelled_by')
           || jsonb_build_object('kind', 'food', 'items', (select coalesce(jsonb_agg(jsonb_build_object(
                'name', i.name, 'variant', i.variant, 'qty', i.qty, 'price', i.price, 'line_total', i.line_total) order by i.name), '[]')
                from food_order_items i where i.order_id = f.id))
      into v_order from food_orders f where f.id = t.food_order_id;
  end if;
  return jsonb_build_object(
    'now_india', to_char(now() at time zone 'Asia/Kolkata', 'Dy DD Mon YYYY, HH12:MI AM'),
    'store', jsonb_build_object('open_time', to_char(s.open_time, 'HH12:MI AM'), 'close_time', to_char(s.close_time, 'HH12:MI AM'),
      'open_now', (now() at time zone 'Asia/Kolkata')::time >= s.open_time and (now() at time zone 'Asia/Kolkata')::time < s.close_time
                  and not coalesce(s.paused, false),
      'partner_leaves_within_minutes', s.express_minutes),
    'ticket', jsonb_build_object('id', t.id, 'number', t.ticket_number, 'kind', t.kind, 'topic', t.topic, 'status', t.status,
      'customer_name', t.customer_name, 'order_number', t.order_number, 'restaurant', t.restaurant_name, 'ai_off', t.ai_off,
      'ai_replies', t.ai_replies, 'summary_so_far', t.ai_summary),
    'conversation', (select coalesce(jsonb_agg(jsonb_build_object('from', case when x.sender = 'customer' then 'customer'
                        when x.staff_id is null and x.sender = 'support' then 'assistant' else x.sender end,
                        'text', x.body, 'photos', cardinality(x.photos), 'at', x.created_at) order by x.created_at), '[]')
                     from support_messages x where x.ticket_id = t.id and not x.internal),
    'latest_message_id', (select x.id from support_messages x where x.ticket_id = t.id and not x.internal order by x.created_at desc limit 1),
    'order', v_order);
end
$$;
revoke execute on function public.support_ai_context(uuid) from public, anon, authenticated;
grant execute on function public.support_ai_context(uuid) to service_role;

-- support-ai writes its answer: only if nothing newer came in, the team hasn't taken over, and it is still on.
create or replace function public.support_ai_reply(p_message_id uuid, p_reply text, p_summary text, p_urgent boolean, p_needs_team boolean)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  m support_messages;
  t support_tickets;
  v_reply text := left(trim(coalesce(p_reply, '')), 1500);
begin
  select * into m from support_messages where id = p_message_id;
  if m.id is null then return false; end if;
  select * into t from support_tickets where id = m.ticket_id for update;
  if t.ai_off or t.ai_replies >= 8 or not support_ai_on_now() then return false; end if;
  -- Something came after this message (another customer message is answered on its own; a team reply stops it).
  if exists (select 1 from support_messages where ticket_id = t.id and not internal and created_at > m.created_at
             and not (sender = 'support' and staff_id is null)) then return false; end if;
  if v_reply = '' then return false; end if;
  insert into support_messages (ticket_id, created_at, sender, staff_id, staff_name, body)
  values (t.id, greatest(clock_timestamp(), m.created_at + interval '1 millisecond'), 'support', null, support_ai_name(), v_reply);
  update support_tickets set
    ai_replies = ai_replies + 1,
    ai_summary = left(trim(coalesce(nullif(trim(p_summary), ''), ai_summary)), 500),
    priority = case when coalesce(p_urgent, false) then 'high' else priority end,
    -- The team still sees it as waiting for them when the assistant says the team must decide.
    -- Once the assistant has said a person must act, a later "thanks" doesn't hide it from "Needs reply".
    ai_needs_team = ai_needs_team or coalesce(p_needs_team, true),
    status = case when status = 'resolved' then status when coalesce(p_needs_team, true) or ai_needs_team then 'open' else 'pending' end,
    support_unread = coalesce(p_needs_team, true) or ai_needs_team or support_unread,
    last_message_at = now(), last_from = 'support', last_preview = left(v_reply, 140),
    customer_unread = customer_unread + 1, updated_at = now()
  where id = t.id;
  return true;
end
$$;
revoke execute on function public.support_ai_reply(uuid, text, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.support_ai_reply(uuid, text, text, boolean, boolean) to service_role;

-- The free bot: picks what the customer is asking from their words (or the request's topic for the first message),
-- answers with the order's real status where it helps, and leaves anything about money to the team.
-- Language: Hindi script → Hindi; Hindi in English letters (hai, nahi, mera …) → Hinglish; anything else → English.
create or replace function public.support_bot_answer(p_message_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  m support_messages;
  t support_tickets;
  s store_settings;
  o jsonb;                       -- the order (grocery or food), or null
  v_txt text;
  v_lang text;
  v_intent text;
  v_name text;
  v_first boolean;
  v_open boolean;
  v_photos int;
  v_status text;
  v_num text;
  v_by text;
  v_team text;                   -- when the team answers
  v_reply text := '';
  v_summary text := '';
  v_urgent boolean := false;
  v_needs_team boolean := true;
  v_prev text;
begin
  select * into m from support_messages where id = p_message_id;
  if m.id is null or m.sender <> 'customer' then return false; end if;
  select * into t from support_tickets where id = m.ticket_id;
  select * into s from store_settings where id = 1;
  v_txt := lower(coalesce(m.body, ''));
  v_name := coalesce(nullif(split_part(trim(t.customer_name), ' ', 1), ''), '');
  v_first := not exists (select 1 from support_messages where ticket_id = t.id and sender = 'support' and not internal);
  v_open := (now() at time zone 'Asia/Kolkata')::time >= s.open_time and (now() at time zone 'Asia/Kolkata')::time < s.close_time
            and not coalesce(s.paused, false);
  v_photos := (select coalesce(sum(cardinality(photos)), 0) from support_messages where ticket_id = t.id and sender = 'customer');

  v_lang := case
    when m.body ~ '[ऀ-ॿ]' then 'hi'
    when v_txt ~ '\y(hai|hain|nahi|nahin|nhi|kya|mera|meri|mere|mujhe|kab|kaha|kahan|kyu|kyon|aaya|aya|mila|paisa|paise|bhai|bhaiya|didi|abhi|tak|wala|wapas|karo|kijiye|kiya|gaya|hua|bahut|thoda|accha|acha|theek|ji|yeh|ye|dekho|dekhiye|lekin|aur|bhi|ka|ki|ke|ko|mein|kuch|sab|jaldi)\y' then 'hl'
    else 'en' end;

  -- What are they asking?
  v_intent := case
    when v_txt ~ '^\W*((ok+|okay|accha|acha)\W+)?(thanks?|thank you|thanku|thnx|thx|ty|dhanyavad|dhanyabad|shukriya|ok+|okay|theek hai|thik hai|accha|acha|done|👍|🙏)\W*(ji|bhai|sir|so much)?\W*$'
      or m.body ~ '^\W*(धन्यवाद|शुक्रिया|ठीक है)\W*$' then 'thanks'
    when v_txt ~ '^\W*(hi+|hello|hey|hlo|namaste|namaskar|good (morning|afternoon|evening))\W*(ji|bhai|sir|jholzo)?\W*$' or m.body ~ '^\W*(नमस्ते|नमस्कार)\W*$' then 'hello'
    when v_txt ~ '(refund|money back|paisa wapas|paise wapas|paisa vapas|return money|wapas karo|पैसे वापस|रिफंड)' then 'refund'
    when v_txt ~ '(double|twice|two times|2 baar|do baar|deducted|kat gaya|kat gya|paid but|pay kiya|payment (fail|done|kiya|nahi)|upi|utr|transaction|पेमेंट|भुगतान)' then 'payment'
    when v_txt ~ '(cancel|radd|band karo|nahi chahiye|नहीं चाहिए|कैंसल)' then 'cancel'
    when v_txt ~ '(missing|nahi aaya|nahi aya|nhi aaya|nahi mila|nhi mila|not (received|delivered|come)|didn.?t (get|come|receive)|kam aaya|kam diya|less|short|wrong|galat|dusra|other item|damage|broken|toot|tut|phat|leak|spill|gir gaya|kharab|sad gaya|sada|rotten|expired|expiry|old stock|purana|stale|cold|thanda|taste|smell|baas|insect|keeda|bal mila|hair|नहीं आया|नहीं मिला|गलत|खराब|टूटा|कम)' then 'item'
    when v_txt ~ '(rider|delivery boy|delivery man|partner|rude|behav|badtameez|gaali|misbehav)' then 'rider'
    when v_txt ~ '(where|kab|kaha|kahan|late|der|delay|abhi tak|still|when|status|track|kitna time|kitni der|how long|on the way|aa raha|kidhar|कब|कहाँ|देर)' then 'late'
    when v_txt ~ '(otp|login|log in|sign ?in|verify|verification|code nahi|ओटीपी|लॉगिन)' then 'login'
    when v_txt ~ '(address|location|pin |map|ghar ka pata|pata badal|पता)' then 'address'
    when v_txt ~ '(jholzo money|wallet|invite|refer|cashback|coupon|promo|offer)' then 'wallet'
    when v_txt ~ '(crash|not opening|open nahi|khul nahi|bug|error|hang|slow|stuck|update)' then 'app'
    -- A photo on its own, after an item or payment problem: that's the proof they were asked for.
    when cardinality(m.photos) > 0 and t.topic in ('missing_item', 'wrong_item', 'damaged', 'quality', 'spilled') then 'item'
    when cardinality(m.photos) > 0 and t.topic = 'payment' then 'payment_proof'
    when v_first then case t.topic
      when 'missing_item' then 'item' when 'wrong_item' then 'item' when 'damaged' then 'item' when 'quality' then 'item' when 'spilled' then 'item'
      when 'late' then 'late' when 'rider' then 'rider' when 'payment' then 'payment' when 'cancel' then 'cancel'
      when 'login' then 'login' when 'app' then 'app' when 'wallet' then 'wallet' when 'account' then 'account'
      when 'suggestion' then 'idea' when 'partner' then 'partner' else 'other' end
    else 'other' end;

  -- The order, when the request is about one.
  if t.order_id is not null then
    select to_jsonb(x) || jsonb_build_object('kind', 'grocery') into o from orders x where x.id = t.order_id;
  elsif t.food_order_id is not null then
    select to_jsonb(x) || jsonb_build_object('kind', 'food') into o from food_orders x where x.id = t.food_order_id;
  end if;
  v_num := coalesce(o->>'order_number', nullif(t.order_number, ''), '');
  v_status := case
    when o is null then ''
    when o->>'status' = 'cancelled' then 'cancelled'
    when o->>'status' in ('completed', 'delivered') then 'delivered'
    when o->>'status' = 'picked' or nullif(o->>'left_at', '') is not null or coalesce(o->>'dispatch', '') <> '' then 'on_the_way'
    when o->>'status' = 'confirmed' then 'confirmed'
    else 'placed' end;
  v_by := case when nullif(o->>'express_by', '') is not null
    then to_char((o->>'express_by')::timestamptz at time zone 'Asia/Kolkata', 'FMHH12:MI AM') else '' end;

  v_team := case
    when v_open then case v_lang when 'hi' then 'हमारी टीम जल्दी ही यहाँ जवाब देगी।' when 'hl' then 'Hamari team jaldi yahin reply karegi.' else 'Our team will reply here soon.' end
    else case v_lang
      when 'hi' then 'अभी स्टोर बंद है, हमारी टीम सुबह ' || to_char(s.open_time, 'FMHH12 AM') || ' के बाद यहाँ जवाब देगी।'
      when 'hl' then 'Abhi store band hai, hamari team subah ' || to_char(s.open_time, 'FMHH12 AM') || ' ke baad yahin reply karegi.'
      else 'Our store is closed now, so our team will reply here after we open at ' || to_char(s.open_time, 'FMHH12 AM') || '.' end end;

  if v_intent = 'thanks' then
    v_reply := case v_lang when 'hi' then 'आपका स्वागत है! कुछ और चाहिए तो यहीं लिख दीजिए।' when 'hl' then 'Welcome! Kuch aur chahiye to yahin likh dijiye.'
      else 'You''re welcome! If you need anything else, just write here.' end;
    v_needs_team := false;
  elsif v_intent = 'hello' then
    v_reply := case v_lang when 'hi' then 'नमस्ते! बताइए, क्या दिक्कत है? ऑर्डर से जुड़ी बात हो तो क्या हुआ, वह लिख दीजिए।'
      when 'hl' then 'Namaste! Bataiye, kya dikkat hai? Order ki baat ho to kya hua, woh likh dijiye.'
      else 'Hello! How can we help? If it''s about an order, please tell us what happened.' end;
    v_needs_team := false;
  elsif v_intent = 'item' then
    if v_photos = 0 then
      v_reply := case v_lang
        when 'hi' then 'माफ़ कीजिए, ऐसा नहीं होना चाहिए था। कृपया बताइए कौन-सा सामान है, कितना, और क्या हुआ (नहीं आया, गलत आया या खराब है)। कैमरा बटन से एक फ़ोटो भी भेज दीजिए। ' || v_team
        when 'hl' then 'Sorry, aisa nahi hona chahiye tha. Please bataiye kaunsa item hai, kitna, aur kya hua (nahi aaya, galat aaya ya kharab hai). Camera button se ek photo bhi bhej dijiye. ' || v_team
        else 'Sorry, that shouldn''t have happened. Please tell us which item, how many, and what''s wrong (missing, wrong or damaged), and add a photo with the camera button. ' || v_team end;
    else
      v_reply := case v_lang
        when 'hi' then 'धन्यवाद, आपकी बात और फ़ोटो मिल गई। हमारी टीम इसे देखकर फ़ैसला करेगी। ' || v_team
        when 'hl' then 'Thank you, aapki baat aur photo mil gayi. Hamari team ise check karke decide karegi. ' || v_team
        else 'Thank you, we have your message and photo. Our team will check it and decide what to do. ' || v_team end;
    end if;
    v_summary := 'Item problem (' || coalesce(t.topic, '') || ')' || case when v_num <> '' then ' on ' || v_num else '' end
      || case when v_photos > 0 then ', photo sent' else ', no photo yet' end || ': "' || left(m.body, 80) || '"';
  elsif v_intent = 'late' then
    v_needs_team := false;
    v_reply := case
      when o is null then case v_lang
        when 'hi' then 'कृपया अपना ऑर्डर नंबर बताइए, या ऐप में My orders से उसी ऑर्डर पर "Get help" दबाइए। ' || v_team
        when 'hl' then 'Please apna order number bataiye, ya app mein My orders se usi order par "Get help" dabaiye. ' || v_team
        else 'Please share your order number, or open the order in My orders and tap "Get help". ' || v_team end
      when v_status = 'delivered' then case v_lang
        when 'hi' then 'हमारे रिकॉर्ड में ऑर्डर ' || v_num || ' डिलीवर हो चुका है। अगर आपको नहीं मिला, तो यहीं बताइए, टीम तुरंत देखेगी।'
        when 'hl' then 'Hamare record mein order ' || v_num || ' deliver ho chuka hai. Agar aapko nahi mila, to yahin bataiye, team turant check karegi.'
        else 'Our records show order ' || v_num || ' as delivered. If you didn''t get it, tell us here and the team will check right away.' end
      when v_status = 'cancelled' then case v_lang
        when 'hi' then 'ऑर्डर ' || v_num || ' कैंसल हो चुका है। ' || v_team
        when 'hl' then 'Order ' || v_num || ' cancel ho chuka hai. ' || v_team
        else 'Order ' || v_num || ' has been cancelled. ' || v_team end
      when v_status = 'on_the_way' then case v_lang
        when 'hi' then 'अच्छी खबर: ऑर्डर ' || v_num || ' रास्ते में है, हमारा पार्टनर आपके पास आ रहा है।'
        when 'hl' then 'Achhi khabar: order ' || v_num || ' raste mein hai, hamara partner aapke paas aa raha hai.'
        else 'Good news: order ' || v_num || ' is on the way, our partner is coming to you.' end
      when not v_open then case v_lang
        when 'hi' then 'ऑर्डर ' || v_num || ' हमें मिल गया है। अभी स्टोर बंद है; हम खुलने के बाद इसे भेजेंगे' || case when v_by <> '' then ', ' || v_by || ' तक' else '' end || '।'
        when 'hl' then 'Order ' || v_num || ' humein mil gaya hai. Abhi store band hai; khulne ke baad bhejenge' || case when v_by <> '' then ', ' || v_by || ' tak' else '' end || '.'
        else 'We have order ' || v_num || '. Our store is closed now, so we''ll send it after we open' || case when v_by <> '' then ', by ' || v_by else '' end || '.' end
      when o->>'kind' = 'food' then case v_lang
        when 'hi' then 'ऑर्डर ' || v_num || ' रेस्टोरेंट में तैयार हो रहा है। तैयार होते ही हमारा पार्टनर इसे लेकर निकलेगा।'
        when 'hl' then 'Order ' || v_num || ' restaurant mein ban raha hai. Ready hote hi hamara partner ise lekar niklega.'
        else 'Order ' || v_num || ' is being prepared at the restaurant. Our partner will pick it up as soon as it''s ready.' end
      else case v_lang
        when 'hi' then 'ऑर्डर ' || v_num || ' पैक हो रहा है। हमारा पार्टनर ' || coalesce(s.express_minutes, 30) || ' मिनट के अंदर स्टोर से निकल जाएगा।'
        when 'hl' then 'Order ' || v_num || ' pack ho raha hai. Hamara partner ' || coalesce(s.express_minutes, 30) || ' minute ke andar store se nikal jaayega.'
        else 'Order ' || v_num || ' is being packed. Our partner leaves the store within ' || coalesce(s.express_minutes, 30) || ' minutes.' end
      end;
    -- Delivered but they say it didn't come, or anything odd: the team looks.
    if v_status in ('delivered', 'cancelled') or o is null then v_needs_team := true; end if;
    v_summary := 'Asked where the order is' || case when v_num <> '' then ' (' || v_num || ', ' || v_status || ')' else '' end || '.';
  elsif v_intent = 'cancel' then
    if v_status in ('placed', 'confirmed') and o->>'kind' = 'grocery' and v_status = 'placed' then
      v_reply := case v_lang
        when 'hi' then 'आप ऐप में My orders → यह ऑर्डर → "Cancel order" से इसे खुद कैंसल कर सकते हैं। दिक्कत हो तो बताइए, ' || v_team
        when 'hl' then 'Aap app mein My orders → yeh order → "Cancel order" se ise khud cancel kar sakte hain. Dikkat ho to bataiye. ' || v_team
        else 'You can cancel it yourself in the app: My orders → this order → "Cancel order". If that doesn''t work, tell us. ' || v_team end;
    elsif v_status = 'on_the_way' then
      v_reply := case v_lang
        when 'hi' then 'यह ऑर्डर रास्ते में है, इसलिए अब इसे सीधे कैंसल नहीं किया जा सकता। ' || v_team
        when 'hl' then 'Yeh order raste mein hai, isliye ab ise seedha cancel nahi kiya ja sakta. ' || v_team
        else 'This order is already on the way, so it can''t be cancelled from the app now. ' || v_team end;
    else
      v_reply := case v_lang
        when 'hi' then 'ठीक है, आपकी कैंसल की बात टीम तक पहुँच गई है। ' || v_team
        when 'hl' then 'Theek hai, aapki cancel ki request team tak pahunch gayi hai. ' || v_team
        else 'Okay, we''ve passed your cancel request to the team. ' || v_team end;
    end if;
    v_summary := 'Wants to cancel' || case when v_num <> '' then ' ' || v_num || ' (' || v_status || ')' else '' end || '.';
  elsif v_intent = 'refund' then
    v_reply := case v_lang
      when 'hi' then 'समझ गए। रिफंड का फ़ैसला हमारी टीम ऑर्डर देखकर करती है; रिफंड Jholzo Money, UPI या कैश में होता है। ' || v_team
      when 'hl' then 'Samajh gaye. Refund ka faisla hamari team order check karke karti hai; refund Jholzo Money, UPI ya cash mein hota hai. ' || v_team
      else 'Understood. Our team checks the order and decides on refunds; a refund comes as Jholzo Money, UPI or cash. ' || v_team end;
    v_summary := 'Asks for a refund' || case when v_num <> '' then ' on ' || v_num else '' end || ': "' || left(m.body, 80) || '"';
  elsif v_intent = 'payment' then
    v_urgent := v_txt ~ '(double|twice|two times|2 baar|do baar|deducted|kat gaya|kat gya)';
    v_reply := case v_lang
      when 'hi' then 'माफ़ कीजिए। कृपया पेमेंट का स्क्रीनशॉट (UPI Ref No. / UTR के साथ) यहाँ भेज दीजिए, टीम उसे मिलाकर देखेगी। ' || v_team
      when 'hl' then 'Sorry. Please payment ka screenshot (UPI Ref No. / UTR ke saath) yahin bhej dijiye, team use match karke dekhegi. ' || v_team
      else 'Sorry about this. Please send a screenshot of the payment (with the UPI Ref No. / UTR) here, and the team will match it. ' || v_team end;
    v_summary := 'Payment problem' || case when v_urgent then ' (says money taken twice/deducted)' else '' end || case when v_num <> '' then ' on ' || v_num else '' end || '.';
  elsif v_intent = 'payment_proof' then
    v_reply := case v_lang
      when 'hi' then 'धन्यवाद, स्क्रीनशॉट मिल गया। टीम इसे पेमेंट से मिलाकर देखेगी। ' || v_team
      when 'hl' then 'Thank you, screenshot mil gaya. Team ise payment se match karke dekhegi. ' || v_team
      else 'Thank you, we have the screenshot. The team will match it with the payment. ' || v_team end;
    v_summary := 'Payment problem, screenshot sent' || case when v_num <> '' then ' (' || v_num || ')' else '' end || '.';
  elsif v_intent = 'rider' then
    v_urgent := true;
    v_reply := case v_lang
      when 'hi' then 'माफ़ कीजिए कि ऐसा हुआ। कृपया बताइए क्या हुआ था, हम इसे गंभीरता से लेते हैं। ' || v_team
      when 'hl' then 'Sorry ki aisa hua. Please bataiye kya hua tha, hum ise seriously lete hain. ' || v_team
      else 'We''re sorry this happened. Please tell us what happened; we take this seriously. ' || v_team end;
    v_summary := 'Complaint about the rider' || case when v_num <> '' then ' (' || v_num || ')' else '' end || ': "' || left(m.body, 80) || '"';
  elsif v_intent = 'login' then
    v_needs_team := false;
    v_reply := case v_lang
      when 'hi' then 'OTP के लिए: नंबर सही डालें, 1 मिनट रुकें, फिर "Resend" दबाएँ। फ़ोन का नेटवर्क चेक करें और SMS में देखें। फिर भी न आए तो यहीं बताइए।'
      when 'hl' then 'OTP ke liye: number sahi daaliye, 1 minute rukiye, phir "Resend" dabaiye. Network check kijiye aur SMS mein dekhiye. Phir bhi na aaye to yahin bataiye.'
      else 'For the OTP: check the number, wait a minute, then tap "Resend". Make sure you have network and check your SMS. If it still doesn''t come, tell us here.' end;
    v_summary := 'Login / OTP help.';
  elsif v_intent = 'address' then
    v_needs_team := false;
    v_reply := case v_lang
      when 'hi' then 'पता बदलने के लिए: Account → Delivery addresses → Add new address. मैप पर टैप करके पिन अपने दरवाज़े पर रखें और "Confirm location" दबाएँ।'
      when 'hl' then 'Address badalne ke liye: Account → Delivery addresses → Add new address. Map par tap karke pin apne darwaaze par rakhiye aur "Confirm location" dabaiye.'
      else 'To change your address: Account → Delivery addresses → Add new address. Tap the map, put the pin on your door and tap "Confirm location".' end;
    v_summary := 'Address / location help.';
  elsif v_intent = 'wallet' then
    v_reply := case v_lang
      when 'hi' then 'Jholzo Money आप Account → Jholzo Money में देख सकते हैं; यह अगले ग्रोसरी ऑर्डर में चेकआउट पर लगता है। ' || v_team
      when 'hl' then 'Jholzo Money aap Account → Jholzo Money mein dekh sakte hain; yeh agle grocery order mein checkout par lagta hai. ' || v_team
      else 'You can see your Jholzo Money in Account → Jholzo Money; it comes off your next grocery order at checkout. ' || v_team end;
    v_summary := 'Jholzo Money / offer question: "' || left(m.body, 80) || '"';
  elsif v_intent = 'app' then
    v_reply := case v_lang
      when 'hi' then 'माफ़ कीजिए। कृपया ऐप को Play Store / App Store से अपडेट करें और एक बार बंद करके फिर खोलें। फिर भी दिक्कत हो तो स्क्रीनशॉट भेजिए। ' || v_team
      when 'hl' then 'Sorry. Please app ko Play Store / App Store se update kijiye aur ek baar band karke phir kholiye. Phir bhi dikkat ho to screenshot bhejiye. ' || v_team
      else 'Sorry about that. Please update the app from the Play Store / App Store and close and reopen it. If it still happens, send a screenshot. ' || v_team end;
    v_summary := 'App problem: "' || left(m.body, 80) || '"';
  elsif v_intent = 'idea' then
    v_needs_team := false;
    v_reply := case v_lang when 'hi' then 'आपके सुझाव के लिए बहुत धन्यवाद! हमारी टीम इसे ज़रूर पढ़ेगी।'
      when 'hl' then 'Aapke suggestion ke liye bahut dhanyavaad! Hamari team ise zaroor padhegi.'
      else 'Thank you so much for the idea! Our team will read it.' end;
    v_summary := 'Idea / feedback.';
  else
    v_reply := case v_lang when 'hi' then 'आपका मैसेज मिल गया, धन्यवाद। ' || v_team
      when 'hl' then 'Aapka message mil gaya, thank you. ' || v_team
      else 'Thanks, we got your message. ' || v_team end;
    v_summary := '"' || left(m.body, 100) || '"';
  end if;

  -- First answer: say who is writing.
  if v_first then
    v_reply := case v_lang
      when 'hi' then 'नमस्ते' || case when v_name <> '' then ' ' || v_name else '' end || ', मैं Jholzo का ऑटोमैटिक असिस्टेंट हूँ; हमारी टीम भी यह देखेगी। '
      when 'hl' then 'Namaste' || case when v_name <> '' then ' ' || v_name else '' end || ', main Jholzo ka automatic assistant hoon; hamari team bhi ise dekhegi. '
      else 'Hi' || case when v_name <> '' then ' ' || v_name else '' end || ', this is Jholzo''s automatic assistant; our team will see this too. ' end
      || case when v_intent = 'hello' then regexp_replace(v_reply, '^(Hello!|Namaste!|नमस्ते!)\s*', '') else v_reply end;
  end if;

  -- Never the same answer twice in a row: then the team takes it from here.
  select body into v_prev from support_messages where ticket_id = t.id and sender = 'support' and staff_id is null
    order by created_at desc limit 1;
  if v_prev is not null and v_prev = v_reply then return false; end if;

  return support_ai_reply(p_message_id, v_reply, v_summary, v_urgent, v_needs_team);
end
$$;
revoke execute on function public.support_bot_answer(uuid) from public, anon, authenticated;

-- Admin → Support: when it answers and which engine (owner only).
create or replace function public.admin_set_ai_support(p_mode text, p_engine text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Owner only.'; end if;
  if p_mode not in ('off', 'closed', 'always') then raise exception 'Pick Off, Only when closed, or Always.'; end if;
  if p_engine is not null and p_engine not in ('bot', 'claude') then raise exception 'Pick the free bot or Claude.'; end if;
  update store_settings set ai_support = p_mode, ai_engine = coalesce(p_engine, ai_engine) where id = 1;
end
$$;
drop function if exists public.admin_set_ai_support(text);
revoke execute on function public.admin_set_ai_support(text, text) from public, anon;
grant execute on function public.admin_set_ai_support(text, text) to authenticated;

-- The team: let the assistant answer again in one request (after it stopped because someone replied).
create or replace function public.desk_support_ai_again(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_desk() then raise exception 'Not allowed.'; end if;
  update support_tickets set ai_off = false, ai_replies = least(ai_replies, 4) where id = p_id;
end
$$;
revoke execute on function public.desk_support_ai_again(uuid) from public, anon;
grant execute on function public.desk_support_ai_again(uuid) to authenticated;

notify pgrst, 'reload schema';

select ai_support from public.store_settings where id = 1;
