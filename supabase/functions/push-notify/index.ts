// App notifications for Jholzo (database update 065): Android through Firebase Cloud Messaging, iPhone through
// Apple Push Notifications (APNs, no Firebase in the iPhone app).
//
// Two kinds of calls:
//  1. Order updates, from the database triggers: { table: 'orders' | 'food_orders', id, kind }.
//     It reads the order itself and sends each update once (push_sent), so calling it again does nothing.
//  2. Offers and news, from Admin → App → Notifications: { campaign: <id> } with the owner's login; scheduled
//     ones (update 078) from the database's timer: { scheduled: <id> }.
//  3. Answers in Help & support (update 069), from a database trigger: { support_message: <id> }.
//  5. Update 103: a cancel code for the customer { cancel_code }, the rider at the door { door_call: {kind, id} },
//     Food Rescue waves { rescue, wave } (only phones whose app has the rescue screen).
//  4. New orders for the Partner app (update 083), from database triggers: { partner: 'orders' | 'food_orders', id, event }.
//     A silent, high-priority message wakes the riders' Partner apps; the app itself reads the orders and rings.
//  6. Update 115/116: a food order the customer confirmed, for its restaurant's phones: { restaurant: <food order id>, ring },
//     and { restaurant_cancel: <id> } when an order it accepted is cancelled. iPhone app topic: APNS_RESTAURANT_BUNDLE_ID
//     (optional, default com.jholzo.restaurant).
//  7. Update 120: the Jholzo Partner iPhone app (topic APNS_PARTNER_BUNDLE_ID, default com.jholzo.partner) gets new orders
//     as Time-Sensitive alerts with Jholzo's sound; untaken food orders ring again { partner, id, event: 'again', ring }
//     (iPhones only; Android repeats by itself). Only available riders ring (online in the new app, or not using it);
//     when nobody is available, everyone. { rider_watch: {kind, id} }: one gentle note that the customer is watching.
//
// Deploy:  npx supabase functions deploy push-notify --no-verify-jwt --project-ref <ref> --use-api
// Secrets: FCM_SERVICE_ACCOUNT = the whole JSON key of a Firebase service account (Android)
//          APNS_KEY = the text of the .p8 key, APNS_KEY_ID = its Key ID, APNS_TEAM_ID (iPhone)
//          APNS_BUNDLE_ID (optional, default com.jholzo.app)

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' } })

import { appleJwt, googleAssertion } from './sign.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SITE = 'https://jholzo.com'

const db = (path: string, init: RequestInit = {}) => {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  return fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  })
}

const rupee = (n: number) => {
  const v = Math.round(Number(n) * 100) / 100
  return '₹' + v.toLocaleString('en-IN', Number.isInteger(v) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })

// expiresAt (ms): a note that can't reach the phone by then is dropped (Food Rescue: its 15 minutes, update 105).
type Note = { title: string; body: string; link: string; kind: string; channel: 'orders' | 'offers'; image?: string; tag?: string; expiresAt?: number }

// Grocery: every step of the order. Since update 077 a new order gets "received" (30–45 minutes) and there is no
// separate "confirmed" (the case stays for calls already queued). The list of all messages is in
// docs/app-notifications.md.
function groceryNote(kind: string, o: Record<string, any>): Note | null {
  const n = `#${o.order_number}`
  const paid = o.payment_status === 'paid'
  const keepReady = paid ? 'Already paid ✓' : `Please keep ${rupee(o.total)} ready (cash or UPI).`
  const when = o.delivery_type === 'express' && o.express_by ? `by ${clock(o.express_by)}` : 'this evening'
  const base = { link: `${SITE}/track/${o.order_number}`, kind, channel: 'orders' as const, tag: String(o.order_number) }
  switch (kind) {
    case 'placed': {
      // Update 086: placed while the store was closed: delivered as soon as possible after it opens.
      const later = o.express_by && new Date(o.express_by).getTime() - new Date(o.created_at).getTime() > 90 * 60_000
      const promise = later
        ? `Our store is closed now. We will deliver it after we open, by ${clock(o.express_by)}.`
        : 'Our delivery partner leaves the store with it within 30 minutes.'
      return {
        ...base, title: 'Order received 🧾',
        body: o.payment_method === 'upi_now' && !paid
          ? `We got your order ${n}. Finish the UPI payment. ${promise}`
          : `We got your order ${n}. ${promise}`,
      }
    }
    case 'confirmed': return { ...base, title: 'Order confirmed ✅', body: `Your order ${n} is confirmed. We will deliver it ${when}.` }
    case 'on_the_way': return { ...base, title: 'Your order is on the way 🛵', body: `Our rider has left with your order ${n}. It will reach you in 10–15 minutes. ${keepReady}` }
    case 'arriving': return { ...base, title: 'Rider at your door 📍', body: `Our rider has reached your location with order ${n}. ${keepReady}` }
    case 'delivered': return { ...base, title: 'Your order has been delivered 🎉', body: `Order ${n} is delivered. Thank you for shopping with Jholzo. Keep shopping!` }
    case 'cancelled': return { ...base, title: 'Order cancelled', body: `Your order ${n} was cancelled${o.cancel_reason ? `: ${o.cancel_reason}` : '.'} Need help? Open Jholzo → Help.` }
  }
  return null
}

// Food: every step of the order, with the rider's first name once one has it. A rider taking the order sends
// nothing; "confirmed" is the rider's call to the restaurant (update 073).
function foodNote(kind: string, o: Record<string, any>): Note | null {
  const n = `#${o.order_number}`
  const place = String(o.restaurant_name || 'the restaurant').trim()
  const rider = String(o.rider_name || '').trim().split(/\s+/)[0] || 'Our rider'
  const pay = o.payment_method === 'upi' ? `Please keep ${rupee(o.total)} ready to pay by UPI.` : `Please keep ${rupee(o.total)} ready (cash or UPI).`
  const base = { link: `${SITE}/food-order/${o.order_number}`, kind: `food_${kind}`, channel: 'orders' as const, tag: String(o.order_number) }
  switch (kind) {
    case 'placed': return { ...base, title: 'Order received 🧾', body: `We got your order ${n} from ${place}. We are confirming it with the restaurant now.` }
    case 'confirmed': return { ...base, title: 'Your food is being prepared 🍳', body: `${place} has your order ${n} and is cooking it now.` }
    case 'to_restaurant': return { ...base, title: 'Rider on the way to the restaurant 🛵', body: `${rider} is going to ${place} to pick up your order ${n}.` }
    case 'at_restaurant': return { ...base, title: 'Rider at the restaurant 🥡', body: `${rider} has reached ${place}. Your food is being packed.` }
    case 'picked': return { ...base, title: 'Your food is on the way 🛵', body: `${rider} has picked up your food from ${place} and is coming to you. ${pay}` }
    case 'arriving': return { ...base, title: 'Rider at your door 📍', body: `${rider} has reached your location with order ${n}. ${pay}` }
    case 'delivered': return { ...base, title: 'Your order has been delivered 😋', body: `Enjoy your meal! Order ${n} is delivered. Thanks for ordering from Jholzo Food. Order again anytime!` }
    case 'cancelled': return { ...base, title: 'Food order cancelled', body: `Your order ${n} was cancelled${o.cancel_reason ? `: ${o.cancel_reason}` : '.'} Need help? Open Jholzo → Help.` }
  }
  return null
}

/* ---------- Android: Firebase (service account → OAuth token, kept while warm) ---------- */

let google = ''
let googleUntil = 0

async function googleToken(sa: { client_email: string; private_key: string }) {
  if (google && Date.now() < googleUntil - 60_000) return google
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: await googleAssertion(sa) }),
  })
  const body = await res.json()
  if (!body.access_token) throw new Error(`Google sign-in failed: ${JSON.stringify(body).slice(0, 200)}`)
  google = body.access_token
  googleUntil = Date.now() + (Number(body.expires_in) || 3600) * 1000
  return google
}

type Result = { r: 'ok' | 'gone' | 'fail'; why?: string }

// Firebase's answer in a few words, for the admin and for net._http_response ("why didn't it go?").
const reason = (status: number, text: string) => {
  try {
    const e = JSON.parse(text).error
    const code = (e?.details ?? []).map((d: { errorCode?: string }) => d.errorCode).find(Boolean)
    return `${status} ${code ?? e?.status ?? ''}: ${String(e?.message ?? '').slice(0, 160)}`.trim()
  } catch {
    return `${status}: ${text.slice(0, 160)}`
  }
}

async function fcm(message: Record<string, unknown>): Promise<Result> {
  const raw = Deno.env.get('FCM_SERVICE_ACCOUNT')
  if (!raw) return { r: 'fail', why: 'The FCM_SERVICE_ACCOUNT secret is not set in Supabase.' }
  let sa: { project_id: string; client_email: string; private_key: string }
  try {
    sa = JSON.parse(raw)
  } catch {
    return { r: 'fail', why: 'The FCM_SERVICE_ACCOUNT secret is not the whole JSON key file.' }
  }
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await googleToken(sa)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
  })
  if (res.ok) return { r: 'ok' }
  const text = await res.text()
  // Only an uninstalled app or a token that is no token at all is forgotten. Anything else (a wrong Firebase project,
  // a bad picture link, Firebase busy) keeps the token: before update 083 every "INVALID_ARGUMENT" deleted it, and the
  // app never saved it again, so that phone got nothing from then on.
  const gone = res.status === 404 || /UNREGISTERED/.test(text) || /registration token is not a valid/i.test(text)
  return { r: gone ? 'gone' : 'fail', why: reason(res.status, text) }
}

// Data only, high priority: the app shows it itself (push/PushService.kt), on its own loud channels, so it pops up on
// the screen with sound like WhatsApp, even when the app is closed. (With a "notification" part Android showed it by
// itself, quietly, on whatever channel the phone had.) Every app version reads title / body / link / image from data.
function sendAndroid(token: string, n: Note): Promise<Result> {
  const data: Record<string, string> = { title: n.title, body: n.body, kind: n.kind, link: n.link }
  if (n.image) data.image = n.image
  if (n.tag) data.tag = n.tag
  const ttl = n.expiresAt ? `${Math.max(1, Math.floor((n.expiresAt - Date.now()) / 1000))}s` : n.channel === 'offers' ? '86400s' : '21600s'
  return fcm({ token, data, android: { priority: 'HIGH', ttl } })
}

/* ---------- iPhone: APNs with a .p8 key (one ES256 token, shared, renewed every 45 minutes) ---------- */

// Apple refuses a new provider token more often than about once every 20 minutes ("429 TooManyProviderTokenUpdates").
// Before update 098 each start of this function signed its own, and 20 sends at once each signed one too, so
// iPhones failed. Now one token is kept in push_apple_token and every run uses it for 45 minutes (Apple's limit is
// 60). The renewal only takes the row if it is still old, so two runs at once end up with the same token.
const APPLE_TTL = 45 * 60_000
let apple: Promise<string> | null = null
let appleAt = 0

const signApple = () => appleJwt(Deno.env.get('APNS_KEY')!, Deno.env.get('APNS_KEY_ID')!, Deno.env.get('APNS_TEAM_ID') ?? 'J56X4MYK58')

async function sharedAppleToken(mode: 'use' | 'reread' | 'renew'): Promise<string> {
  const read = async () => {
    const res = await db('push_apple_token?id=eq.1&select=token,made_at')
    if (!res.ok) return null // update 098 not run: keep it in this run only
    const [row] = await res.json()
    return row ?? null
  }
  const row = await read()
  if (!row) return await signApple()
  const age = Date.now() - new Date(row.made_at).getTime()
  if (row.token && age < APPLE_TTL && mode !== 'renew') return row.token
  // Apple said the token is old: a new one, but never within 20 minutes of the last.
  if (row.token && mode === 'renew' && age < 20 * 60_000) return row.token
  const token = await signApple()
  const take = await db(`push_apple_token?id=eq.1&made_at=eq.${encodeURIComponent(row.made_at)}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ token, made_at: new Date().toISOString() }),
  })
  if (take.ok && (await take.json()).length) return token
  // Another run renewed it a moment ago: use theirs.
  return (await read())?.token || token
}

// 'use': this run's token (read again from the table after 5 minutes); 'reread': the table's token now (Apple
// refused ours as too new: another run may have stored a different one); 'renew': Apple said ours is expired.
function appleToken(mode: 'use' | 'reread' | 'renew' = 'use'): Promise<string> {
  if (mode === 'use' && apple && Date.now() - appleAt < 5 * 60_000) return apple
  appleAt = Date.now()
  // One promise for every send of this run, so 20 sends at once share one token.
  apple = sharedAppleToken(mode).catch((e) => {
    apple = null
    throw e
  })
  return apple
}

// Update 116: the Jholzo Restaurant app is its own bundle (same .p8 key, other topic), and its order alerts are
// Time-Sensitive with Jholzo's own sound and an Accept button (category NEW_ORDER).
type IosExtra = { topic?: string; aps?: Record<string, unknown>; data?: Record<string, unknown> }
const RESTAURANT_TOPIC = () => Deno.env.get('APNS_RESTAURANT_BUNDLE_ID') ?? 'com.jholzo.restaurant'
const PARTNER_TOPIC = () => Deno.env.get('APNS_PARTNER_BUNDLE_ID') ?? 'com.jholzo.partner'

async function sendIos(token: string, env: string, n: Note, retry = true, x: IosExtra = {}): Promise<Result> {
  if (!Deno.env.get('APNS_KEY') || !Deno.env.get('APNS_KEY_ID')) return { r: 'fail', why: 'The APNS_KEY / APNS_KEY_ID secrets are not set in Supabase.' }
  const host = env === 'dev' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com'
  const res = await fetch(`${host}/3/device/${token}`, {
    method: 'POST',
    headers: {
      authorization: `bearer ${await appleToken()}`,
      'apns-topic': x.topic ?? Deno.env.get('APNS_BUNDLE_ID') ?? 'com.jholzo.app',
      'apns-push-type': 'alert',
      'apns-priority': '10',
      ...(n.tag ? { 'apns-collapse-id': n.tag.slice(0, 64) } : {}),
      ...(n.expiresAt ? { 'apns-expiration': String(Math.floor(n.expiresAt / 1000)) } : {}),
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      aps: { alert: { title: n.title, body: n.body }, sound: 'default', 'thread-id': n.channel, ...(n.image ? { 'mutable-content': 1 } : {}), ...(x.aps ?? {}) },
      link: n.link,
      kind: n.kind,
      ...(n.image ? { image: n.image } : {}),
      ...(x.data ?? {}),
    }),
  })
  if (res.ok) return { r: 'ok' }
  const text = await res.text()
  // The token was refused as old or too new: once more with the shared one (renewed if it is old).
  if (retry && /TooManyProviderTokenUpdates|ExpiredProviderToken|InvalidProviderToken/.test(text)) {
    await appleToken(/ExpiredProviderToken/.test(text) ? 'renew' : 'reread')
    return sendIos(token, env, n, false, x)
  }
  const gone = res.status === 410 || /BadDeviceToken|Unregistered|DeviceTokenNotForTopic/.test(text)
  return { r: gone ? 'gone' : 'fail', why: `Apple ${res.status}: ${text.slice(0, 160)}` }
}

type Target = { token: string; platform: string; env: string }

async function sendAll(targets: Target[], n: Note | ((t: Target) => Promise<Result>)) {
  let sent = 0
  let failed = 0
  let error = ''
  const gone: string[] = []
  // A few at a time, so a big list finishes quickly without flooding.
  for (let i = 0; i < targets.length; i += 20) {
    const results = await Promise.all(targets.slice(i, i + 20).map(async (t): Promise<[string, Result]> => {
      try {
        if (typeof n === 'function') return [t.token, await n(t)]
        return [t.token, t.platform === 'ios' ? await sendIos(t.token, t.env, n) : await sendAndroid(t.token, n)]
      } catch (e) {
        return [t.token, { r: 'fail', why: e instanceof Error ? e.message : String(e) }]
      }
    }))
    for (const [token, res] of results) {
      if (res.r === 'ok') sent++
      else failed++
      if (res.r === 'gone') gone.push(token)
      if (res.r === 'fail' && !error) error = res.why ?? 'failed'
    }
  }
  for (const token of gone) await db(`device_tokens?token=eq.${encodeURIComponent(token)}`, { method: 'DELETE' })
  return { sent, failed, removed: gone.length, ...(error ? { error } : {}) }
}

// Customer phones only (update 083: the Partner app has tokens too). Before 083 there is no "app" column: all tokens.
async function customerTokens(filter: string): Promise<Target[]> {
  let res = await db(`device_tokens?${filter}&app=eq.customer&select=token,platform,env`)
  if (!res.ok) res = await db(`device_tokens?${filter}&select=token,platform,env`)
  const rows = res.ok ? await res.json() : []
  return Array.isArray(rows) ? rows : []
}

/* ---------- 1. order updates ---------- */

async function orderUpdate(table: string, id: string, kind: string) {
  if (!['orders', 'food_orders'].includes(table) || !UUID.test(id)) return json({ error: 'bad request' }, 400)
  // Once per order and update.
  const claim = await db('push_sent', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
    body: JSON.stringify({ key: `${table}:${id}:${kind}` }),
  })
  if (!claim.ok || (await claim.json()).length === 0) return json({ skipped: 'already sent' })
  const [o] = await (await db(`${table}?id=eq.${id}&select=*`)).json()
  if (!o) return json({ error: 'order not found' }, 404)
  // Old events (a replayed call) are not sent.
  if (Date.now() - new Date(o.created_at).getTime() > 3 * 86_400_000) return json({ skipped: 'old order' })
  const note = table === 'orders' ? groceryNote(kind, o) : foodNote(kind, o)
  if (!note) return json({ error: 'unknown update' }, 400)
  const phones = [o.customer_phone, o.ordered_by_phone].filter((p: string) => /^[0-9]{10}$/.test(p ?? ''))
  if (!phones.length) return json({ sent: 0 })
  const targets = await customerTokens(`phone=in.(${phones.join(',')})`)
  return json({ phones: phones.length, phones_with_app: targets.length, ...(await sendAll(targets, note)) })
}

/* ---------- 2. offers and news from the admin ---------- */

async function campaign(req: Request, id: string) {
  if (!UUID.test(id)) return json({ error: 'bad request' }, 400)
  // Only the owner may send: check the login that called with the database's own is_admin().
  const auth = req.headers.get('Authorization') ?? ''
  const check = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/is_admin`, {
    method: 'POST',
    headers: { apikey: Deno.env.get('SUPABASE_ANON_KEY')!, Authorization: auth, 'Content-Type': 'application/json' },
    body: '{}',
  })
  if (!check.ok || (await check.json()) !== true) return json({ error: 'Only the owner can send notifications.' }, 403)
  return await sendCampaign(id)
}

/* ---------- 2b. scheduled ones (update 078), from the database's timer ---------- */

// No login: the timer calls it. It only sends a notification the owner saved for a time that has now come (the
// database moved it to "queued"), so calling it does nothing else.
async function scheduled(id: string) {
  if (!UUID.test(id)) return json({ error: 'bad request' }, 400)
  const [c] = await (await db(`push_campaigns?id=eq.${id}&select=status,send_at`)).json()
  if (!c || c.status !== 'queued' || !c.send_at || new Date(c.send_at).getTime() > Date.now() + 60_000) return json({ skipped: 'not due' })
  return await sendCampaign(id)
}

// {name} becomes this phone's first name; without one, the wording the owner wrote for that.
type Person = Target & { name?: string }
const named = (c: { title: string; body: string; title_plain?: string; body_plain?: string }, name = '') => name
  ? { title: c.title.replaceAll('{name}', name), body: c.body.replaceAll('{name}', name) }
  : { title: c.title_plain ?? '', body: c.body_plain ?? '' }

// Busy or cut off: worth another try. (A phone that removed the app is "gone"; a message Firebase or Apple calls wrong stays wrong.)
const again = (res: Result) => res.r === 'fail' && !/^(Apple )?400|^No wording/.test(res.why ?? '')

// Sends one saved notification. Taking it ("queued" → "sending") happens once, so two calls never send it twice.
// Update 153: each phone reached is written down (push_done), so a round that is cut off goes on where it stopped, and
// phones that were not reached get it in the timer's next round (push_campaign_round).
async function sendCampaign(id: string) {
  const started = Date.now()
  const claim = await db(`push_campaigns?id=eq.${id}&status=eq.queued`, {
    method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ status: 'sending' }),
  })
  const [c] = claim.ok ? await claim.json() : []
  if (!c) return json({ error: 'This one was already sent.' }, 409)
  const round = async (left: number, error: string) => {
    const res = await db('rpc/push_campaign_round', { method: 'POST', body: JSON.stringify({ p_campaign: id, p_left: left, p_error: error }) })
    return res.ok ? (await res.text()).replaceAll('"', '') : ''
  }
  let left = 1
  try {
    // Each phone with its first name (update 139), in one JSON value (a list of rows stops at 1,000).
    const people = await db('rpc/push_campaign_people', { method: 'POST', body: JSON.stringify({ p_campaign: id }) })
    if (!people.ok) throw new Error(`The list of phones did not come: ${people.status}`)
    const targets: Person[] = await people.json()
    const note: Note = { title: c.title, body: c.body, link: c.link || SITE, kind: 'offer', channel: 'offers', image: c.image || undefined }
    const withName = /\{name\}/.test(c.title + c.body)
    const one = async (t: Person): Promise<Result> => {
      const n = withName ? { ...note, ...named(c, t.name) } : note
      if (!n.title || !n.body || /\{name\}/.test(n.title + n.body)) return { r: 'fail', why: 'No wording without a name.' }
      try {
        return t.platform === 'ios' ? await sendIos(t.token, t.env, n) : await sendAndroid(t.token, n)
      } catch (e) {
        return { r: 'fail', why: e instanceof Error ? e.message : String(e) }
      }
    }
    left = targets.length
    let error = ''
    let sent = 0
    for (let i = 0; i < targets.length && Date.now() - started < 100_000; i += 40) {
      const part = targets.slice(i, i + 40)
      const results = await Promise.all(part.map(one))
      // Firebase or Apple busy: these phones once more, after 1 and then 3 seconds.
      for (const wait of [1_000, 3_000]) {
        const busy = results.flatMap((res, k) => again(res) ? [k] : [])
        if (!busy.length) break
        await new Promise((go) => setTimeout(go, wait))
        await Promise.all(busy.map(async (k) => { results[k] = await one(part[k]) }))
      }
      const done = part.flatMap((t, k) => again(results[k]) ? [] : [{ campaign: id, token: t.token, ok: results[k].r === 'ok' }])
      if (done.length) await db('push_done?on_conflict=campaign,token', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify(done) })
      await db(`push_campaigns?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ beat_at: new Date().toISOString() }) })
      left -= done.length
      sent += results.filter((res) => res.r === 'ok').length
      error ||= results.find((res) => res.r === 'fail')?.why ?? ''
      for (const [k, res] of results.entries()) if (res.r === 'gone') await db(`device_tokens?token=eq.${encodeURIComponent(part[k].token)}`, { method: 'DELETE' })
    }
    const status = await round(left, error || (left > 0 ? 'Out of time' : ''))
    return json({ status, targeted: targets.length, sent, left, ...(error ? { error } : {}) })
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    await round(Math.max(1, left), error)
    return json({ error }, 500)
  }
}

/* ---------- 3. answers in Help & support ---------- */

async function supportAnswer(id: string) {
  if (!UUID.test(id)) return json({ error: 'bad request' }, 400)
  const claim = await db('push_sent', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
    body: JSON.stringify({ key: `support_messages:${id}` }),
  })
  if (!claim.ok || (await claim.json()).length === 0) return json({ skipped: 'already sent' })
  const [m] = await (await db(`support_messages?id=eq.${id}&select=*`)).json()
  if (!m || m.internal || m.sender === 'customer') return json({ error: 'not found' }, 404)
  if (Date.now() - new Date(m.created_at).getTime() > 86_400_000) return json({ skipped: 'old' })
  const [t] = await (await db(`support_tickets?id=eq.${m.ticket_id}&select=id,ticket_number,customer_phone`)).json()
  if (!t || !/^[0-9]{10}$/.test(t.customer_phone ?? '')) return json({ sent: 0 })
  const body = String(m.body || 'Open the app to see the answer.')
  const note: Note = {
    title: m.sender === 'system' ? `Request ${t.ticket_number} resolved` : 'Jholzo Support replied',
    body: body.length > 180 ? body.slice(0, 179) + '…' : body,
    link: `${SITE}/help/${t.id}`, kind: 'support', channel: 'orders', tag: `support-${t.ticket_number}`,
  }
  const targets = await customerTokens(`phone=eq.${t.customer_phone}`)
  return json(await sendAll(targets, note))
}

/* ---------- 4. wake the Partner app for a new order (update 083) ---------- */

// The same people partner_alerts() shows the order to. Food nobody took: every active rider and the owner. Grocery:
// the owner when it is new; once confirmed, its rider, or every rider while nobody has it.
async function partnerAlert(table: string, id: string, event: string, ring = 1) {
  if (!['orders', 'food_orders'].includes(table) || !UUID.test(id) || !/^[a-z]{1,12}$/.test(event)) return json({ error: 'bad request' }, 400)
  const [o] = await (await db(`${table}?id=eq.${id}&select=id,order_number,area,total,status,rider_id,created_at${table === 'orders' ? ',dispatch' : ',restaurant_name'}`)).json()
  if (!o) return json({ error: 'order not found' }, 404)
  if (!['placed', 'confirmed'].includes(o.status) || Date.now() - new Date(o.created_at).getTime() > 20 * 3_600_000) return json({ skipped: 'not open' })
  const claim = await db('push_sent', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
    body: JSON.stringify({ key: `partner:${table}:${id}:${event}:${o.rider_id ?? ''}${ring > 1 ? `:${ring}` : ''}` }),
  })
  if (!claim.ok || (await claim.json()).length === 0) return json({ skipped: 'already sent' })
  // Update 120: riders who use the new apps ring only while online; when nobody is available, everyone rings.
  // Update 128: "online" counts only with a sign from the app in the last 4 minutes (a closed app is not available).
  const riders = async () => {
    let res = await db('riders?active=is.true&role=eq.rider&select=user_id,uses_app,online,last_seen,online_at')
    if (!res.ok) res = await db('riders?active=is.true&role=eq.rider&select=user_id')
    const all = (await res.json()) as { user_id: string; uses_app?: boolean; online?: boolean; last_seen?: string; online_at?: string }[]
    const fresh = (r: { last_seen?: string; online_at?: string }) => {
      const at = r.last_seen ?? r.online_at
      return !!at && Date.now() - new Date(at).getTime() < 4 * 60_000
    }
    const free = all.filter((r) => !r.uses_app || (r.online && fresh(r)))
    return (free.length ? free : all).map((r) => r.user_id)
  }
  const owners = async () => ((await (await db('admins?select=user_id')).json()) as { user_id: string }[]).map((r) => r.user_id)
  const users = new Set<string>()
  if (table === 'food_orders') {
    if (!o.rider_id) for (const u of [...await riders(), ...await owners()]) users.add(u)
  } else {
    if (event === 'new') for (const u of await owners()) users.add(u)
    if (o.status === 'confirmed') {
      if (o.rider_id) users.add(o.rider_id)
      else if (!o.dispatch) for (const u of await riders()) users.add(u)
    }
  }
  const ids = [...users].filter((u) => UUID.test(u))
  if (!ids.length) return json({ sent: 0 })
  const res = await db(`device_tokens?app=eq.partner&user_id=in.(${ids.join(',')})&select=token,platform,env`)
  let targets: Target[] = res.ok ? await res.json() : []
  if (!Array.isArray(targets)) targets = []
  if (ring > 1) targets = targets.filter((t) => t.platform === 'ios')
  // Android: data only (the app rings itself), high priority so it wakes a sleeping phone at once; after 5 minutes it
  // is no news any more. iPhone: a Time-Sensitive alert with Jholzo's sound (update 120).
  const kind = table === 'food_orders' ? 'food' : 'grocery'
  const note: Note = {
    title: ring > 1 ? `🔔 Order #${o.order_number} still needs a rider (${ring})` : kind === 'food' ? `🛵 New food order #${o.order_number}` : `🛵 Grocery order #${o.order_number}`,
    body: `${kind === 'food' ? `${o.restaurant_name ?? 'Restaurant'} → ` : ''}${o.area || 'Dergaon'} · ${rupee(Number(o.total ?? 0))}. Tap to take it.`,
    link: '', kind: 'rider_order', channel: 'orders', tag: `rider-${o.order_number}`, expiresAt: Date.now() + 10 * 60_000,
  }
  return json({ riders: ids.length, ...(await sendAll(targets, (t) => t.platform === 'ios'
    ? sendIos(t.token, t.env, note, true, {
        topic: PARTNER_TOPIC(),
        aps: { sound: 'order.caf', 'interruption-level': 'time-sensitive', category: 'RIDER_ORDER', 'relevance-score': 1 },
        data: { order_kind: kind, order_id: id, order_no: String(o.order_number) },
      })
    : fcm({
        token: t.token,
        data: { type: 'new_order', kind, id, event },
        android: { priority: 'HIGH', ttl: '300s' },
      }))) })
}

// Update 120: the customer opened the live map. One gentle note to the rider's iPhone app, with a safety line.
async function riderWatch(kind: string, id: string) {
  if (!['food', 'grocery'].includes(kind) || !UUID.test(id)) return json({ error: 'bad request' }, 400)
  const table = kind === 'food' ? 'food_orders' : 'orders'
  const [o] = await (await db(`${table}?id=eq.${id}&select=order_number,rider_id`)).json()
  if (!o?.rider_id) return json({ skipped: 'no rider' })
  const claim = await db('push_sent', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
    body: JSON.stringify({ key: `rider_watch:${id}` }),
  })
  if (!claim.ok || (await claim.json()).length === 0) return json({ skipped: 'already sent' })
  const res = await db(`device_tokens?app=eq.partner&platform=eq.ios&user_id=eq.${o.rider_id}&select=token,platform,env`)
  const targets: Target[] = res.ok ? await res.json() : []
  const note: Note = {
    title: `👀 Customer is watching #${o.order_number} on the map`,
    body: 'They can see you coming. Go quickly, but ride safe and follow traffic rules.',
    link: '', kind: 'rider_watch', channel: 'orders', tag: `watch-${o.order_number}`, expiresAt: Date.now() + 15 * 60_000,
  }
  return json(await sendAll(Array.isArray(targets) ? targets : [], (t) => sendIos(t.token, t.env, note, true, {
    topic: PARTNER_TOPIC(), aps: { 'interruption-level': 'active' }, data: { order_kind: kind, order_id: id },
  })))
}

// Update 115 / 116: a food order the customer confirmed rings the restaurant's own phones (its logins in
// restaurant_logins): the Jholzo Restaurant app (iPhone: Time-Sensitive alert with Jholzo's sound and an Accept
// button; Android: a data message, the app rings itself) and the Partner app (data message). The database sends
// ring 1 at once and rings 2–5 a minute apart while nobody answers (update 116).
async function restaurantLogins(restaurantId: string): Promise<string[]> {
  const rows = await (await db(`restaurant_logins?restaurant_id=eq.${restaurantId}&active=is.true&user_id=not.is.null&select=user_id`)).json()
  return (Array.isArray(rows) ? rows : []).map((r: { user_id: string }) => r.user_id).filter((u: string) => UUID.test(u))
}

async function restaurantTargets(ids: string[]): Promise<(Target & { app: string })[]> {
  if (!ids.length) return []
  const res = await db(`device_tokens?app=in.(partner,restaurant)&user_id=in.(${ids.join(',')})&select=token,platform,env,app`)
  const rows = res.ok ? await res.json() : []
  return Array.isArray(rows) ? rows : []
}

async function restaurantAlert(id: string, ring: number) {
  if (!UUID.test(id)) return json({ error: 'bad request' }, 400)
  const n = Math.max(1, Math.min(9, Math.floor(ring) || 1))
  const [o] = await (await db(`food_orders?id=eq.${id}&select=id,order_number,status,restaurant_id,restaurant_status,restaurant_bill,menu_total,created_at`)).json()
  if (!o || !o.restaurant_id) return json({ error: 'order not found' }, 404)
  if (!['placed', 'confirmed'].includes(o.status) || o.restaurant_status
      || Date.now() - new Date(o.created_at).getTime() > 20 * 3_600_000) return json({ skipped: 'not open' })
  const claim = await db('push_sent', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
    body: JSON.stringify({ key: n === 1 ? `restaurant:${id}` : `restaurant:${id}:${n}` }),
  })
  if (!claim.ok || (await claim.json()).length === 0) return json({ skipped: 'already sent' })
  const ids = await restaurantLogins(o.restaurant_id)
  const targets = await restaurantTargets(ids)
  if (!targets.length) return json({ sent: 0 })
  const items = await (await db(`food_order_items?order_id=eq.${id}&from_store=is.false&select=name,variant,qty`)).json()
  const dishes = (Array.isArray(items) ? items : []).map((i: any) => `${i.qty} × ${i.name}${i.variant ? ` (${i.variant})` : ''}`).join(', ')
  const bill = Math.round(Number(o.restaurant_bill ?? o.menu_total ?? 0))
  const note: Note = {
    title: n === 1 ? `🔔 New order #${o.order_number}` : `🔔 Order #${o.order_number} is waiting (${n})`,
    body: `${dishes || 'New order'} · your bill ${rupee(bill)}. Tap Accept.`,
    link: '', kind: 'restaurant_order', channel: 'orders', tag: `rorder-${o.order_number}`,
    expiresAt: Date.now() + 10 * 60_000,
  }
  return json({ logins: ids.length, ring: n, ...(await sendAll(targets, (t) => {
    const app = (t as Target & { app: string }).app
    if (app === 'restaurant' && t.platform === 'ios') {
      return sendIos(t.token, t.env, note, true, {
        topic: RESTAURANT_TOPIC(),
        aps: { sound: 'order.caf', 'interruption-level': 'time-sensitive', category: 'NEW_ORDER', 'relevance-score': 1 },
        data: { order_id: id, order_no: String(o.order_number) },
      })
    }
    return fcm({
      token: t.token,
      data: { type: 'new_order', kind: 'food', id, event: 'restaurant', ring: String(n) },
      android: { priority: 'HIGH', ttl: '300s' },
    })
  })) })
}

// Update 116: an order the restaurant accepted was cancelled: "Stop cooking".
async function restaurantCancel(id: string) {
  if (!UUID.test(id)) return json({ error: 'bad request' }, 400)
  const [o] = await (await db(`food_orders?id=eq.${id}&select=id,order_number,status,restaurant_id`)).json()
  if (!o || o.status !== 'cancelled' || !o.restaurant_id) return json({ skipped: 'not cancelled' })
  const claim = await db('push_sent', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
    body: JSON.stringify({ key: `restaurant_cancel:${id}` }),
  })
  if (!claim.ok || (await claim.json()).length === 0) return json({ skipped: 'already sent' })
  const targets = (await restaurantTargets(await restaurantLogins(o.restaurant_id))).filter((t) => t.app === 'restaurant')
  const note: Note = {
    title: `❌ Order #${o.order_number} cancelled`,
    body: 'Stop cooking this order. Jholzo will call you if anything is needed.',
    link: '', kind: 'restaurant_cancel', channel: 'orders', tag: `rcancel-${o.order_number}`,
  }
  return json(await sendAll(targets, (t) => t.platform === 'ios'
    ? sendIos(t.token, t.env, note, true, { topic: RESTAURANT_TOPIC(), aps: { sound: 'order.caf', 'interruption-level': 'time-sensitive' }, data: { order_id: id } })
    : fcm({ token: t.token, data: { type: 'order_cancelled', id }, android: { priority: 'HIGH', ttl: '600s' } })))
}

/* ---------- 5. rider issues and Food Rescue (update 103) ---------- */

/** The customer phones of an order (the receiver and whoever ordered for them). */
async function orderPhones(kind: string, id: string): Promise<{ phones: string[]; number: string }> {
  const table = kind === 'grocery' ? 'orders' : 'food_orders'
  const [o] = await (await db(`${table}?id=eq.${id}&select=order_number,customer_phone,ordered_by_phone`)).json()
  if (!o) return { phones: [], number: '' }
  return { phones: [o.customer_phone, o.ordered_by_phone].filter((p: string) => /^[0-9]{10}$/.test(p ?? '')), number: String(o.order_number) }
}

/** WhatsApp authentication template (the same one as the login code, update 101). */
async function whatsappCode(phone: string, code: string) {
  const name = Deno.env.get('WA_OTP_TEMPLATE')
  if (!name || !Deno.env.get('WA_TOKEN') || !Deno.env.get('WA_PHONE_ID')) return false
  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${Deno.env.get('WA_PHONE_ID')}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${Deno.env.get('WA_TOKEN')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', to: `91${phone}`, type: 'template',
        template: {
          name, language: { code: Deno.env.get('WA_OTP_LANG') || 'en' },
          components: [
            { type: 'body', parameters: [{ type: 'text', text: code }] },
            { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
          ],
        },
      }),
    })
    return res.ok
  } catch {
    return false
  }
}

// The rider asked to cancel at the door: the code goes to the customer only (notification + WhatsApp; the app's
// order page shows it too, update 104).
async function cancelCode(id: string) {
  if (!UUID.test(id)) return json({ error: 'bad request' }, 400)
  const [c] = await (await db(`order_cancel_codes?id=eq.${id}&select=kind,order_id,code_plain,done`)).json()
  if (!c || c.done || !c.code_plain) return json({ skipped: 'no code' })
  const { phones, number } = await orderPhones(c.kind, c.order_id)
  const link = c.kind === 'grocery' ? `${SITE}/track/${number}` : `${SITE}/food-order/${number}`
  const note: Note = {
    title: `Cancel order #${number}? Code ${c.code_plain}`,
    body: `Our rider asked to cancel your order. Only if you want to cancel it, tell the rider this code: ${c.code_plain}. Don't share it otherwise.`,
    link, kind: 'cancel_code', channel: 'orders', tag: `cancel-${number}`,
  }
  const targets = phones.length ? await customerTokens(`phone=in.(${phones.join(',')})`) : []
  const push = await sendAll(targets, note)
  let wa = 0
  for (const p of phones) if (await whatsappCode(p, c.code_plain)) wa++
  // Update 104: the code stays (only the customer can read it, in the app's order page) until the order is cancelled
  // or a new code is asked for; the database wipes it then.
  return json({ ...push, whatsapp: wa })
}

// "Customer not answering": the rider is at the door.
async function doorCall(kind: string, id: string) {
  if (!UUID.test(id)) return json({ error: 'bad request' }, 400)
  const { phones, number } = await orderPhones(kind, id)
  if (!phones.length) return json({ sent: 0 })
  const note: Note = {
    title: '🛵 Our rider is at your door',
    body: `Your order #${number} is here. Please answer the rider's call. They wait 10 minutes, then the order goes back.`,
    link: kind === 'grocery' ? `${SITE}/track/${number}` : `${SITE}/food-order/${number}`,
    kind: 'door_call', channel: 'orders', tag: `door-${number}`,
  }
  return json(await sendAll(await customerTokens(`phone=in.(${phones.join(',')})`), note))
}

// Food Rescue: this wave's phones (2 / 5 / 8 km, the new app only, each phone once).
async function rescueWave(id: string, wave: number) {
  if (!UUID.test(id)) return json({ error: 'bad request' }, 400)
  const km = wave >= 3 ? 8 : wave === 2 ? 5 : 2
  const [x] = await (await db(`food_rescues?id=eq.${id}&select=status,price,was_price,restaurant_name,items,expires_at`)).json()
  if (!x || x.status !== 'open') return json({ skipped: 'not open' })
  const res = await db('rpc/food_rescue_targets', { method: 'POST', body: JSON.stringify({ p_id: id, p_km: km }) })
  const rows = res.ok ? await res.json() : []
  const targets: Target[] = Array.isArray(rows) ? rows.map((r: any) => ({ token: r.token, platform: r.platform, env: r.env })) : []
  const items = (x.items ?? []) as { name: string; qty: number }[]
  const first = items[0] ? `${items[0].name}${items[0].qty > 1 ? ` ×${items[0].qty}` : ''}` : 'Fresh food'
  const more = items.length > 1 ? ` + ${items.length - 1} more` : ''
  const mins = Math.max(1, Math.ceil((new Date(x.expires_at).getTime() - Date.now()) / 60000))
  const note: Note = {
    title: `🔥 Food Rescue near you · only ${rupee(x.price)}`,
    body: `${first}${more} from ${x.restaurant_name}, freshly made, ${rupee(x.price)} instead of ${rupee(x.was_price)}, free delivery. Only one, ${mins} min left. Tap to grab it!`,
    link: `${SITE}/rescue/${id}`, kind: 'rescue', channel: 'offers', tag: `rescue-${id}`,
    expiresAt: new Date(x.expires_at).getTime(),
  }
  return json({ wave, km, ...(await sendAll(targets, note)) })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return json({})
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  try {
    const body = await req.json()
    if (body.campaign) return await campaign(req, String(body.campaign))
    if (body.scheduled) return await scheduled(String(body.scheduled))
    if (body.support_message) return await supportAnswer(String(body.support_message))
    if (body.partner) return await partnerAlert(String(body.partner), String(body.id ?? ''), String(body.event ?? ''), Math.max(1, Math.min(9, Math.floor(Number(body.ring ?? 1)) || 1)))
    if (body.rider_watch) return await riderWatch(String(body.rider_watch.kind ?? ''), String(body.rider_watch.id ?? ''))
    if (body.restaurant) return await restaurantAlert(String(body.restaurant), Number(body.ring ?? 1))
    if (body.restaurant_cancel) return await restaurantCancel(String(body.restaurant_cancel))
    if (body.cancel_code) return await cancelCode(String(body.cancel_code))
    if (body.door_call) return await doorCall(String(body.door_call.kind ?? ''), String(body.door_call.id ?? ''))
    if (body.rescue) return await rescueWave(String(body.rescue), Number(body.wave ?? 1))
    return await orderUpdate(String(body.table ?? ''), String(body.id ?? ''), String(body.kind ?? ''))
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 500)
  }
})
