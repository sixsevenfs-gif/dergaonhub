// Sends the admin a Telegram message when an order comes in, when a customer submits a UPI UTR, and when an
// order is cancelled (update 042), for food orders (064), help requests and new app customers (069). Called by database triggers (migrations/019_telegram_notify.sql), not by the site, so no order is missed
// even if the customer closes the page. Express orders are marked URGENT and pinned in the chat.
//
// Deploy:  npx supabase functions deploy telegram-notify --no-verify-jwt --project-ref <your project ref>
// Secrets: npx supabase secrets set TELEGRAM_BOT_TOKEN=... TELEGRAM_CHAT_ID=... --project-ref <your project ref>
//          (TELEGRAM_CHAT_ID can be several ids separated by commas, e.g. you and a rider.)
import { restaurantChangeMessage, appUserMessage, blockMessage, cancelMessage, foodCancelMessage, foodOrderMessage, foodRequestMessage, restaurantApplicationMessage, orderMessage, supportNewMessage, supportReplyMessage, utrMessage } from './message.ts'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

// Plain REST reads with the service key (no supabase-js, so the function bundles fast).
async function rows(path: string) {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/${path}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  })
  if (!res.ok) throw new Error(`Database read failed (${res.status})`)
  return res.json()
}

// Claims "this event is being sent" in one atomic update; returns false if another call already claimed it.
// Before update 020 the flag columns do not exist: then it sends without the once-only guard.
async function claim(filter: string, patch: Record<string, unknown>, table = 'orders') {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/${table}?${filter}`, {
    method: 'PATCH',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify(patch),
  })
  if (!res.ok) return true
  return (await res.json()).length > 0
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function telegram(method: string, body: Record<string, unknown>) {
  const res = await fetch(`https://api.telegram.org/bot${Deno.env.get('TELEGRAM_BOT_TOKEN')}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return res.json().catch(() => ({ ok: false }))
}

async function sendAll(text: string) {
  const chats = (Deno.env.get('TELEGRAM_CHAT_ID') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const results = []
  for (const chat_id of chats) {
    const r = await telegram('sendMessage', { chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true })
    results.push({ chat_id, ok: !!r.ok, error: r.ok ? undefined : r.description, message_id: r.result?.message_id })
  }
  return results
}

// Jholzo Food orders (update 064): new and cancelled, once each.
async function food(foodOrderId: string, kind: string) {
  if (!UUID.test(foodOrderId)) return json({ error: 'Order not found.' }, 404)
  const [o] = await rows(`food_orders?id=eq.${foodOrderId}&select=*`)
  if (!o) return json({ error: 'Order not found.' }, 404)
  if (kind === 'food_placed' && Date.now() - new Date(o.created_at).getTime() > 15 * 60_000) return json({ sent: false, reason: 'old' })
  if (kind === 'food_cancelled' && o.status !== 'cancelled') return json({ sent: false, reason: 'not cancelled' })
  const flag = kind === 'food_placed' ? 'tg_placed_sent' : 'tg_cancel_sent'
  if (!(await claim(`id=eq.${o.id}&${flag}=eq.false`, { [flag]: true }, 'food_orders'))) return json({ sent: false, reason: 'already sent' })
  const items = await rows(`food_order_items?order_id=eq.${o.id}&select=*`)
  let text: string
  if (kind === 'food_placed') {
    const [r] = o.restaurant_id ? await rows(`food_restaurants?id=eq.${o.restaurant_id}&select=phone,whatsapp,address`) : []
    text = foodOrderMessage(o, items, { phone: r?.phone || r?.whatsapp, address: r?.address })
  } else {
    text = foodCancelMessage(o, items)
  }
  const results = await sendAll(text)
  const sent = results.some((r) => r.ok)
  if (!sent) await claim(`id=eq.${o.id}`, { [flag]: false }, 'food_orders')
  return json({ sent, results })
}

// Help & support (update 069): a new request, or the customer writing again. Once each, only fresh ones.
async function support(kind: string, id: string) {
  if (!UUID.test(id)) return json({ error: 'Not found.' }, 404)
  const fresh = (iso: string) => Date.now() - new Date(iso).getTime() < 15 * 60_000
  if (kind === 'support_new') {
    const [t] = await rows(`support_tickets?id=eq.${id}&select=*`)
    if (!t) return json({ error: 'Not found.' }, 404)
    if (!fresh(t.created_at)) return json({ sent: false, reason: 'old' })
    if (!(await claim(`id=eq.${t.id}&tg_sent=eq.false`, { tg_sent: true }, 'support_tickets'))) return json({ sent: false, reason: 'already sent' })
    const [first] = await rows(`support_messages?ticket_id=eq.${t.id}&sender=eq.customer&select=body,photos&order=created_at.asc&limit=1`)
    const results = await sendAll(supportNewMessage(t, first))
    const sent = results.some((r) => r.ok)
    if (!sent) await claim(`id=eq.${t.id}`, { tg_sent: false }, 'support_tickets')
    return json({ sent, results })
  }
  const [m] = await rows(`support_messages?id=eq.${id}&select=*`)
  if (!m || m.sender !== 'customer') return json({ error: 'Not found.' }, 404)
  if (!fresh(m.created_at)) return json({ sent: false, reason: 'old' })
  if (!(await claim(`id=eq.${m.id}&tg_sent=eq.false`, { tg_sent: true }, 'support_messages'))) return json({ sent: false, reason: 'already sent' })
  const [t] = await rows(`support_tickets?id=eq.${m.ticket_id}&select=*`)
  const results = await sendAll(supportReplyMessage(t ?? {}, m))
  const sent = results.some((r) => r.ok)
  if (!sent) await claim(`id=eq.${m.id}`, { tg_sent: false }, 'support_messages')
  return json({ sent, results })
}

// A number's first login in the app (update 069), when Admin → App users has the Telegram switch on.
async function appUser(loginId: string) {
  if (!/^[0-9]{1,18}$/.test(loginId)) return json({ error: 'Not found.' }, 404)
  const [l] = await rows(`app_logins?id=eq.${loginId}&select=*`)
  if (!l) return json({ error: 'Not found.' }, 404)
  if (Date.now() - new Date(l.at).getTime() > 15 * 60_000) return json({ sent: false, reason: 'old' })
  const [s] = await rows('store_settings?id=eq.1&select=tg_app_users')
  if (!s?.tg_app_users) return json({ sent: false, reason: 'switched off' })
  if (!(await claim(`id=eq.${l.id}&tg_sent=eq.false`, { tg_sent: true }, 'app_logins'))) return json({ sent: false, reason: 'already sent' })
  const [i] = await rows(`app_installs?id=eq.${l.install_id}&select=platform,name,device_model,app_version`)
  const results = await sendAll(appUserMessage(i ?? {}, l))
  const sent = results.some((r) => r.ok)
  if (!sent) await claim(`id=eq.${l.id}`, { tg_sent: false }, 'app_logins')
  return json({ sent, results })
}


// Update 117: a restaurant's menu request from the Jholzo Restaurant app, once each.
async function foodRequest(id: string) {
  if (!UUID.test(id)) return json({ error: 'Not found.' }, 404)
  const [q] = await rows(`food_menu_requests?id=eq.${id}&select=*`)
  if (!q) return json({ error: 'Not found.' }, 404)
  if (Date.now() - new Date(q.created_at).getTime() > 15 * 60_000) return json({ sent: false, reason: 'old' })
  if (!(await claim(`id=eq.${q.id}&tg_sent=eq.false`, { tg_sent: true }, 'food_menu_requests'))) return json({ sent: false, reason: 'already sent' })
  const [r] = await rows(`food_restaurants?id=eq.${q.restaurant_id}&select=name`)
  const results = await sendAll(foodRequestMessage(q, String(r?.name ?? '').trim()))
  const sent = results.some((x) => x.ok)
  if (!sent) await claim(`id=eq.${q.id}`, { tg_sent: false }, 'food_menu_requests')
  return json({ sent, results })
}

// Update 118: a restaurant's application from the app, once per submit.
async function restaurantApplication(id: string) {
  if (!UUID.test(id)) return json({ error: 'Not found.' }, 404)
  const [a] = await rows(`restaurant_applications?id=eq.${id}&select=*`)
  if (!a || a.status !== 'submitted' || !a.submitted_at) return json({ sent: false, reason: 'not submitted' })
  if (Date.now() - new Date(a.submitted_at).getTime() > 15 * 60_000) return json({ sent: false, reason: 'old' })
  const before = a.tg_sent_at
  if (!(await claim(`id=eq.${a.id}&or=(tg_sent_at.is.null,tg_sent_at.lt.${encodeURIComponent(a.submitted_at)})`, { tg_sent_at: new Date().toISOString() }, 'restaurant_applications'))) {
    return json({ sent: false, reason: 'already sent' })
  }
  const results = await sendAll(restaurantApplicationMessage(a))
  const sent = results.some((x) => x.ok)
  if (!sent) await claim(`id=eq.${a.id}`, { tg_sent_at: before }, 'restaurant_applications')
  return json({ sent, results })
}

// Update 119: a new rider sign-up from the Jholzo Partner iPhone app (once per sending).
async function riderApplication(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'bad request' }, 400)
  const [a] = await rows(`rider_applications?id=eq.${id}&select=*`)
  if (!a || a.status !== 'submitted' || !a.submitted_at) return json({ sent: false, reason: 'not submitted' })
  if (Date.now() - new Date(a.submitted_at).getTime() > 15 * 60_000) return json({ sent: false, reason: 'old' })
  const before = a.tg_sent_at
  if (!(await claim(`id=eq.${a.id}&or=(tg_sent_at.is.null,tg_sent_at.lt.${encodeURIComponent(a.submitted_at)})`, { tg_sent_at: new Date().toISOString() }, 'rider_applications'))) {
    return json({ sent: false, reason: 'already sent' })
  }
  const esc = (t: string) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const text = `🛵 <b>New rider sign-up</b>\n${esc(a.name)} · ${esc(a.phone)}\n${esc(a.area || a.address)}` +
    (a.emergency_phone ? `\nSOS: ${esc(a.emergency_phone)}` : '') + `\nCheck and approve in Admin → Approve → Riders.`
  const results = await sendAll(text)
  const sent = results.some((x: { ok: boolean }) => x.ok)
  if (!sent) await claim(`id=eq.${a.id}`, { tg_sent_at: before }, 'rider_applications')
  return json({ sent, results })
}

// Update 122: SOS from the Partner iPhone app (fresh events only; the database allows one a minute).
async function riderSos(id: string) {
  if (!/^[0-9]+$/.test(id)) return json({ error: 'bad request' }, 400)
  const [e] = await rows(`ops_events?id=eq.${id}&kind=eq.sos&select=*`)
  if (!e || Date.now() - new Date(e.at).getTime() > 5 * 60_000) return json({ sent: false, reason: 'old' })
  const [r] = await rows(`riders?user_id=eq.${e.who_id}&select=name,phone,emergency_name,emergency_phone`)
  const esc = (t: string) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const map = e.lat != null && e.lng != null ? `\nhttps://maps.google.com/?q=${e.lat},${e.lng}` : '\nLocation not known'
  const text = `🆘 <b>SOS from rider ${esc(r?.name ?? '')}</b> · ${esc(r?.phone ?? '')}${map}` +
    (r?.emergency_phone ? `\nEmergency contact: ${esc(r.emergency_name)} ${esc(r.emergency_phone)}` : '') + `\nCall them now.`
  const results = await sendAll(text)
  return json({ sent: results.some((x: { ok: boolean }) => x.ok), results })
}

// Update 103: rider issues and Food Rescue, from the delivery report (one line each, never edited).
const EVENT_TEXT: Record<string, string> = {
  no_answer: '📵 Customer not answering — rider waiting 10 min',
  cancel_code_sent: '🔐 Cancel code sent to the customer',
  cancelled_by_customer: '❌ Cancelled by the customer (code confirmed)',
  not_reachable: '🚫 Customer not reachable — order taken back',
  rescue_started: '🔥 Food Rescue started (15 min)',
  rescue_taken: '✅ Food Rescue taken',
  rescue_expired: '⌛ Food Rescue ended, nobody took it — rider may keep the food',
}
async function deliveryEvent(id: string) {
  if (!/^[0-9]+$/.test(id)) return json({ error: 'bad request' }, 400)
  const [e] = await rows(`delivery_events?id=eq.${id}&select=*`)
  if (!e) return json({ error: 'not found' }, 404)
  const esc = (t: string) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const time = new Date(e.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
  const map = e.lat != null && e.lng != null ? `\n📍 https://maps.google.com/?q=${e.lat},${e.lng}` : ''
  const text = `${EVENT_TEXT[e.event] ?? esc(e.event)}\n<b>${esc(e.order_number)}</b> (${e.kind}) · ${esc(e.rider_name || 'Rider')} · ${time}` +
    (e.note ? `\n${esc(e.note)}` : '') + map
  await sendAll(text)
  return json({ sent: true })
}

// Update 141: a restaurant closed or opened its shop, or marked dishes finished (its taps come together).
async function restaurantChange(batch: string) {
  if (!UUID.test(batch)) return json({ error: 'bad request' }, 400)
  const list = await rows(`restaurant_changes?batch=eq.${batch}&order=id&select=*`)
  if (!list.length || Date.now() - new Date(list[0].at).getTime() > 60 * 60_000) return json({ sent: false, reason: 'old' })
  if (!(await claim(`batch=eq.${batch}&tg_sent_at=is.null`, { tg_sent_at: new Date().toISOString() }, 'restaurant_changes'))) {
    return json({ sent: false, reason: 'already sent' })
  }
  const [r] = await rows(`food_restaurants?id=eq.${list[0].restaurant_id}&select=name`)
  const results = await sendAll(restaurantChangeMessage(list, String(r?.name ?? '').trim()))
  return json({ sent: results.some((x: { ok: boolean }) => x.ok), results })
}

// Update 127: a customer was blocked automatically. Fresh blocks only, and each block once (tg_sent_at).
async function customerBlocked(id: string) {
  if (!/^[0-9]+$/.test(id)) return json({ error: 'bad request' }, 400)
  const [a] = await rows(`block_alerts?id=eq.${id}&select=*`)
  if (!a || Date.now() - new Date(a.at).getTime() > 15 * 60_000) return json({ sent: false, reason: 'old' })
  if (!(await claim(`id=eq.${a.id}&tg_sent_at=is.null`, { tg_sent_at: new Date().toISOString() }, 'block_alerts'))) {
    return json({ sent: false, reason: 'already sent' })
  }
  const results = await sendAll(blockMessage(a))
  const sent = results.some((x: { ok: boolean }) => x.ok)
  if (!sent) await claim(`id=eq.${a.id}`, { tg_sent_at: null }, 'block_alerts')
  return json({ sent, results })
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  try {
    const { order_id, food_order_id, kind, ticket_id, message_id, login_id, event_id, request_id, application_id, alert_id, batch } = await req.json()
    if (kind === 'restaurant_change') return await restaurantChange(String(batch ?? ''))
    if (kind === 'customer_blocked') return await customerBlocked(String(alert_id ?? ''))
    if (kind === 'restaurant_application') return await restaurantApplication(String(application_id ?? ''))
    if (kind === 'rider_application') return await riderApplication(String(application_id ?? ''))
    if (kind === 'rider_sos') return await riderSos(String(event_id ?? ''))
    if (kind === 'food_request') return await foodRequest(String(request_id ?? ''))
    if (kind === 'delivery_event') return await deliveryEvent(String(event_id ?? ''))
    if (kind === 'support_new') return await support(kind, String(ticket_id ?? ''))
    if (kind === 'support_reply') return await support(kind, String(message_id ?? ''))
    if (kind === 'app_user') return await appUser(String(login_id ?? ''))
    if (kind === 'food_placed' || kind === 'food_cancelled') return await food(String(food_order_id ?? ''), kind)
    if (!['placed', 'utr', 'cancelled'].includes(kind)) return json({ error: 'Unknown message.' }, 400)

    if (!UUID.test(String(order_id ?? ''))) return json({ error: 'Order not found.' }, 404)
    const [o] = await rows(`orders?id=eq.${order_id}&select=*`)
    if (!o) return json({ error: 'Order not found.' }, 404)

    // This endpoint is public (the trigger calls it without a login), so it only ever talks about
    // fresh events: a new order from the last 15 minutes, or an order that has a UTR on it.
    if (kind === 'placed' && Date.now() - new Date(o.created_at).getTime() > 15 * 60_000) return json({ sent: false, reason: 'old' })
    if (kind === 'utr' && !o.upi_ref) return json({ sent: false, reason: 'no utr' })
    if (kind === 'cancelled' && o.status !== 'cancelled') return json({ sent: false, reason: 'not cancelled' })

    // Once per event: a repeat call (or someone replaying it) sends nothing.
    const flag = { placed: 'tg_placed_sent', cancelled: 'tg_cancel_sent' }[kind as string]
    const claimed = flag
      ? await claim(`id=eq.${o.id}&${flag}=eq.false`, { [flag]: true })
      : await claim(`id=eq.${o.id}&tg_utr_sent=neq.${encodeURIComponent(o.upi_ref)}`, { tg_utr_sent: o.upi_ref })
    if (!claimed) return json({ sent: false, reason: 'already sent' })

    let text: string
    if (kind === 'placed') {
      const items = await rows(`order_items?order_id=eq.${o.id}&select=name_snapshot,quantity,line_total,note`)
      const [store] = await rows('store_settings?id=eq.1&select=slot_start,slot_end')
      text = orderMessage(o, items, store ?? { slot_start: '17:00', slot_end: '20:00' })
    } else if (kind === 'cancelled') {
      const items = await rows(`order_items?order_id=eq.${o.id}&select=name_snapshot,quantity,line_total`)
      text = cancelMessage(o, items)
    } else {
      text = utrMessage(o)
    }

    const chats = (Deno.env.get('TELEGRAM_CHAT_ID') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    if (!chats.length) return json({ error: 'TELEGRAM_CHAT_ID is not set.' }, 500)
    const results = []
    for (const chat_id of chats) {
      const r = await telegram('sendMessage', { chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true })
      // Express stays on top of the chat until it is delivered and unpinned.
      if (r.ok && kind === 'placed' && o.delivery_type === 'express') {
        await telegram('pinChatMessage', { chat_id, message_id: r.result.message_id })
      }
      results.push({ chat_id, ok: !!r.ok, error: r.ok ? undefined : r.description })
    }
    const sent = results.some((r) => r.ok)
    // Nothing reached Telegram: release the claim so a retry can send it.
    if (!sent) await claim(`id=eq.${o.id}`, flag ? { [flag]: false } : { tg_utr_sent: '' })
    return json({ sent, results })
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 500)
  }
})
