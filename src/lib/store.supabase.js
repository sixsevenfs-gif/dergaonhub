// Real database data layer (Supabase). Same functions as store.demo.js; see supabase/schema.sql.
// Customers get an anonymous login per device; the admin logs in with email + password.
import { supabase as sb } from './supabase.js'
import { parseCSV } from './csv.js'
import { cleanPhone, dateStr, matches, slotDate } from './format.js'
import { cleanProductName } from './productName.js'
import { packagingFee, validPoint } from './delivery.js'
import { walletReport } from './walletReport.js'
import { cartRows } from './carts.js'
import { COST_DEFAULTS, dayProfit } from './profit.js'
import { salesTotals } from './report.js'
import { linkPartnerApp, partnerAppSignedOut, partnerAppUser } from './partnerApp.js'

const CUSTOMER_KEY = 'dergaonhub-customer'
const listeners = new Set()
const notify = () => listeners.forEach((fn) => fn())

export const subscribe = (fn) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

const fail = (msg) => {
  throw new Error(msg)
}

// Supabase returns { data, error }; turn errors into normal exceptions with the database message.
function check({ data, error }) {
  if (error) throw new Error(error.message || 'Something went wrong. Please try again.')
  return data
}

const byName = (a, b) => a.name.localeCompare(b.name)
const sum = (list, f) => list.reduce((s, x) => s + f(x), 0)
const now = () => new Date().toISOString()

/* ---------- login ---------- */

// Every visitor gets an anonymous login, so the orders they place belong to this device.
let ready = null
function session() {
  ready ??= (async () => {
    const { data } = await sb.auth.getSession()
    if (!data.session) check(await sb.auth.signInAnonymously())
  })().catch((err) => {
    ready = null
    throw err
  })
  return ready
}

// sb is null in demo mode (no keys); this file is then never used.
if (sb) sb.auth.onAuthStateChange(() => notify())

// role: 'owner', 'executive' (order desk, update 032) or '' (not allowed on the dashboard).
export async function adminSession() {
  const { data } = await sb.auth.getSession()
  const user = data.session?.user
  if (!user) return { email: '', isAdmin: false, role: '' }
  // Update 095: the owner may be logged in by phone OTP (that login is anonymous); team logins are email logins.
  // Update 149: a manager has the owner's rights, but is not the owner (before 149 is_manager() doesn't exist: nobody is).
  const [owner, mgr] = await Promise.all([sb.rpc('is_admin').then(check), sb.rpc('is_manager').then((r) => r.data === true)])
  const manager = mgr && !owner
  const isAdmin = !!owner || manager
  // Update 154: the manager's first day; nothing older reaches this login (null before that update).
  const from = manager ? (await sb.rpc('manager_from')).data : null
  if (user.is_anonymous && !isAdmin) return { email: '', isAdmin: false, role: '' }
  // Before update 032 is_executive() doesn't exist: nobody is an executive yet.
  const isExecutive = !isAdmin && !!(await sb.rpc('is_executive')).data
  // Update 094: a Viewer sees the dashboard and changes nothing (before 094 is_viewer() doesn't exist: nobody is).
  const isViewer = !isAdmin && !isExecutive && (await sb.rpc('is_viewer')).data === true
  return { email: user.email, isAdmin, role: isAdmin ? 'owner' : isExecutive ? 'executive' : isViewer ? 'viewer' : '', manager, from }
}

/* ---------- owner login by phone OTP (update 095) ---------- */

// Admin → Settings: { otp, phone_end, since }; null before update 095.
export async function ownerLoginStatus() {
  const { data, error } = await sb.rpc('owner_login_status')
  return error ? null : data
}

async function ownerOtp(phone) {
  const res = await otpCall({ action: 'send', phone: cleanPhone(phone) })
  if (res?.skip) fail('OTP SMS is switched off right now (it switches itself off when the SMS service fails). Turn it on in Settings, or log in with email.')
  if (!res?.sent) fail(res?.error || 'Could not send the OTP. Please try again.')
  return res
}

// Update 149: a manager's number (false before that update).
const managerPhone = async (phone) => (await sb.rpc('manager_phone_ok', { p_phone: cleanPhone(phone) })).data === true

/** Login page: send the OTP, only to the owner's or a manager's number. */
export async function ownerOtpSend(phone) {
  await session()
  const ok = await sb.rpc('owner_phone_ok', { p_phone: cleanPhone(phone) })
  if (ok.error) fail(/owner_phone_ok|schema cache|does not exist/i.test(ok.error.message) ? 'Run update 095 first.' : ok.error.message)
  if (ok.data !== true && !(await managerPhone(phone))) fail('This number can\'t open the Admin. Check the number, or ask the owner to add it.')
  await leaveOtherLogin()
  return ownerOtp(phone)
}

// A shop's, rider's or team login (email + password) open in this browser is left first, on this browser only: the
// owner must never be that shared login, or whoever else uses it would be the owner too (update 155).
async function leaveOtherLogin() {
  const { data } = await sb.auth.getSession()
  if (!data.session?.user?.email) return
  await sb.auth.signOut({ scope: 'local' })
  ready = null
  await session()
}

/** Login page: check the OTP; this login becomes the owner, every other owner login stops. */
export async function ownerOtpLogin(phone, code) {
  await verifyOtp(phone, code)
  // A manager's login never touches the owner's.
  check(await sb.rpc((await managerPhone(phone)) ? 'manager_otp_login' : 'owner_otp_login', { p_phone: cleanPhone(phone) }))
  notify()
}

/** Settings: send the OTP to the number the owner wants to log in with. */
export const ownerPhoneOtp = (phone) => ownerOtp(phone)

/** Settings: verify it and switch the owner's login to this number (this login stays in). */
export async function ownerSetPhone(phone, code) {
  await verifyOtp(phone, code)
  check(await sb.rpc('owner_set_phone', { p_phone: cleanPhone(phone) }))
  notify()
}

export async function adminSignIn(email, password) {
  check(await sb.auth.signInWithPassword({ email: email.trim(), password }))
  const s = await adminSession()
  if (!s.role) {
    await sb.auth.signOut()
    ready = null
    fail('This login is not on the Jholzo team. Owner? Log in with your phone number and OTP.')
  }
  return s
}

export async function adminSignOut() {
  await sb.auth.signOut()
  partnerAppSignedOut()
  ready = null
  notify()
}

export async function resetDemo() {
  fail('Reset is only for demo mode.')
}

/* ---------- store settings ---------- */

const hm = (t) => String(t ?? '').slice(0, 5)
const toStore = (r) => ({
  ...r,
  open_time: hm(r.open_time), close_time: hm(r.close_time), cutoff_time: hm(r.cutoff_time),
  slot_start: hm(r.slot_start), slot_end: hm(r.slot_end),
  ...(r.express_from === undefined ? {} : { express_from: hm(r.express_from), express_until: hm(r.express_until) }), // after 027
  max_delivery_km: Number(r.max_delivery_km),
  pack_mid_from: Number(r.pack_mid_from ?? 500), pack_high_from: Number(r.pack_high_from ?? 1000),
  pack_fee_low: Number(r.pack_fee_low ?? 0), pack_fee_mid: Number(r.pack_fee_mid ?? 0), pack_fee_high: Number(r.pack_fee_high ?? 0),
  location: { lat: r.lat, lng: r.lng },
})

// Many parts of a page ask for the same data at once (logo, header, page): they share one request.
const inFlight = new Map()
function shared(key, load) {
  if (!inFlight.has(key)) inFlight.set(key, load().finally(() => setTimeout(() => inFlight.delete(key), 0)))
  return inFlight.get(key)
}

export function getStore() {
  return shared('store', async () => toStore(check(await sb.from('store_settings').select('*').eq('id', 1).single())))
}

// "name@bank" style UPI ID, or '' to switch "Pay now" off.
function upiId(v) {
  const id = String(v ?? '').trim()
  if (id && !/^[\w.-]{2,}@[a-zA-Z][\w.-]*$/.test(id)) fail('Enter a valid UPI ID, like yourname@okaxis.')
  return id
}

const wholeRupees = (v) => Math.max(0, Math.round(Number(v) || 0))

export async function saveStore(data) {
  if (!data.name?.trim()) fail('Enter the store name.')
  if (cleanPhone(data.phone).length !== 10) fail('Enter a valid 10-digit phone number.')
  if (cleanPhone(data.whatsapp).length !== 10) fail('Enter a valid 10-digit WhatsApp number.')
  if (!data.delivery_area?.length) fail('Choose at least one delivery area.')
  if (!validPoint(data.location)) fail('Set the store location on the map.')
  if (!(Number(data.per_km_fee) >= 0) || !(Number(data.min_delivery_fee) >= 0)) fail('Enter valid delivery charges.')
  if (!(Number(data.max_delivery_km) > 0)) fail('Enter a valid max delivery distance.')
  const row = check(await sb.from('store_settings').update({
    name: data.name.trim(), phone: cleanPhone(data.phone), whatsapp: `91${cleanPhone(data.whatsapp)}`,
    open_time: data.open_time, close_time: data.close_time, cutoff_time: data.cutoff_time,
    slot_start: data.slot_start, slot_end: data.slot_end, min_order: Number(data.min_order) || 0,
    delivery_area: data.delivery_area, paused: !!data.paused, lat: data.location.lat, lng: data.location.lng,
    per_km_fee: Number(data.per_km_fee) || 0, min_delivery_fee: Number(data.min_delivery_fee) || 0,
    max_delivery_km: Number(data.max_delivery_km),
    pack_fee_low: Number(data.pack_fee_low) || 0, pack_fee_mid: Number(data.pack_fee_mid) || 0, pack_fee_high: Number(data.pack_fee_high) || 0,
    pack_mid_from: Number(data.pack_mid_from) || 0, pack_high_from: Number(data.pack_high_from) || 0,
    // Only after update 003 (supabase/migrations/003_partners.sql) has added the column.
    ...(data.whatsapp_auto === undefined ? {} : { whatsapp_auto: !!data.whatsapp_auto }),
    ...(data.free_delivery === undefined ? {} : { free_delivery: !!data.free_delivery }), // after update 005
    ...(data.show_powered_by === undefined ? {} : { show_powered_by: !!data.show_powered_by }), // after 010
    ...(data.otp_required === undefined ? {} : { otp_required: !!data.otp_required }), // after 016
    ...(data.otp_credits_left === undefined ? {} : {
      otp_credits_left: data.otp_credits_left === '' || data.otp_credits_left == null ? null : Math.max(0, wholeRupees(data.otp_credits_left)),
      otp_alert_at: Math.max(1, wholeRupees(data.otp_alert_at) || 50),
      ...(data.otp_required ? { otp_auto_off: false, otp_failures: 0 } : {}),
    }), // after 024
    ...(data.referral_on === undefined ? {} : {
      referral_on: !!data.referral_on, referrer_reward: wholeRupees(data.referrer_reward), friend_reward: wholeRupees(data.friend_reward),
      referral_min_order: wholeRupees(data.referral_min_order), wallet_max_per_order: wholeRupees(data.wallet_max_per_order),
    }), // after 017
    ...(data.mid_order_fee === undefined ? {} : {
      mid_order_fee: wholeRupees(data.mid_order_fee), free_delivery_above: wholeRupees(data.free_delivery_above),
      express_on: !!data.express_on, express_fee: wholeRupees(data.express_fee),
      express_minutes: Math.min(240, Math.max(15, wholeRupees(data.express_minutes) || 60)),
    }), // after 018
    ...(data.upi_id === undefined ? {} : { upi_id: upiId(data.upi_id), upi_name: (data.upi_name ?? '').trim(), cod_limit: Math.max(0, Number(data.cod_limit) || 0) }), // after 015
    ...(data.express_from === undefined ? {} : { express_from: data.express_from || '10:00', express_until: data.express_until || '16:00' }), // after 027
    ...(data.upi_pay_minutes === undefined ? {} : { upi_pay_minutes: Math.min(120, Math.max(5, wholeRupees(data.upi_pay_minutes) || 15)) }), // after 023
    ...(data.small_order_below === undefined ? {} : { small_order_below: Number(data.small_order_below) || 0, small_order_fee: Number(data.small_order_fee) || 0 }), // after 007
    ...(data.riders_confirm === undefined ? {} : { riders_confirm: !!data.riders_confirm }), // after 032
    ...(data.upi_on === undefined ? {} : { upi_on: !!data.upi_on }), // after 035
    ...(data.far_fee === undefined ? {} : { far_from_km: Math.max(0, Number(data.far_from_km) || 0), far_fee: wholeRupees(data.far_fee) }), // after 082
    ...(data.riders_buy === undefined ? {} : { riders_buy: !!data.riders_buy }), // after 048
    ...(data.app_orders_live === undefined ? {} : { app_orders_live: !!data.app_orders_live }), // after 050
    updated_at: now(),
  }).eq('id', 1).select().single())
  notify()
  return toStore(row)
}

/** Only these settings, nothing else of the row (the phone panel, update 149). */
export async function saveStorePart(patch) {
  check(await sb.from('store_settings').update({ ...patch, updated_at: now() }).eq('id', 1))
  notify()
}

export async function setPaused(paused) {
  check(await sb.from('store_settings').update({ paused: !!paused, updated_at: now() }).eq('id', 1))
  notify()
}

// A photo from PhotoPicker (a data: URL) as a file to upload. Decoded here rather than with fetch(),
// which the site's Content-Security-Policy (public/_headers) blocks for data: URLs.
function dataUrlToBlob(dataUrl) {
  const [head, body] = String(dataUrl).split(',')
  const type = head.match(/^data:([^;]+)/)?.[1] ?? 'image/jpeg'
  const bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0))
  return new Blob([bytes], { type })
}

/* ---------- products ---------- */

export function listCategories() {
  return shared('categories', async () => check(await sb.from('categories').select('*').order('sort')))
}

// Customers see active products (row-level security); admin passes includeHidden to see all.
export function listProducts(opts = {}) {
  return shared(`products:${JSON.stringify(opts)}`, () => loadProducts(opts))
}

async function loadProducts({ q = '', categoryId = '', includeHidden = false } = {}) {
  let query = sb.from('products').select('*')
  if (!includeHidden) query = query.eq('status', 'active')
  if (categoryId) query = query.eq('category_id', categoryId)
  const rows = check(await query)
  return rows.filter((p) => !q.trim() || matches(`${p.name} ${p.size} ${p.keywords}`, q)).sort(byName)
}

export async function addProduct({ name, size, category_id, keywords, price }) {
  if (!name?.trim()) fail('Enter the product name.')
  if (!category_id) fail('Choose a category.')
  if (!(Number(price) > 0)) fail('Enter a valid price.')
  const row = check(await sb.from('products').insert({
    name: name.trim(), size: size?.trim() ?? '', category_id, keywords: keywords?.trim() ?? '', price: Number(price),
  }).select().single())
  notify()
  return row
}

export async function updateProduct(id, patch) {
  const change = { updated_at: now() }
  if ('name' in patch) change.name = cleanProductName(patch.name)
  if ('price' in patch) {
    if (!(Number(patch.price) > 0)) fail('Enter a valid price.')
    change.price = Number(patch.price)
  }
  // Discount: compare_price is the price before it (null removes the discount).
  if ('compare_price' in patch) {
    const before = patch.compare_price == null ? null : Number(patch.compare_price)
    const newPrice = Number('price' in patch ? patch.price : NaN)
    if (before != null && !(before > 0)) fail('Enter a valid price before discount.')
    if (before != null && 'price' in patch && !(newPrice < before)) fail('The discount price must be lower than the original price.')
    change.compare_price = before
  }
  if ('available' in patch) change.available = !!patch.available
  if ('featured' in patch) change.featured = !!patch.featured
  if ('status' in patch) change.status = patch.status
  if ('description' in patch) change.description = String(patch.description ?? '').trim() // update 055
  if ('food_addon' in patch) change.food_addon = !!patch.food_addon // update 071: a cold drink in every restaurant's menu
  check(await sb.from('products').update(change).eq('id', id))
  notify()
}

// Removes the product for good. Old orders keep the item name and price (order_items.product_id becomes null).
export async function deleteProduct(id) {
  check(await sb.from('products').delete().eq('id', id))
  notify()
}

// photoUrl is the shrunk photo as a data URL (from PhotoPicker), or '' to remove the photo.
export async function setProductPhoto(id, photoUrl) {
  let url = ''
  if (photoUrl) {
    const blob = dataUrlToBlob(photoUrl)
    const path = `products/${id}-${Date.now()}.jpg`
    check(await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg', upsert: true }))
    url = sb.storage.from('photos').getPublicUrl(path).data.publicUrl
  }
  check(await sb.from('products').update({ photo_url: url, updated_at: now() }).eq('id', id))
  notify()
}

// CSV columns: name,size,category,keywords,price (category can be its id or its name).
export async function importProductsCSV(text) {
  const rows = parseCSV(text)
  if (rows.length && rows[0][0].trim().toLowerCase() === 'name') rows.shift()
  const categories = await listCategories()
  const existing = await listProducts({ includeHidden: true })
  const seen = new Set(existing.map((p) => `${p.name.toLowerCase()}|${p.size}`))
  const add = []
  const skipped = []
  for (const [name = '', size = '', category = '', keywords = '', price = ''] of rows) {
    const cat = categories.find((c) => c.id === category.trim() || c.name.toLowerCase() === category.trim().toLowerCase())
    const key = `${name.trim().toLowerCase()}|${size.trim()}`
    if (!name.trim() || !cat || !(Number(price) > 0)) skipped.push(name || '(empty row)')
    else if (seen.has(key)) skipped.push(`${name} (already added)`)
    else {
      seen.add(key)
      add.push({ name: name.trim(), size: size.trim(), category_id: cat.id, keywords: keywords.trim(), price: Number(price) })
    }
  }
  if (add.length) check(await sb.from('products').insert(add))
  notify()
  return { added: add.length, skipped }
}

/* ---------- customer profile (kept on this phone) ---------- */

export function currentCustomer() {
  try {
    return JSON.parse(localStorage.getItem(CUSTOMER_KEY))
  } catch {
    return null
  }
}

function saveProfile(session) {
  try {
    localStorage.setItem(CUSTOMER_KEY, JSON.stringify(session))
  } catch {
    fail('Could not save your login in this browser.')
  }
  notify()
  return session
}

// verified: the number passed the OTP on this phone (kept while the same number stays logged in).
export async function customerSignIn(phone, name = '', verified = false) {
  const ph = cleanPhone(phone)
  if (ph.length !== 10) fail('Enter a valid 10-digit phone number.')
  await session()
  const me = currentCustomer()
  const profile = saveProfile({ phone: ph, name: name.trim() || me?.name || '', verified: verified || (me?.phone === ph && !!me?.verified) })
  await recordLogin(profile)
  return profile
}

// Admin → Logins (update 025): each number once. Never blocks the login; before 025 it does nothing.
async function recordLogin(profile) {
  const { error } = await sb.rpc('record_login', { p_phone: profile.phone, p_name: profile.name })
  if (error) return
  try {
    localStorage.setItem(CUSTOMER_KEY, JSON.stringify({ ...profile, recorded: true }))
  } catch {
    // saved again on the next visit
  }
}

// Customers who logged in before update 025 (or whose save failed) are saved on their next visit.
export async function recordVisit() {
  const me = currentCustomer()
  if (!me?.phone || me.recorded) return
  await session()
  await recordLogin(me)
}

// Everyone who logged in, newest first, with how many orders (not cancelled) each number has placed.
export async function adminSignups() {
  const [rows, orders, apps] = await Promise.all([
    sb.from('signups').select('*').order('first_at', { ascending: false }).then(check),
    sb.from('orders').select('customer_phone, ordered_by_phone').neq('status', 'cancelled').then(check),
    // Logins in the Android and iPhone apps (update 069; test phones and Xcode / Android Studio builds left out).
    sb.from('app_installs').select('phone, name, platform, first_login_at, last_login_at, logins')
      .neq('phone', '').eq('env', 'prod').eq('is_test', false).then((r) => r.data ?? [], () => []),
  ])
  const count = {}
  for (const o of orders) for (const ph of new Set([o.customer_phone, o.ordered_by_phone].filter(Boolean))) count[ph] = (count[ph] ?? 0) + 1
  // One row per number: where they logged in (website and / or the apps), the first and the last login of all.
  const byPhone = new Map(rows.map((r) => [r.phone, { ...r, sources: ['web'] }]))
  for (const a of apps) {
    if (!/^[0-9]{10}$/.test(a.phone ?? '')) continue
    const first = a.first_login_at ?? a.last_login_at
    const last = a.last_login_at ?? first
    const r = byPhone.get(a.phone)
    if (r) {
      if (!r.sources.includes(a.platform)) r.sources.push(a.platform)
      if (first && first < r.first_at) r.first_at = first
      if (last && last > r.last_at) r.last_at = last
      r.logins += a.logins ?? 0
      r.verified = true
      if (!r.name && a.name) r.name = a.name
    } else if (first) {
      byPhone.set(a.phone, { phone: a.phone, name: a.name ?? '', verified: true, first_at: first, last_at: last, logins: a.logins ?? 1, sources: [a.platform] })
    }
  }
  return [...byPhone.values()]
    .map((r) => ({ ...r, orders: count[r.phone] ?? 0 }))
    .sort((a, b) => (a.first_at < b.first_at ? 1 : -1))
}

export async function updateMyName(name) {
  const me = currentCustomer() ?? fail('Please log in first.')
  if (!name.trim()) fail('Enter your name.')
  return saveProfile({ ...me, name: name.trim() })
}

export async function customerSignOut() {
  try {
    localStorage.removeItem(CUSTOMER_KEY)
  } catch {
    // nothing to clear
  }
  notify()
}

/* ---------- orders (customer) ---------- */

const toOrder = (o) => ({
  ...o,
  location: o.lat != null && o.lng != null ? { lat: o.lat, lng: o.lng } : null,
  distance_km: o.distance_km == null ? null : Number(o.distance_km),
  // Amounts with paise come from the database as numbers or strings.
  total: Number(o.total ?? 0), packaging_fee: Number(o.packaging_fee ?? 0), cash_collected: Number(o.cash_collected ?? 0),
  wallet_used: Number(o.wallet_used ?? 0), express_fee: Number(o.express_fee ?? 0), delivery_type: o.delivery_type ?? 'evening',
  invite_discount: Number(o.invite_discount ?? 0),
})

// Price, fee, limits and delivery day are all decided by place_order() in the database.
// orderer: { name, phone } when ordering for someone else (name/phone/address are then the receiver's).
// use_wallet: pay part with Jholzo Money; ref_code: an invite code on the first order (update 017).
// express: delivered within the hour for the Express charge (update 018).
export async function placeOrder({ lines, name, phone, address, area, location, note, payment_method, allow_substitute, orderer, use_wallet, ref_code, express }) {
  await session()
  const orderNumber = check(await sb.rpc('place_order', {
    p_lines: lines.map((l) => ({ product_id: l.productId, qty: l.qty, note: l.note || '' })),
    p_name: name, p_phone: cleanPhone(phone), p_address: address, p_area: area,
    p_lat: location?.lat ?? null, p_lng: location?.lng ?? null,
    p_note: note ?? '', p_payment: payment_method, p_allow_substitute: !!allow_substitute,
    // Only sent when used, so ordering for yourself works even before update 004 is run.
    ...(orderer ? { p_orderer_name: orderer.name.trim(), p_orderer_phone: cleanPhone(orderer.phone) } : {}),
    ...(use_wallet ? { p_use_wallet: true } : {}),
    ...(ref_code?.trim() ? { p_ref_code: ref_code.trim() } : {}),
    ...(express ? { p_express: true } : {}),
  }))
  notify()
  return { order_number: orderNumber, customer_phone: cleanPhone(phone), customer_name: name.trim() }
}

// UPI orders not paid within upi_pay_minutes become "Not paid in time" (update 023; before it this does nothing).
export async function expireUnpaid() {
  await session()
  await sb.rpc('expire_unpaid_orders')
  notify()
}

export async function getOrder(orderNumber) {
  await session()
  await sb.rpc('expire_unpaid_orders') // an error before update 023 is ignored
  const res = check(await sb.rpc('get_order', { p_order_number: String(orderNumber) }))
  if (!res) return null
  // removed: items not found at the shop (update 053; missing before it).
  return { order: toOrder(res.order), items: res.items, removed: res.removed ?? [], complaints: res.complaints, mine: res.mine, store: await getStore() }
}

// Orders placed from this phone (row-level security only returns those), for this number
// or ordered by this number for someone else.
export async function ordersByPhone(phone) {
  await session()
  const ph = cleanPhone(phone)
  const query = (cols, filter) => filter(sb.from('orders').select(cols).order('created_at', { ascending: false }))
  const byNumber = (q) => q.or(`customer_phone.eq.${ph},ordered_by_phone.eq.${ph}`)
  // Items not found at the shop come from update 053; before it the list loads without them.
  let res = await query('*, order_items(*), order_removed_items(id, name_snapshot, quantity, line_total)', byNumber)
  if (res.error) res = await query('*, order_items(*)', byNumber)
  if (res.error) res = await query('*, order_items(*)', (q) => q.eq('customer_phone', ph)) // before update 004 there is no ordered_by_phone
  const rows = check(res)
  const live = rows.map(({ order_items, order_removed_items, ...o }) => ({
    ...toOrder(o), items: order_items, removed: order_removed_items ?? [], item_count: sum(order_items, (i) => i.quantity),
  }))
  // Orders the owner deleted (update 060) stay in the list as "Deleted by Jholzo". Before 060 there are none.
  const { data: gone } = await byNumber(sb.from('deleted_orders').select('*'))
  const deleted = (gone ?? []).map((d) => ({
    id: d.id, order_number: d.order_number, status: 'deleted', created_at: d.placed_at ?? d.deleted_at, deleted_at: d.deleted_at,
    total: Number(d.total ?? 0), item_count: d.item_count ?? 0, removed: [],
    items: (d.items ?? []).map((i, k) => ({ id: `${d.id}-${k}`, name_snapshot: i.name, quantity: i.quantity })),
  }))
  return [...live, ...deleted].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
}

/* ---------- waitlist ---------- */

export async function joinWaitlist({ phone, name, location, label, km }) {
  const ph = cleanPhone(phone)
  if (ph.length !== 10) fail('Enter a valid 10-digit phone number.')
  check(await sb.from('waitlist').insert({ phone: ph, name: name?.trim() ?? '', lat: location?.lat, lng: location?.lng, label: label ?? '', km }))
  notify()
}

export async function adminListWaitlist() {
  const rows = check(await sb.from('waitlist').select('*').order('notified').order('km'))
  return rows.map((w) => ({ ...w, km: Number(w.km), location: w.lat != null ? { lat: w.lat, lng: w.lng } : null }))
}

export async function setWaitlistNotified(id, notified) {
  check(await sb.from('waitlist').update({ notified }).eq('id', id))
  notify()
}

/* ---------- complaints ---------- */

export async function submitComplaint({ orderNumber, type, message }) {
  if (!type) fail('Choose the type of problem.')
  const found = await getOrder(orderNumber)
  if (!found) fail('Order not found.')
  if (!found.mine) fail('This order was not placed from this phone.')
  check(await sb.from('complaints').insert({
    order_id: found.order.id, order_number: found.order.order_number,
    customer_name: found.order.customer_name, customer_phone: found.order.customer_phone,
    type, message: message?.trim() ?? '',
  }))
  notify()
}

export async function myComplaints() {
  if (!currentCustomer()) return []
  await session()
  return check(await sb.from('complaints').select('*').order('created_at', { ascending: false }))
}

export async function adminListComplaints({ status = '' } = {}) {
  let query = sb.from('complaints').select('*').order('created_at', { ascending: false })
  if (status) query = query.eq('status', status)
  const rows = check(await query)
  return rows.sort((a, b) => (a.status === b.status ? 0 : a.status === 'open' ? -1 : 1))
}

export async function resolveComplaint(id, note) {
  check(await sb.from('complaints').update({ status: 'resolved', admin_note: note?.trim() ?? '', resolved_at: now() }).eq('id', id))
  notify()
}

export async function reopenComplaint(id) {
  check(await sb.from('complaints').update({ status: 'open', resolved_at: null }).eq('id', id))
  notify()
}

/* ---------- admin: orders ---------- */

// "This number has 1 earlier no-show" hints for a list of orders.
async function hintsFor(orders) {
  const phones = [...new Set(orders.map((o) => o.customer_phone))]
  if (!phones.length) return () => ({ completed: 0, no_show_count: 0, blocked: false })
  const customers = check(await sb.from('customers').select('id, phone, no_show_count, blocked').in('phone', phones))
  const done = check(await sb.from('orders').select('customer_id').eq('status', 'completed').in('customer_id', customers.map((c) => c.id)))
  return (phone) => {
    const c = customers.find((x) => x.phone === phone)
    if (!c) return { completed: 0, no_show_count: 0, blocked: false }
    return { completed: done.filter((d) => d.customer_id === c.id).length, no_show_count: c.no_show_count, blocked: c.blocked }
  }
}

const expireOld = async () => check(await sb.rpc('expire_old_orders'))

// since: only orders placed on or after this day (YYYY-MM-DD), so the Orders page does not download every
// order ever placed each time it reloads.
export async function adminListOrders({ status = '', date = '', since = '' } = {}) {
  await expireOld()
  let query = sb.from('orders').select('*, order_items(quantity)').order('created_at', { ascending: false })
  if (status) query = query.eq('status', status)
  if (date) query = query.eq('delivery_date', date)
  if (since) query = query.gte('created_at', since)
  const rows = check(await query)
  const hint = await hintsFor(rows)
  return rows.map(({ order_items, ...o }) => ({ ...toOrder(o), item_count: sum(order_items, (i) => i.quantity), hint: hint(o.customer_phone) }))
}

// Fingerprints for useLiveCheck: a few small fields, checked every few seconds instead of downloading the page.
// The newest orders, for the Orders page (a new order, or one confirmed, sent out, paid or delivered elsewhere).
export async function ordersCheck() {
  const rows = check(await sb.from('orders').select('id, status, dispatch, payment_status, rider_id, total').order('created_at', { ascending: false }).limit(40))
  return JSON.stringify(rows)
}
// One order, for its page: also the rider's WhatsApp messages and shop bill.
export async function orderCheck(id) {
  const cols = 'status, dispatch, payment_status, rider_id, total, cash_collected, delivery_photo'
  const res = await sb.from('orders').select(`${cols}, order_messages(count), order_shop_bills(paid)`).eq('id', id).maybeSingle()
  if (!res.error) return JSON.stringify(res.data)
  return JSON.stringify(check(await sb.from('orders').select(cols).eq('id', id).maybeSingle()))
}

// Product photo (and category, for the icon when there is none) of each order item: an item keeps only
// product_id. The admin and riders see what to pick. Not required: if it can't be read, items show without it.
async function withPhotos(items) {
  const ids = [...new Set(items.map((i) => i.product_id).filter(Boolean))]
  if (!ids.length) return items
  const { data } = await sb.from('products').select('id, photo_url, category_id').in('id', ids)
  const byId = new Map((data ?? []).map((p) => [p.id, p]))
  return items.map((i) => ({ ...i, product: byId.get(i.product_id) ?? null }))
}

export async function getOrderById(orderId) {
  await expireOld()
  const o = check(await sb.from('orders').select('*').eq('id', orderId).maybeSingle())
  if (!o) return null
  const [items, complaints, store, hint, costs, rules, shopBill, messages, removed] = await Promise.all([
    sb.from('order_items').select('*').eq('order_id', orderId).then(check).then(withPhotos),
    sb.from('complaints').select('*').eq('order_id', orderId).then(check),
    getStore(),
    hintsFor([o]),
    listProductCosts(),
    getCostRules(),
    // The rider's shop bill (update 043, the owner only); nothing before that update.
    sb.from('order_shop_bills').select('*').eq('order_id', orderId).maybeSingle().then((r) => (r.error ? null : r.data)),
    // Messages that went to the customer (automatic and by hand), so nobody sends one twice.
    sb.from('order_messages').select('kind, channel, ok, error, created_at').eq('order_id', orderId).order('created_at')
      .then((r) => (r.error ? [] : r.data.map((m) => ({ ...m, at: m.created_at })))),
    // Items taken off the order (not at the shop, update 053); none before that update.
    sb.from('order_removed_items').select('*').eq('order_id', orderId).order('removed_at').then((r) => (r.error ? [] : r.data)),
  ])
  const itemCosts = await orderItemCosts(items.map((i) => i.id))
  return { order: toOrder(o), items: items.map((i) => ({ ...i, cost: itemCosts[i.id] ?? null })), store, complaints, hint: hint(o.customer_phone), costs, rules, shopBill, messages, removed }
}

async function updateOrder(id, change, onlyFrom, message) {
  let query = sb.from('orders').update(change).eq('id', id)
  if (onlyFrom) query = query.in('status', onlyFrom)
  const rows = check(await query.select('id'))
  if (!rows.length) fail(message)
  notify()
}

// Order desk actions (update 032), for the owner and the executive. Before 032 the function is missing;
// the owner's change then goes in directly, as it did before.
const missingFunction = (error) => error?.code === 'PGRST202'

async function deskCall(fn, args, before032) {
  const res = await sb.rpc(fn, args)
  if (before032 && missingFunction(res.error)) return before032()
  check(res)
  notify()
}

export const confirmOrder = (id) =>
  deskCall('desk_confirm_order', { p_order_id: id }, () =>
    updateOrder(id, { status: 'confirmed', confirmed_at: now() }, ['placed'], 'Only new orders can be confirmed.'))

// Give an open order to a rider, or take it back (riderId null).
export const assignRider = (orderId, riderId) => deskCall('desk_assign_rider', { p_order_id: orderId, p_rider: riderId || null })

// Delivered and paid.
export async function completeOrder(id, cashCollected) {
  const o = check(await sb.from('orders').select('payment_method, total').eq('id', id).single())
  const cash = o.payment_method === 'cash' ? Number(cashCollected ?? o.total) || 0 : 0
  await updateOrder(id, { status: 'completed', completed_at: now(), cash_collected: cash }, ['placed', 'confirmed'], 'A cancelled order cannot be delivered.')
}

export const reopenOrder = (id) =>
  updateOrder(id, { status: 'confirmed', completed_at: null, cash_collected: 0 }, ['completed'], 'Only delivered orders can be undone.')

export async function cancelOrder(id, reason) {
  if (!reason) fail('Choose a reason for cancelling.')
  check(await sb.rpc('cancel_order', { p_order_id: id, p_reason: reason }))
  notify()
}

// Admin → Delete orders (update 029): test / demo orders out of the database for good, so they count
// nowhere. Items, complaints, messages, Jholzo Money entries and customers with no other orders go too.
// The rider's delivery photos are removed afterwards (an order is deleted even if a photo can't be).
export async function adminDeleteOrders(ids, code) {
  if (!ids?.length) fail('Choose at least one order.')
  const rows = check(await sb.from('orders').select('delivery_photo').in('id', ids))
  const photos = rows.map((r) => r.delivery_photo).filter(Boolean)
  const res = check(await sb.rpc('admin_delete_orders', { p_ids: ids, p_code: String(code ?? '') }))
  if (photos.length) await sb.storage.from('deliveries').remove(photos).catch(() => {})
  notify()
  return { orders: res?.orders ?? 0, customers: res?.customers ?? 0 }
}

// The secret code that opens Admin → Delete orders, checked by the database (update 030).
export async function adminCheckDeleteCode(code) {
  return check(await sb.rpc('admin_check_delete_code', { p_code: String(code ?? '') })) === true
}

// Every row of a select, 1000 at a time (Supabase sends at most 1000 per request). optional: a missing table
// (an update not run yet) gives no rows instead of an error.
async function allRows(build, optional = false) {
  const out = []
  for (let from = 0; ; from += 1000) {
    const res = await build().range(from, from + 999)
    if (res.error && optional) return out
    const rows = check(res)
    out.push(...rows)
    if (rows.length < 1000) return out
  }
}

const WALLET_ORDER_COLS = 'id, order_number, created_at, completed_at, status, cancel_reason, subtotal, total, wallet_used, payment_method, customer_id, orderer_id, customer_name, order_items(name_snapshot, quantity, line_total)'

// Admin → Jholzo Money: every customer with a delivered order or any Jholzo Money: balance, history, gifts
// (update 051) and what they bought.
export async function adminWallets() {
  const [customers, entries, orders, gifts, moves, food] = await Promise.all([
    allRows(() => sb.from('customers').select('id, name, phone, referral_code, referred_by, created_at').order('id')),
    // Before update 017 there is no wallet, before 051 no gifts: nothing to show for those.
    allRows(() => sb.from('wallet_entries').select('*').order('id'), true),
    allRows(() => sb.from('orders').select(WALLET_ORDER_COLS).order('id')),
    allRows(() => sb.from('wallet_gifts').select('*').order('id'), true),
    allRows(() => sb.from('wallet_gift_moves').select('*').order('id'), true),
    import('./foodAdmin.js').then((m) => m.foodPeople()), // loaded only here: shop pages don't need the admin's food code
  ])
  return walletReport(customers, entries, orders, gifts, moves, food)
}

// Owner: give gift money (update 051). minOrder: items total needed to use it (0 = any order).
export async function adminGiftAdd(customerId, { amount, minOrder, expiresAt, note }) {
  const res = await sb.rpc('admin_gift_add', {
    p_customer_id: customerId, p_amount: Number(amount), p_min_order: Math.max(0, Math.round(Number(minOrder) || 0)),
    p_expires_at: new Date(expiresAt).toISOString(), p_note: note ?? '',
  })
  if (missingFunction(res.error)) fail('Run database update 051 first (Supabase → SQL Editor).')
  const id = check(res)
  notify()
  return id
}

// Owner: the same gift to every customer (update 077). Returns { customers, total }.
export async function adminGiftAddAll({ amount, minOrder, expiresAt, note }) {
  const res = await sb.rpc('admin_gift_add_all', {
    p_amount: Number(amount), p_min_order: Math.max(0, Math.round(Number(minOrder) || 0)),
    p_expires_at: new Date(expiresAt).toISOString(), p_note: note ?? '',
  })
  if (missingFunction(res.error)) fail('Run database update 077 first (Supabase → SQL Editor).')
  const out = check(res)
  notify()
  return { customers: Number(out?.customers ?? 0), total: Number(out?.total ?? 0) }
}

// Owner: how many customers "Give to all customers" reaches (not blocked). Null before update 077.
export async function adminCustomerCount() {
  const res = await sb.rpc('admin_customer_count')
  if (missingFunction(res.error)) return null
  return Number(check(res) ?? 0)
}

// Owner: take a gift back; what is left of it disappears.
export async function adminGiftCancel(giftId) {
  check(await sb.rpc('admin_gift_cancel', { p_gift_id: giftId }))
  notify()
}

// An item was not found at the shop: remove it and recalculate the total (in the database after 032). From update
// 053 the rider can do it on their own order too, and the removed item is kept so the customer sees it.
export const removeOrderItem = (orderId, itemId) =>
  deskCall('desk_remove_item', { p_order_id: orderId, p_item_id: itemId }, () => removeOrderItemDirect(orderId, itemId))

async function removeOrderItemDirect(orderId, itemId) {
  const o = check(await sb.from('orders').select('*').eq('id', orderId).single())
  if (o.status !== 'placed' && o.status !== 'confirmed') fail('This order can no longer be changed.')
  const items = check(await sb.from('order_items').select('id, line_total').eq('order_id', orderId))
  const remaining = items.filter((i) => i.id !== itemId)
  if (!remaining.length) fail('You cannot remove the last item. Cancel the order instead.')
  check(await sb.from('order_items').delete().eq('id', itemId))
  const subtotal = sum(remaining, (i) => i.line_total)
  // Packaging follows the new items total; the delivery charge stays as quoted to the customer.
  const packaging = packagingFee(await getStore(), subtotal)
  // Jholzo Money used on the order stays used, and so does an invite code's discount (update 058).
  const total = Math.max(0, subtotal + o.delivery_fee + Number(o.express_fee ?? 0) + packaging + Number(o.gift_wrap_fee ?? 0)
    - Number(o.invite_discount ?? 0) - Number(o.wallet_used ?? 0))
  check(await sb.from('orders').update({ subtotal, packaging_fee: packaging, total }).eq('id', orderId))
  notify()
}

/* ---------- admin: day tools ---------- */

const count = async (query) => {
  const { count: n, error } = await query
  if (error) throw new Error(error.message)
  return n ?? 0
}

export async function adminStats() {
  await expireOld()
  const today = dateStr()
  const [newOrders, todays, openComplaints, outOfStock, waitlist, store] = await Promise.all([
    count(sb.from('orders').select('id', { count: 'exact', head: true }).in('status', ['placed', 'confirmed']).eq('dispatch', '')),
    sb.from('orders').select('total').eq('delivery_date', today).neq('status', 'cancelled').then(check),
    count(sb.from('complaints').select('id', { count: 'exact', head: true }).eq('status', 'open')),
    count(sb.from('products').select('id', { count: 'exact', head: true }).eq('status', 'active').eq('available', false)),
    count(sb.from('waitlist').select('id', { count: 'exact', head: true }).eq('notified', false)),
    getStore(),
  ])
  return {
    newOrders, todayOrders: todays.length, todayValue: sum(todays, (o) => o.total), openComplaints, outOfStock, waitlist, paused: store.paused,
    otpOff: !!store.otp_auto_off && !store.otp_required, otpLeft: store.otp_credits_left, otpAlertAt: store.otp_alert_at ?? 50, // after 024
  }
}

// The evening run: orders for one day grouped by area, plus one shopping list for the trip.
export async function deliverySheet(date) {
  await expireOld()
  const rows = check(await sb.from('orders').select('*, order_items(*)').eq('delivery_date', date).neq('status', 'cancelled').order('created_at'))
  const orders = rows.map(({ order_items, ...o }) => ({ ...toOrder(o), items: order_items }))
  const shopping = {}
  for (const o of orders.filter((x) => x.status === 'confirmed')) {
    for (const i of o.items) {
      shopping[i.name_snapshot] ??= { name: i.name_snapshot, quantity: 0, cost: 0 }
      shopping[i.name_snapshot].quantity += i.quantity
      shopping[i.name_snapshot].cost += i.line_total
    }
  }
  const areas = [...new Set(orders.map((o) => o.area))].sort()
  return {
    count: orders.length,
    cap: (await getPrivateSettings()).daily_order_cap,
    groups: areas.map((area) => ({ area, orders: orders.filter((o) => o.area === area) })),
    shopping: Object.values(shopping).sort((a, b) => a.name.localeCompare(b.name)),
  }
}

// Money for one day: what customers paid, what was spent at the shops, what is left.
export async function dailySummary(date) {
  const [day, expense, team] = await Promise.all([
    sb.from('orders').select('*').eq('delivery_date', date).then(check),
    sb.from('daily_expenses').select('*').eq('date', date).maybeSingle().then(check),
    listTeam(),
  ])
  const done = day.filter((o) => o.status === 'completed')
  const cash = sum(done.filter((o) => o.payment_method === 'cash'), (o) => o.cash_collected)
  const upi = sum(done.filter((o) => o.payment_method !== 'cash'), (o) => Number(o.total))
  const spent = expense?.amount ?? 0
  return {
    orders: day.length, delivered: done.length,
    cancelled: day.filter((o) => o.status === 'cancelled').length,
    noShows: day.filter((o) => o.cancel_reason === 'No-show').length,
    value: sum(done, (o) => o.total), cash, upi, collected: cash + upi,
    fees: sum(done, (o) => o.delivery_fee), packaging: sum(done, (o) => o.packaging_fee ?? 0), spent, spentNote: expense?.note ?? '', profit: cash + upi - spent,
    byRider: cashByRider(done, team),
    // Riders' money only while they buy at the shop (Settings, update 048; before it the column is missing = on).
    riderMoney: (await getStore()).riders_buy === false ? null : await riderDayMoney(date).catch(() => null),
    returns: await listRiderReturns(date),
    byCost: await profitOf(done.map(toOrder)),
  }
}

// The day's profit from buy prices (update 034). Only the owner can read buy prices; others get no costs.
async function profitOf(orders) {
  if (!orders.length) return dayProfit([], [], {}, COST_DEFAULTS)
  const [items, costs, rules] = await Promise.all([
    sb.from('order_items').select('id, order_id, product_id, name_snapshot, quantity, line_total').in('order_id', orders.map((o) => o.id)).then(check),
    listProductCosts(),
    getCostRules(),
  ])
  const itemCosts = await orderItemCosts(items.map((i) => i.id))
  return dayProfit(orders, items.map((i) => ({ ...i, cost: itemCosts[i.id] ?? null })), costs, rules)
}

// Evening cash handover: what each rider (or the owner) delivered and how much cash they hold.
function cashByRider(done, team) {
  const rows = {}
  for (const o of done) {
    const who = o.delivered_by ?? ''
    rows[who] ??= { name: team.find((t) => t.user_id === who)?.name || 'Owner', delivered: 0, cash: 0 }
    rows[who].delivered += 1
    if (o.payment_method === 'cash') rows[who].cash += Number(o.cash_collected) || 0
  }
  return Object.values(rows).sort((a, b) => b.cash - a.cash)
}

// Every order (with its items) and shop spend for delivery days from..to, for the sales report and sheet.
export async function salesReport(from, to) {
  await expireOld()
  const [rows, expenses] = await Promise.all([
    sb.from('orders').select('*, order_items(*)').gte('delivery_date', from).lte('delivery_date', to).order('created_at').then(check),
    sb.from('daily_expenses').select('*').gte('date', from).lte('date', to).then(check),
  ])
  return { orders: rows.map(({ order_items, ...o }) => ({ ...toOrder(o), items: order_items })), expenses }
}

// Sales for a date range: delivered orders by delivery day, one database call for a day or since launch
// (update 042). Before 042 the totals are worked out here from the orders.
export async function adminSales(from, to) {
  const res = await sb.rpc('admin_sales', { p_from: from, p_to: to })
  if (missingFunction(res.error)) {
    const r = await salesReport(from, to)
    return salesTotals(r.orders, r.expenses)
  }
  const s = check(res)
  const n = (v) => Number(v) || 0
  return {
    orders: s.orders,
    delivered: s.delivered,
    cancelled: s.cancelled,
    pending: s.pending,
    sales: n(s.sales),
    cash: n(s.cash),
    upi: n(s.upi),
    deliveryFees: n(s.delivery_fees),
    packaging: n(s.packaging),
    walletUsed: n(s.wallet_used),
    customers: s.customers,
    itemsSold: n(s.items_sold),
    avgOrder: s.delivered ? Math.round(n(s.sales) / s.delivered) : 0,
    spent: n(s.spent),
    byDay: s.by_day.map((d) => ({ date: d.date, delivered: d.delivered, sales: n(d.sales) })),
    topItems: s.top_items.map((i) => ({ name: i.name, quantity: n(i.quantity), amount: n(i.amount) })),
  }
}

export async function setDailyExpense(date, amount, note = '') {
  const value = Number(amount)
  if (!(value >= 0)) fail('Enter a valid amount.')
  check(await sb.from('daily_expenses').upsert({ date, amount: value, note: note.trim() }))
  notify()
}

/* ---------- admin: customers ---------- */

export async function adminListCustomers() {
  const [customers, orders, money, gifts, moves] = await Promise.all([
    sb.from('customers').select('*').then(check),
    sb.from('orders').select('customer_id, status').then(check),
    // Before update 017 there is no wallet (everyone shows ₹0), before 051 no gifts.
    sb.from('wallet_entries').select('customer_id, amount').then((res) => res.data ?? []),
    sb.from('wallet_gifts').select('id, customer_id, amount, expires_at, cancelled_at').then((res) => res.data ?? []),
    sb.from('wallet_gift_moves').select('gift_id, amount').then((res) => res.data ?? []),
  ])
  // Gift money still usable (not expired, not taken back) counts in the balance.
  const giftLeft = (g) => Number(g.amount) + sum(moves.filter((m) => m.gift_id === g.id), (m) => Number(m.amount))
  const liveGifts = gifts.filter((g) => !g.cancelled_at && new Date(g.expires_at) > new Date())
  return customers
    .map((c) => ({
      ...c,
      orders: orders.filter((o) => o.customer_id === c.id).length,
      completed: orders.filter((o) => o.customer_id === c.id && o.status === 'completed').length,
      wallet: sum(money.filter((m) => m.customer_id === c.id), (m) => Number(m.amount))
        + sum(liveGifts.filter((g) => g.customer_id === c.id), (g) => Math.max(0, giftLeft(g))),
      referred_by_name: customers.find((x) => x.id === c.referred_by)?.name ?? '',
    }))
    .sort((a, b) => b.no_show_count - a.no_show_count || a.name.localeCompare(b.name))
}

export const setCustomerBlocked = (id, blocked) =>
  deskCall('desk_set_blocked', { p_customer_id: id, p_blocked: !!blocked }, async () => {
    check(await sb.from('customers').update({ blocked }).eq('id', id))
    notify()
  })

export async function resetNoShows(id) {
  check(await sb.from('customers').update({ no_show_count: 0 }).eq('id', id))
  notify()
}

/* ---------- customer profiles, money to give back (update 072) ---------- */

// "function not found" / "column does not exist": update 072 is not run yet.
const before072 = (e) => /does not exist|Could not find|schema cache|PGRST20[0-9]/i.test(String(e?.message ?? e))

/** Everyone with their numbers counted in the database; before update 072 the old list (added up here). */
export async function adminCustomers() {
  const { data, error } = await sb.rpc('admin_customers')
  if (error) {
    if (before072(error)) return adminListCustomers()
    throw new Error(error.message)
  }
  return data ?? []
}

/** One customer's whole picture: null before update 072, { notFound: true } for a wrong link. */
export async function adminCustomer(id) {
  const { data, error } = await sb.rpc('admin_customer', { p_id: id })
  if (error) {
    if (before072(error)) return null
    throw new Error(error.message)
  }
  return data ?? { notFound: true }
}

/** Owner: orders paid online with money still to give back, and the last refunds. Null before update 072. */
export async function adminRefunds() {
  const { data, error } = await sb.rpc('admin_refunds')
  if (error) {
    if (before072(error)) return null
    throw new Error(error.message)
  }
  return data
}

/** Owner: the money went back (upi / cash / wallet = added to the customer's Jholzo Money now). */
export async function recordRefund(orderId, how, note = '') {
  const data = check(await sb.rpc('admin_order_refund', { p_order_id: orderId, p_how: how, p_note: note }))
  notify()
  return data
}

/* ---------- order desk: stock and carts (update 032) ---------- */

// Out of stock on/off. The executive can only do this; prices and photos stay with the owner.
export const setProductAvailable = (id, available) =>
  deskCall('desk_set_available', { p_product_id: id, p_available: !!available }, () => updateProduct(id, { available: !!available }))

// Carts customers left without ordering (newest first), with today's prices.
export async function adminCarts() {
  const [carts, team] = await Promise.all([
    sb.from('carts').select('*').order('updated_at', { ascending: false }).then(check),
    listTeam(),
  ])
  const ids = [...new Set(carts.flatMap((c) => (c.items ?? []).map((i) => i.id)))]
  const products = ids.length ? check(await sb.from('products').select('id, name, size, price, photo_url, category_id').in('id', ids)) : []
  return cartRows(carts, products, team)
}

export const markReminded = (phone) => deskCall('desk_mark_reminded', { p_phone: phone })

// The logged-in customer's cart, so the order desk can send one reminder. Never throws or blocks the cart;
// before update 032 (or for a number this phone hasn't verified) nothing is saved.
export async function saveMyCart(items) {
  const me = currentCustomer()
  if (!me?.phone) return
  try {
    await session()
    await sb.rpc('save_my_cart', { p_phone: me.phone, p_name: me.name ?? '', p_items: items })
  } catch {
    // reminders only
  }
}

/* ---------- price survey at the wholesaler (update 040, jholzo.com/collect) ---------- */

// role: 'admin', 'collector' or '' (not allowed on the collect page).
export async function collectSession() {
  const { data } = await sb.auth.getSession()
  const user = data.session?.user
  if (!user) return { email: '', role: '' }
  const [isAdmin, isCollector] = await Promise.all([sb.rpc('is_admin').then(check), sb.rpc('is_collector').then((r) => r.data === true)])
  return { email: user.email, userId: user.id, role: isAdmin ? 'admin' : isCollector ? 'collector' : '' }
}

export async function collectSignIn(email, password) {
  check(await sb.auth.signInWithPassword({ email: email.trim(), password }))
  const s = await collectSession()
  if (!s.role) {
    await sb.auth.signOut()
    ready = null
    fail('This login is not a price collector.')
  }
  notify()
  return s
}

// Every item, newest first, with a short-lived link to its photo (the bucket is private).
export async function listSurvey() {
  const rows = check(await sb.from('survey_items').select('*').order('created_at', { ascending: false }))
  const paths = rows.map((r) => r.photo).filter(Boolean)
  const { data: links } = paths.length ? await sb.storage.from('survey').createSignedUrls(paths, 6 * 3600) : { data: [] }
  const url = new Map((links ?? []).map((l) => [l.path, l.signedUrl]))
  const num = (v) => (v == null ? null : Number(v))
  return rows.map((r) => ({ ...r, mrp: num(r.mrp), shop_price: num(r.shop_price), photo_url: url.get(r.photo) ?? '' }))
}

// photo: data URL from the camera (already shrunk).
export async function addSurveyItem({ shop, details, mrp, photo }) {
  const path = `items/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`
  check(await sb.storage.from('survey').upload(path, dataUrlToBlob(photo), { contentType: 'image/jpeg' }))
  const row = check(await sb.from('survey_items').insert({
    shop: shop.trim(), details: details.trim(), mrp: mrp === '' || mrp == null ? null : Number(mrp), photo: path,
  }).select().single())
  notify()
  return row
}

// patch: any of details, mrp, shop_price (null clears it), shop, done (owner only).
export async function updateSurveyItem(id, patch) {
  check(await sb.from('survey_items').update(patch).eq('id', id))
  notify()
}

export async function deleteSurveyItem(id) {
  const row = check(await sb.from('survey_items').delete().eq('id', id).select('photo').maybeSingle())
  if (row?.photo) await sb.storage.from('survey').remove([row.photo])
  notify()
}

/* ---------- sabzi supplier (update 091, jholzo.com/supplier) ---------- */

// role: 'admin', 'supplier' or '' (not allowed on the supplier page).
export async function supplierSession() {
  const { data } = await sb.auth.getSession()
  const user = data.session?.user
  if (!user) return { email: '', role: '' }
  const [isAdmin, isSupplier] = await Promise.all([sb.rpc('is_admin').then(check), sb.rpc('is_supplier').then((r) => r.data === true)])
  return { email: user.email, userId: user.id, role: isAdmin ? 'admin' : isSupplier ? 'supplier' : '' }
}

export async function supplierSignIn(email, password) {
  check(await sb.auth.signInWithPassword({ email: email.trim(), password }))
  const s = await supplierSession()
  if (!s.role) {
    await sb.auth.signOut()
    ready = null
    fail('This login is not the Jholzo supplier.')
  }
  notify()
  return s
}

const n2 = (v) => (v == null ? null : Number(v))
const supplierRow = (i) => ({
  ...i, rate: n2(i.rate),
  packs: (i.packs ?? []).map((k) => ({ ...k, qty: Number(k.qty), cost: n2(k.cost), markup: n2(k.markup), markup_used: n2(k.markup_used) })),
})

// One row per vegetable: name, photo, unit (kg / pc / pack), rate, in_stock, updated_at, packs. The owner also
// gets each pack's price, markup and rule_price.
export async function supplierItems() {
  const res = await sb.rpc('supplier_items')
  if (res.error && /supplier_items|schema cache|does not exist/i.test(res.error.message)) fail('Run update 091 in the Supabase SQL Editor first.')
  return (check(res) ?? []).map(supplierRow)
}

export async function supplierSetRate(name, rate) {
  check(await sb.rpc('supplier_set_rate', { p_name: name, p_rate: Number(rate) }))
  notify()
}

export async function supplierSetStock(name, inStock) {
  check(await sb.rpc('supplier_set_stock', { p_name: name, p_in_stock: !!inStock }))
  notify()
}

// The supplier's Shop open / closed switch (update 093). Before 093: always open, the switch hidden.
export async function supplierShopState() {
  const res = await sb.rpc('supplier_shop_state')
  if (res.error) return null
  return res.data
}

export async function supplierSetShop(open) {
  const res = await sb.rpc('supplier_set_shop', { p_open: !!open })
  if (res.error && /supplier_set_shop|schema cache|does not exist/i.test(res.error.message)) fail('Run update 093 in the Supabase SQL Editor first.')
  check(res)
  notify()
  return res.data
}

// A new item from the supplier: a card in Admin → Wholesale prices (survey_items), with their rate as the shop price.
export async function supplierAddRequest({ shop, name, size, rate, photo }) {
  let path = ''
  if (photo) {
    path = `supplier/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`
    check(await sb.storage.from('survey').upload(path, dataUrlToBlob(photo), { contentType: 'image/jpeg' }))
  }
  check(await sb.from('survey_items').insert({
    shop: shop.trim(), details: [name.trim(), size.trim()].filter(Boolean).join(' · '), photo: path,
    shop_price: rate === '' || rate == null ? null : Number(rate),
  }))
  notify()
}

// Riders: what to pay the shop for each sabzi pack today (partner page → Sabzi rates). [] before update 091.
export async function partnerSabziRates() {
  const res = await sb.rpc('partner_sabzi_rates')
  if (res.error) return []
  return (res.data ?? []).map((i) => ({ ...i, packs: (i.packs ?? []).map((k) => ({ ...k, cost: n2(k.cost) })) }))
}

// Owner: the log of rate / stock / markup changes, newest first.
export async function adminSupplierLog(limit = 150) {
  const res = await sb.from('supplier_price_log').select('*').order('at', { ascending: false }).limit(limit)
  if (res.error) return []
  return res.data.map((r) => ({ ...r, old_rate: n2(r.old_rate), new_rate: n2(r.new_rate) }))
}

export async function adminSupplierMarkup(name, markup) {
  check(await sb.rpc('admin_supplier_markup', { p_name: name, p_markup: markup === '' || markup == null ? null : Number(markup) }))
  notify()
}

export async function adminSupplierApplyRule() {
  const n = check(await sb.rpc('admin_supplier_apply_rule'))
  notify()
  return n
}

export async function adminSupplierSettings() {
  const row = check(await sb.from('private_settings').select('supplier_markup_low, supplier_markup_mid, supplier_markup_high').eq('id', 1).maybeSingle())
  return { low: Number(row?.supplier_markup_low ?? 25), mid: Number(row?.supplier_markup_mid ?? 20), high: Number(row?.supplier_markup_high ?? 12) }
}

export async function adminSaveSupplierSettings({ low, mid, high }) {
  check(await sb.from('private_settings').update({ supplier_markup_low: Number(low), supplier_markup_mid: Number(mid), supplier_markup_high: Number(high) }).eq('id', 1))
  notify()
}

// Every active product with whether the supplier handles it (to add or take items off their list).
export async function adminSupplierProducts() {
  const [ps, sp] = await Promise.all([
    sb.from('products').select('id, name, size, category_id, photo_url, status').eq('status', 'active').order('name'),
    sb.from('supplier_products').select('product_id'),
  ])
  const on = new Set((check(sp) ?? []).map((r) => r.product_id))
  return (check(ps) ?? []).map((p) => ({ ...p, managed: on.has(p.id) }))
}

export async function adminSupplierManage(productId, on) {
  if (on) check(await sb.from('supplier_products').upsert({ product_id: productId }, { onConflict: 'product_id', ignoreDuplicates: true }))
  else check(await sb.from('supplier_products').delete().eq('product_id', productId))
  notify()
}

/* ---------- delivery partner (rider) ---------- */

// role: 'admin', 'rider' or '' (not allowed on the partner page).
export async function partnerSession() {
  const { data } = await sb.auth.getSession()
  const user = data.session?.user
  if (!user) return { email: '', role: '' }
  const [isAdmin, isRider, isRest] = await Promise.all([
    sb.rpc('is_admin').then(check), sb.rpc('is_rider').then(check),
    sb.rpc('is_restaurant').then((r) => r.data === true), // update 115; false before it
  ])
  const role = isAdmin ? 'admin' : isRider ? 'rider' : isRest ? 'restaurant' : ''
  partnerAppUser(role ? user.id : '') // Jholzo Partner app: its order alerts must belong to this login
  return { email: user.email, userId: user.id, role }
}

export async function partnerSignIn(email, password) {
  check(await sb.auth.signInWithPassword({ email: email.trim(), password }))
  await linkPartnerApp(email.trim(), password) // only inside the Jholzo Partner app: its login for order alerts
  const s = await partnerSession()
  if (!s.role) {
    await sb.auth.signOut()
    partnerAppSignedOut()
    ready = null
    fail('This login is not a delivery partner.')
  }
  notify()
  return s
}

/* ---------- restaurant login by phone OTP (update 115) ---------- */

/** Sends the OTP, only to a number the owner added as a restaurant login. { sent } or { skip } (no SMS: staging). */
export async function restaurantOtpSend(phone) {
  await session()
  const ok = await sb.rpc('restaurant_phone_ok', { p_phone: cleanPhone(phone) })
  if (ok.error) fail(/restaurant_phone_ok|schema cache|does not exist/i.test(ok.error.message) ? 'Restaurant login is not ready yet. Please call Jholzo.' : ok.error.message)
  if (ok.data !== true) fail('This number is not added for any restaurant. Please call Jholzo to add it.')
  const res = await otpCall({ action: 'send', phone: cleanPhone(phone) })
  if (res?.skip) return { skip: true }
  if (!res?.sent) fail(res?.error || 'Could not send the OTP. Please try again.')
  return res
}

/** Checks the OTP (none when the send said skip), then logs this page and the Partner app in as the restaurant. */
export async function restaurantOtpLogin(phone, code, skip = false) {
  if (!skip) await verifyOtp(phone, code)
  const res = await otpCall({ action: 'restaurant_login', phone: cleanPhone(phone) })
  if (!res?.email || !res?.password) fail(res?.error || (skip ? 'OTP SMS is off right now. Please call Jholzo.' : 'Could not log in. Please try again.'))
  check(await sb.auth.signInWithPassword({ email: res.email, password: res.password }))
  await linkPartnerApp(res.email, res.password) // only inside the Jholzo Partner app: its login for order alerts
  const s = await partnerSession()
  if (s.role !== 'restaurant') {
    await sb.auth.signOut()
    partnerAppSignedOut()
    ready = null
    fail('This number is switched off. Please call Jholzo.')
  }
  notify()
  return s
}

// The rider page's fingerprint: the short list the Partner app also checks (update 052). Before 052 there is
// nothing small to check, so it changes every time and the page reloads as it used to.
// Update 100: a fingerprint of every order's step (grocery and food), so a step done on one phone shows on the
// others within seconds. Before 100: the short list of new orders (partner_alerts), as before.
export async function partnerCheck(date) {
  const pulse = await sb.rpc('partner_pulse', { p_date: date ?? null })
  if (!pulse.error) return String(pulse.data ?? '')
  const res = await sb.rpc('partner_alerts')
  if (missingFunction(res.error)) return String(Date.now())
  return JSON.stringify(check(res))
}

export async function partnerOrders(date) {
  await sb.rpc('carry_missed_orders') // missed evenings move to the next one (update 038; an error before it is ignored)
  const orders = check(await sb.rpc('partner_orders', { p_date: date })).map(toOrder)
  const items = await withPhotos(orders.flatMap((o) => o.items))
  return orders.map((o) => ({ ...o, items: items.filter((i) => i.order_id === o.id) }))
}

const partnerCall = async (fn, args) => {
  check(await sb.rpc(fn, args))
  notify()
}

export const setDispatch = (id, dispatch) => partnerCall('partner_set_dispatch', { p_order_id: id, p_dispatch: dispatch })
// An order nobody is delivering yet (update 056) becomes the rider's when they first work on it; before leaving
// the store they can give it back to everyone.
export const riderGiveBack = (id) => partnerCall('rider_give_back', { p_order_id: id })
// photo: storage path from uploadDeliveryPhoto (required by the database).
// p_cash is a whole-rupee number in the database (₹119.80 would fail); the database stores the order's exact total itself.
export const partnerComplete = (id, cash, photo) =>
  partnerCall('partner_complete', { p_order_id: id, p_cash: cash == null ? null : Math.round(Number(cash) || 0), p_photo: photo ?? '' })
// Customer paid by the UPI QR at the door (update 031): a cash order becomes UPI on delivery, so the rider
// doesn't owe that cash. Called just before partnerComplete.
export const partnerPaidByQr = (id) => partnerCall('partner_paid_by_qr', { p_order_id: id })

// Photo of the items at the door (data URL from the camera), saved in the private "deliveries" bucket.
export async function uploadDeliveryPhoto(orderId, photoUrl) {
  const blob = dataUrlToBlob(photoUrl)
  const path = `orders/${orderId}-${Date.now()}.jpg`
  check(await sb.storage.from('deliveries').upload(path, blob, { contentType: 'image/jpeg' }))
  return path
}

// Short-lived link to view a delivery photo (only the admin and riders may).
export async function deliveryPhotoUrl(path) {
  if (!path) return ''
  const { data } = await sb.storage.from('deliveries').createSignedUrl(path, 3600)
  return data?.signedUrl ?? ''
}
export const partnerUndoDelivered = (id) => partnerCall('partner_undo_delivered', { p_order_id: id })

// Shopping ticks saved with the order (update 043): itemId null ticks or unticks every item. No reload, the card
// already shows the tick. Before update 043 it returns false and the card keeps the ticks on this phone.
export async function setPicked(orderId, itemId, picked) {
  const res = await sb.rpc('partner_set_picked', { p_order_id: orderId, p_item_id: itemId, p_picked: picked })
  if (missingFunction(res.error)) return false
  check(res)
  return true
}

// The shop asked for more than the buy prices (update 043): photo of its bill, saved next to the delivery photos.
export async function uploadShopBill(orderId, photoUrl) {
  const path = `bills/${orderId}-${Date.now()}.jpg`
  check(await sb.storage.from('deliveries').upload(path, dataUrlToBlob(photoUrl), { contentType: 'image/jpeg' }))
  return path
}
export const saveShopBill = (id, paid, photo, note) =>
  partnerCall('partner_shop_bill', { p_order_id: id, p_paid: Number(paid), p_photo: photo, p_note: note ?? '' })
export const removeShopBill = (id) => partnerCall('partner_shop_bill', { p_order_id: id, p_paid: null, p_photo: '', p_note: '' })

// Each rider's money for a day (update 044): cash collected, paid at the shop, given back, still to give back.
// The owner gets every rider, a rider only themself. null before update 044.
export async function riderDayMoney(day) {
  const res = await sb.rpc('rider_day_money', { p_day: day })
  if (missingFunction(res.error)) return null
  return check(res)
}
// "I paid": the rider gives money back to the owner (method 'upi' or 'cash'), for one order (update 045) or for the
// whole balance (orderId null). Before update 045 only the whole balance can be paid.
export async function partnerReturn(day, amount, method, orderId = null) {
  const args = { p_day: day, p_amount: Number(amount), p_method: method }
  const res = await sb.rpc('partner_return', { ...args, p_order_id: orderId })
  if (missingFunction(res.error)) {
    if (orderId) fail('Run update 045 in the Supabase SQL Editor first to pay per order.')
    check(await sb.rpc('partner_return', args))
  } else check(res)
  notify()
}
// The owner: "Got it" when a rider's cash arrives, or after checking a UPI payment in the bank (update 045).
export const confirmRiderReturn = (id) => partnerCall('admin_confirm_return', { p_id: id })
// The owner paid a rider who was owed money (update 047).
export const adminPayRider = (riderId, day, amount, method) =>
  partnerCall('admin_pay_rider', { p_rider: riderId, p_day: day, p_amount: Number(amount), p_method: method })
// The owner's list of a day's payments back, with the rider's name (empty before update 044).
export async function listRiderReturns(day) {
  const { data, error } = await sb.from('rider_returns').select('*').eq('day', day).order('created_at')
  return error ? [] : data
}
export const deleteRiderReturn = (id) => partnerCall('admin_delete_return', { p_id: id })
export const logMessage = (id, kind) => partnerCall('log_order_message', { p_order_id: id, p_kind: kind })

// Automatic WhatsApp through the notify-whatsapp Edge Function. Never throws: { sent, error }.
export async function sendAutoMessage({ orderId, orderNumber, kind }) {
  try {
    await session()
    const { data, error } = await sb.functions.invoke('notify-whatsapp', { body: { order_id: orderId, order_number: orderNumber, kind } })
    if (error) return { sent: false, error: error.message }
    notify()
    return data ?? { sent: false }
  } catch (err) {
    return { sent: false, error: err.message }
  }
}

/* ---------- admin: riders ---------- */

export async function adminListRiders() {
  return check(await sb.rpc('admin_list_riders'))
}

// role: 'rider' or 'executive' (update 032; before it only riders can be added).
export async function adminAddRider({ email, name, phone, role = 'rider' }) {
  if (!email?.trim()) fail('Enter the login email.')
  if (!name?.trim()) fail('Enter the name.')
  const ph = cleanPhone(phone ?? '')
  if (ph && ph.length !== 10) fail('Enter a valid 10-digit phone number.')
  const args = { p_email: email.trim(), p_name: name.trim(), p_phone: ph }
  const res = await sb.rpc('admin_add_rider', { ...args, p_role: role })
  if (missingFunction(res.error)) {
    if (role !== 'rider') fail('Run update 032 in the Supabase SQL Editor first to add an executive.')
    check(await sb.rpc('admin_add_rider', args))
  } else check(res)
  notify()
}

// Riders and executives with their names, for assigning orders and showing who did what.
// The executive reads it too (update 032); before 032 everyone is a rider.
export async function listTeam() {
  const res = await sb.from('riders').select('user_id, name, phone, role, active')
  if (!res.error) return res.data
  const old = await sb.from('riders').select('user_id, name, phone, active')
  return (old.data ?? []).map((r) => ({ ...r, role: 'rider' }))
}

export async function setRiderActive(userId, active) {
  check(await sb.from('riders').update({ active: !!active }).eq('user_id', userId))
  notify()
}

/* ---------- customer: cancel own order ---------- */

// Allowed until the rider taps "On the way" (the database checks this).
export async function cancelMyOrder(orderNumber) {
  await session()
  check(await sb.rpc('customer_cancel_order', { p_order_number: String(orderNumber) }))
  notify()
}

/* ---------- no-shows and cash on delivery ---------- */

// Rider: the customer did not answer at the door. Cancels the order and counts a no-show.
export const partnerNoShow = (id) => partnerCall('partner_no_show', { p_order_id: id })

// False after repeated no-shows: the checkout then hides cash on delivery for this number.
// Before update 008 there is no such check, so cash stays allowed.
export async function codAllowed(phone) {
  const ph = cleanPhone(phone)
  if (ph.length !== 10) return true
  await session() // update 020: logged-in callers only
  const { data, error } = await sb.rpc('cod_allowed', { p_phone: ph })
  return error ? true : data !== false
}

/* ---------- extra product photos ---------- */

export async function addProductPhoto(id, photoUrl) {
  const blob = dataUrlToBlob(photoUrl)
  const path = `products/${id}-${Date.now()}.jpg`
  check(await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg', upsert: true }))
  const url = sb.storage.from('photos').getPublicUrl(path).data.publicUrl
  const p = check(await sb.from('products').select('photos').eq('id', id).single())
  check(await sb.from('products').update({ photos: [...(p.photos ?? []), url], updated_at: now() }).eq('id', id))
  notify()
}

export async function removeProductPhoto(id, url) {
  const p = check(await sb.from('products').select('photos').eq('id', id).single())
  check(await sb.from('products').update({ photos: (p.photos ?? []).filter((x) => x !== url), updated_at: now() }).eq('id', id))
  notify()
}

/* ---------- admin: contacts for offers ---------- */

// Everyone who ordered or received an order: { name, phone, orders, last } (newest first).
export async function adminContacts() {
  const rows = check(await sb.from('orders').select('*').order('created_at', { ascending: false }))
  return contactsFrom(rows)
}

function contactsFrom(rows) {
  const all = new Map()
  const add = (name, phone, at) => {
    if (!phone) return
    const c = all.get(phone) ?? { name, phone, orders: 0, last: at }
    c.orders += 1
    if (at > c.last) c.last = at
    all.set(phone, c)
  }
  for (const o of rows) {
    add(o.customer_name, o.customer_phone, o.created_at)
    add(o.ordered_by_name, o.ordered_by_phone, o.created_at)
  }
  return [...all.values()].sort((a, b) => b.last.localeCompare(a.last))
}

/* ---------- delivery day ---------- */

// The day the next order would be delivered (full evenings move it on). Before update 013: by the cut-off only.
export async function nextDeliveryDate() {
  const { data, error } = await sb.rpc('next_delivery_date')
  if (!error && data) return data
  return slotDate(await getStore())
}

/* ---------- admin-only settings ---------- */

// Orders per evening: kept in private_settings so customers can't see it (update 014).
export async function getPrivateSettings() {
  const { data } = await sb.from('private_settings').select('*').eq('id', 1).maybeSingle()
  return { daily_order_cap: data?.daily_order_cap ?? 50, ready: !!data }
}

export async function savePrivateSettings({ daily_order_cap }) {
  const cap = Number(daily_order_cap)
  if (!(cap >= 1)) fail('Enter how many orders you can deliver in one evening.')
  check(await sb.from('private_settings').update({ daily_order_cap: Math.round(cap) }).eq('id', 1))
  notify()
}

/* ---------- new orders go to one rider by themselves (update 039, the owner only) ---------- */

// The rider's user id, '' for nobody; null before update 039.
export async function getAutoRider() {
  const { data } = await sb.from('private_settings').select('*').eq('id', 1).maybeSingle()
  return data && 'auto_rider' in data ? data.auto_rider ?? '' : null
}

// Also hands them every open order not on its way yet; returns how many.
export async function setAutoRider(riderId) {
  const n = check(await sb.rpc('admin_set_auto_rider', { p_rider: riderId || null }))
  notify()
  return n ?? 0
}

/* ---------- buy prices and costs per order (update 034, the owner only) ---------- */

// Rider pay (with petrol) and the bag for one delivered order. Defaults before update 034.
export async function getCostRules() {
  const { data } = await sb.from('private_settings').select('*').eq('id', 1).maybeSingle()
  const ready = data?.rider_pay_near !== undefined
  const pick = (k) => (ready ? Number(data[k]) : COST_DEFAULTS[k])
  return { rider_pay_near: pick('rider_pay_near'), rider_pay_far: pick('rider_pay_far'), rider_far_km: pick('rider_far_km'), packing_cost: pick('packing_cost'), ready }
}

export async function saveCostRules(rules) {
  const v = Object.fromEntries(['rider_pay_near', 'rider_pay_far', 'rider_far_km', 'packing_cost'].map((k) => [k, Number(rules[k])]))
  if (Object.values(v).some((n) => !(n >= 0))) fail('Enter amounts of 0 or more.')
  if (!(v.rider_far_km > 0)) fail('Enter the distance in km, like 2.')
  check(await sb.from('private_settings').update(v).eq('id', 1))
  notify()
}

// { productId: buy price }. Empty for anyone but the owner, and before update 034.
export async function listProductCosts() {
  const { data } = await sb.from('product_costs').select('product_id, cost')
  return Object.fromEntries((data ?? []).map((c) => [c.product_id, Number(c.cost)]))
}

// value '' (or null) removes the buy price.
export async function setProductCost(productId, value) {
  if (value === '' || value == null) {
    check(await sb.from('product_costs').delete().eq('product_id', productId))
  } else {
    const cost = Number(value)
    if (!(cost >= 0)) fail('Enter what you pay at the shop, like 48.')
    check(await sb.from('product_costs').upsert({ product_id: productId, cost, updated_at: now() }))
  }
  notify()
}

// Buy prices saved when the items were ordered: { orderItemId: cost }.
async function orderItemCosts(itemIds) {
  if (!itemIds.length) return {}
  const { data } = await sb.from('order_item_costs').select('order_item_id, cost').in('order_item_id', itemIds)
  return Object.fromEntries((data ?? []).map((c) => [c.order_item_id, Number(c.cost)]))
}

/* ---------- Pay now by UPI ---------- */

// Customer: the UPI reference number (UTR) after paying in their UPI app.
export async function submitUpiRef(orderNumber, ref) {
  await session()
  check(await sb.rpc('customer_submit_upi_ref', { p_order_number: String(orderNumber), p_ref: ref }))
  notify()
}

// Admin or rider: 'paid' (money is in the bank) or 'failed' (not received).
export async function setPaymentStatus(orderId, status) {
  check(await sb.rpc('staff_set_payment', { p_order_id: orderId, p_status: status }))
  notify()
}

/* ---------- phone OTP (once per new phone) ---------- */

// Is this number already verified on this phone browser?
export async function phoneVerified(phone) {
  await session()
  const { data, error } = await sb.rpc('phone_verified', { p_phone: cleanPhone(phone) })
  return !error && data === true
}

// The phone-otp Edge Function answers errors with { error }; show that message to the customer.
async function otpCall(body) {
  await session()
  const { data, error } = await sb.functions.invoke('phone-otp', { body })
  if (error) {
    const detail = await error.context?.json?.().catch(() => null)
    fail(detail?.error || 'OTP service is not available right now. Please try again.')
  }
  return data
}

export const sendOtp = (phone) => otpCall({ action: 'send', phone: cleanPhone(phone) })

export async function verifyOtp(phone, code) {
  const res = await otpCall({ action: 'verify', phone: cleanPhone(phone), code: String(code).trim() })
  if (!res?.verified) fail(res?.error || 'Wrong OTP. Please try again.')
  notify()
  return true
}

/* ---------- Jholzo Money and Refer & Earn (update 017) ---------- */

// Balance, history, invite code and invited friends for a number this phone owns.
// { locked: true } when this phone has not ordered for (or verified) the number. null before update 017.
export async function myWallet(phone) {
  const ph = cleanPhone(phone)
  if (ph.length !== 10) return null
  await session()
  const { data, error } = await sb.rpc('my_wallet', { p_phone: ph })
  if (error) return null
  // Before update 051 there are no gifts and the whole balance is the other money.
  return data && {
    ...data,
    balance: Number(data.balance ?? 0),
    general_balance: Number(data.general_balance ?? data.balance ?? 0),
    gift_balance: Number(data.gift_balance ?? 0),
    entries: (data.entries ?? []).map((e) => ({ ...e, amount: Number(e.amount) })),
    gifts: (data.gifts ?? []).map((g) => ({ ...g, amount: Number(g.amount), left: Number(g.left), min_order: Number(g.min_order) })),
  }
}

// Admin: add (or, with a minus amount, take back) money by hand, with a reason.
export async function adminWalletAdjust(customerId, amount, note) {
  check(await sb.rpc('admin_wallet_adjust', { p_customer_id: customerId, p_amount: Number(amount), p_note: note ?? '' }))
  notify()
}

/** Owner (update 113): makes a customer record for this number (a food-only customer has none) and returns its id. */
export async function adminEnsureCustomer(phone, name = '') {
  const res = await sb.rpc('admin_ensure_customer', { p_phone: phone, p_name: name })
  if (missingFunction(res.error)) fail('Run database update 113 first (Supabase → SQL Editor).')
  return check(res)
}
