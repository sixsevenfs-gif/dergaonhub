// The restaurant's small page (update 141, jholzo.com/restaurant): shop open / closed and dishes in stock / finished.
// No orders, prices or customers here. Demo mode (no database) keeps an example in this tab.
import { supabase as sb } from './supabase.js'

const missing = (e) => /does not exist|Could not find|schema cache|PGRST20[0-9]/i.test(String(e?.message ?? e))
async function rpc(name, args = {}) {
  const { data, error } = await sb.rpc(name, args)
  if (error) throw new Error(/fetch|network/i.test(error.message) ? 'No internet. Please try again.' : error.message)
  return data
}

const demo = {
  id: 'r1', name: 'S Mandal fast food', open: true, closed_by_restaurant: false, closed_until: null, opens_at: '17:30', closes_at: '21:00', closed_on: '', app_orders: false, store_open: '10:00', store_close: '20:00',
  menu: [['Momos', 'Veg Momo', 'veg'], ['Momos', 'Paneer Momo', 'veg'], ['Chaat', 'Pav Bhaji', 'veg'], ['Chaat', 'Dahi Puchka', 'veg'], ['Rolls', 'Chicken Roll', 'nonveg'], ['Rolls', 'Egg Roll', 'egg'], ['Chowmein', 'Veg Chowmein', 'veg']]
    .map(([section, name, diet], i) => ({ id: `m${i}`, section, name, diet, photo: { 'Veg Momo': '/food-samples/veg-momos.jpg', 'Paneer Momo': '/food-samples/chicken-momos.jpg', 'Chicken Roll': '/food-samples/chicken-roll.jpg', 'Egg Roll': '/food-samples/egg-roll.jpg', 'Veg Chowmein': '/food-samples/veg-chowmein.jpg' }[name] ?? '', available: i !== 4, again_at: null, days: name === 'Pav Bhaji' ? 'Only on Sundays.' : '', today: name !== 'Pav Bhaji' })),
}
const demoApp = { app_orders: false, changes: [{ at: new Date().toISOString(), what: 'Chicken Roll: finished for today', phone: '9876543210' }] }
const sixAm = () => { const d = new Date(); if (d.getHours() >= 6) d.setDate(d.getDate() + 1); d.setHours(6, 0, 0, 0); return d.toISOString() }

/** The dish's photo, the same one customers see in the app. '' when it has none. */
export function dishPhoto(path) {
  if (!path) return ''
  return /^(https?:|\/)/.test(path) || !sb ? path : sb.storage.from('food').getPublicUrl(path).data.publicUrl
}

/** When customers can really order: the shop's hours inside Jholzo's own (no rider outside them). ['17:30', '20:00'] or null. */
export function orderHours(d) {
  const ok = (t) => /^\d{1,2}:\d{2}$/.test(t ?? '')
  const pad = (t) => t.padStart(5, '0')
  if (!ok(d.store_open) || !ok(d.store_close)) return ok(d.opens_at) && ok(d.closes_at) ? [d.opens_at, d.closes_at] : null
  const all = !ok(d.opens_at) || !ok(d.closes_at) || d.opens_at === d.closes_at
  const late = !all && pad(d.closes_at) < pad(d.opens_at)   // open past midnight
  const from = all || pad(d.opens_at) < pad(d.store_open) ? d.store_open : d.opens_at
  const to = all || late || pad(d.closes_at) > pad(d.store_close) ? d.store_close : d.closes_at
  return pad(from) < pad(to) ? [from, to] : null
}

/** Everything on the page. Null before update 141 (then the older restaurant page shows). */
export async function restaurantStock() {
  if (!sb) return structuredClone(demo)
  const { data, error } = await sb.rpc('restaurant_stock')
  if (error) { if (missing(error)) return null; throw new Error(error.message) }
  return data
}

/** how: 'hour', 'today' or '' (until they open it themselves). */
export async function closeShop(how) {
  if (!sb) return Object.assign(demo, { open: false, closed_by_restaurant: true, closed_until: how === 'hour' ? new Date(Date.now() + 3600_000).toISOString() : how === 'today' ? sixAm() : null })
  return rpc('restaurant_set_open', { p_open: false, p_for: how })
}
export async function openShop() {
  if (!sb) return Object.assign(demo, { open: true, closed_by_restaurant: false, closed_until: null })
  return rpc('restaurant_set_open', { p_open: true, p_for: '' })
}
export async function setDish(id, available, today = false) {
  if (!sb) return Object.assign(demo.menu.find((d) => d.id === id), { available, again_at: !available && today ? sixAm() : null })
  return rpc('restaurant_set_dish', { p_dish: id, p_available: available, p_today: today })
}

/* ---------- the owner ---------- */

/** Orders in the app or not, and what the restaurant changed last. Null before update 141 or when not the owner. */
export async function adminRestaurantApp(id) {
  if (!sb) return structuredClone(demoApp)
  const { data, error } = await sb.rpc('admin_restaurant_app', { p_restaurant: id })
  return error ? null : data
}
export async function adminSetRestaurantOrders(id, on) {
  if (!sb) { demoApp.app_orders = on; return }
  await rpc('admin_set_restaurant_orders', { p_restaurant: id, p_on: on })
}

/** For "Reopens automatically …": "at 6:20 PM", "tomorrow at 6:00 AM", "on 22 Dec at 6:00 AM". */
export function whenText(iso) {
  const d = new Date(iso)
  const day = (x) => x.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }).toUpperCase()
  if (day(d) === day(new Date())) return `at ${time}`
  if (day(d) === day(new Date(Date.now() + 86_400_000))) return `tomorrow at ${time}`
  return `on ${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })} at ${time}`
}
