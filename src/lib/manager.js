// The manager (update 149): someone who runs everything while the owner is away, on a phone: jholzo.com/manage.
// The database lets a manager do what the owner does; only the owner's own login, the managers and the store's name
// stay the owner's. /manage also works for the owner: the same Admin, made for a phone.
import { supabase as sb } from './supabase.js'

const missing = (e) => /does not exist|Could not find|schema cache|PGRST20[0-9]/i.test(String(e?.message ?? e))
const check = ({ data, error }) => {
  if (error) throw new Error(missing(error) ? 'Run update 149 in Supabase first.' : /fetch|network/i.test(error.message) ? 'No internet. Please try again.' : error.message)
  return data
}

/* ---------- who, and which screen ---------- */

let manager = false, firstDay = ''
/** Set by the Admin once it knows who is logged in. `from`: the manager's first day (update 154). */
export const setManagerLogin = (on, from) => { manager = !!on; firstDay = (manager && from) || '' }
/** The first day a manager may look at: '2026-12-26'. '' for everyone else. The database keeps older days to itself. */
export const seesFrom = () => firstDay
export const isManagerLogin = () => manager

const KEY = 'jz_manage_view'
/** The phone panel in this tab: opened with /manage. A manager always gets it. */
export const phoneView = () => { try { return sessionStorage.getItem(KEY) === '1' } catch { return false } }
export const setPhoneView = (on) => {
  try { if (on) sessionStorage.setItem(KEY, '1'); else sessionStorage.removeItem(KEY) } catch { /* private mode */ }
}

/* ---------- Settings → Manager (the owner) ---------- */

const demo = { list: [{ id: 'm1', name: 'Rahul', phone: '9876501234', active: true, logged_in: true, logged_in_at: new Date().toISOString() }], food_on: true }

/** [{ id, name, phone, active, logged_in, logged_in_at }]. Null before update 149. */
export async function managersList() {
  if (!sb) return structuredClone(demo.list)
  const { data, error } = await sb.rpc('owner_managers')
  if (error) { if (missing(error)) return null; throw new Error(error.message) }
  return data
}
export async function addManager(name, phone) {
  const p = String(phone).replace(/\D/g, '').slice(-10)
  if (!sb) return void demo.list.push({ id: String(Math.random()), name, phone: p, active: true, logged_in: false, logged_in_at: null })
  check(await sb.rpc('owner_manager_add', { p_name: name, p_phone: p }))
}
export async function setManagerActive(id, on) {
  if (!sb) return void Object.assign(demo.list.find((m) => m.id === id), { active: on, logged_in: false })
  check(await sb.rpc('owner_manager_active', { p_id: id, p_on: on }))
}
export async function removeManager(id) {
  if (!sb) { demo.list = demo.list.filter((m) => m.id !== id); return }
  check(await sb.rpc('owner_manager_remove', { p_id: id }))
}

/* ---------- locked for a manager (the database refuses these too) ---------- */

const LOCKED = ['/admin/app', '/admin/deal', '/admin/food/settings', '/admin/delete-orders', '/admin/food/delete-orders', '/admin/overall',
  '/admin/dashboard', '/admin/join', '/admin/food/applications', '/admin/manager']
// Food home shows the owner's old sales; the pages under it are the manager's.
export const lockedPage = (path) => path === '/admin/food' || LOCKED.some((p) => path === p || path.startsWith(`${p}/`))
/** The manager's panel is on the screen: for a manager always, for the owner while it is open. */
export const inPanel = () => manager || phoneView()

/* ---------- whose Hisaab ---------- */

// The Hisaab pages (pages/admin/books) are the same for both; only the book differs (update 152). The manager's book
// opens in the panel, and for the owner in Admin → Manager. The database never gives a manager the owner's.
const ownerLooks = () => window.location.pathname.replace(/\/+$/, '') === '/admin/manager'
export const managerBook = () => inPanel() || ownerLooks()
/** The address of a Hisaab page ('' = its home) in the book that is open. */
export const bookPath = (page = '') => (!inPanel() && ownerLooks() ? `/admin/manager?hisaab=${page || 'home'}` : `/admin/books${page ? `/${page}` : ''}`)

/* ---------- Home: what to pay ---------- */

/** Login SMS: { left, per_day } (a week's average). Null before update 149. */
export async function smsLeft() {
  if (!sb) return { left: 449, per_day: 45 }
  const { data, error } = await sb.rpc('desk_sms_left')
  return error ? null : data
}

/* ---------- one-tap switches ---------- */

/** Food orders on or off, without touching the other food settings. */
export async function setFoodOn(on) {
  if (!sb) { demo.food_on = on; return }
  check(await sb.from('store_settings').update({ food_on: !!on }).eq('id', 1))
}
export async function foodIsOn() {
  if (!sb) return demo.food_on
  return check(await sb.from('store_settings').select('food_on').eq('id', 1).maybeSingle())?.food_on !== false
}

/** Close a restaurant: 'hour', 'today' (both open again by themselves) or '' (until someone opens it). */
export async function closeRestaurant(id, how) {
  check(await sb.rpc('desk_restaurant_open', { p_id: id, p_open: false, p_for: how }))
}
export async function openRestaurant(id) {
  check(await sb.rpc('desk_restaurant_open', { p_id: id, p_open: true, p_for: '' }))
}
