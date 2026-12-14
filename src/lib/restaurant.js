// The restaurant side of the Partner page (database update 115): a restaurant logs in with its phone number + OTP,
// sees its confirmed orders (no customer details, no customer price), taps Accept / Can't make it / Food ready,
// turns dishes on / off and closes the shop for now. The database checks every step again.
// In demo mode (no keys, /partner?as=restaurant) it uses sample data kept in this tab.
import { supabase as sb } from './supabase.js'

const check = ({ data, error }) => {
  if (error) {
    if (/restaurant_|schema cache|does not exist/i.test(error.message) && /function|schema cache|does not exist/i.test(error.message)) {
      throw new Error('Run update 115 first.')
    }
    throw new Error(error.message || 'Something went wrong. Please try again.')
  }
  return data
}

/* ---------- demo data (this tab only) ---------- */

const demo = (() => {
  const now = Date.now()
  const at = (min) => new Date(now + min * 60_000).toISOString()
  return {
    home: { id: 'r1', name: 'Food delight', area: 'DKD Road', status: 'live', open: true, closed_by_restaurant: false, prep_minutes: 20, pay_when: 'pickup', today_orders: 3, today_money: 642, week_orders: 19, week_money: 4120 },
    orders: [
      { id: 'd1', no: 'JF-1031', status: 'placed', restaurant_status: '', created_at: at(-3), note: 'Less spicy please', restaurant_note: '', bill: 242, menu_total: 220, packing_fee: 10, rider_name: 'Ravi', rider_phone: '9000000001', items: [{ name: 'Chicken Fried Rice', variant: '', qty: 2, diet: 'nonveg', price: 70 }, { name: 'Chicken Roll', variant: '', qty: 1, diet: 'nonveg', price: 80 }] },
      { id: 'd2', no: 'JF-1029', status: 'confirmed', restaurant_status: 'accepted', created_at: at(-14), accepted_at: at(-12), ready_by: at(6), note: '', restaurant_note: '', bill: 150, menu_total: 140, packing_fee: 0, rider_name: 'Bikash', rider_phone: '9000000002', items: [{ name: 'Chilli Chicken', variant: 'Half', qty: 1, diet: 'nonveg', price: 140 }] },
      { id: 'd3', no: 'JF-1024', status: 'delivered', restaurant_status: 'ready', created_at: at(-160), accepted_at: at(-158), ready_by: at(-140), ready_at: at(-141), picked_at: at(-135), note: '', restaurant_note: '', bill: 250, menu_total: 240, packing_fee: 0, rider_name: 'Ravi', rider_phone: '9000000001', items: [{ name: 'Veg Chowmein', variant: '', qty: 2, diet: 'veg', price: 50 }, { name: 'Paneer Chilli', variant: '', qty: 1, diet: 'veg', price: 140 }] },
    ],
    menu: [
      { id: 'm1', section: 'Rice', name: 'Chicken Fried Rice', diet: 'nonveg', price: 70, variants: [], photo: '', available: true },
      { id: 'm2', section: 'Rice', name: 'Veg Fried Rice', diet: 'veg', price: 55, variants: [], photo: '', available: true },
      { id: 'm3', section: 'Rolls', name: 'Chicken Roll', diet: 'nonveg', price: 80, variants: [], photo: '', available: true },
      { id: 'm4', section: 'Starters', name: 'Chilli Chicken', diet: 'nonveg', price: null, variants: [{ label: 'Half', price: 140 }, { label: 'Full', price: 240 }], photo: '', available: false },
      { id: 'm5', section: 'Noodles', name: 'Veg Chowmein', diet: 'veg', price: 50, variants: [], photo: '', available: true },
    ],
    logins: [{ id: 'l1', phone: '9876543210', name: 'Owner', active: true, logged_in: true, last_seen: at(-5) }],
  }
})()
const demoOrder = (id) => {
  const o = demo.orders.find((x) => x.id === id)
  if (!o) throw new Error('Order not found.')
  return o
}

/* ---------- the restaurant ---------- */

export async function restaurantHome() {
  if (!sb) return structuredClone(demo.home)
  return check(await sb.rpc('restaurant_home'))
}

export async function restaurantOrders() {
  if (!sb) return structuredClone(demo.orders)
  return check(await sb.rpc('restaurant_orders')) ?? []
}

/** Accept: the food will be ready in this many minutes. */
export async function restaurantAccept(id, minutes) {
  if (!sb) {
    const o = demoOrder(id)
    Object.assign(o, { restaurant_status: 'accepted', status: 'confirmed', accepted_at: new Date().toISOString(), ready_by: new Date(Date.now() + minutes * 60_000).toISOString() })
    return { restaurant_status: 'accepted', ready_by: o.ready_by }
  }
  return check(await sb.rpc('restaurant_accept', { p_order_id: id, p_minutes: minutes }))
}

export async function restaurantReject(id, reason) {
  if (!sb) return void Object.assign(demoOrder(id), { restaurant_status: 'rejected', restaurant_note: reason })
  check(await sb.rpc('restaurant_reject', { p_order_id: id, p_reason: reason }))
}

export async function restaurantReady(id) {
  if (!sb) return void Object.assign(demoOrder(id), { restaurant_status: 'ready', ready_at: new Date().toISOString() })
  check(await sb.rpc('restaurant_ready', { p_order_id: id }))
}

export async function restaurantMenu() {
  if (!sb) return structuredClone(demo.menu)
  return check(await sb.rpc('restaurant_menu')) ?? []
}

export async function restaurantSetDish(id, available) {
  if (!sb) {
    const d = demo.menu.find((x) => x.id === id)
    if (d) d.available = available
    return
  }
  check(await sb.rpc('restaurant_set_dish', { p_dish: id, p_available: available }))
}

/** Close the shop for now / open it again. { open, closed_by_restaurant } */
export async function restaurantSetOpen(open) {
  if (!sb) {
    Object.assign(demo.home, { open, status: open ? 'live' : 'paused', closed_by_restaurant: !open })
    return { open, closed_by_restaurant: !open }
  }
  return check(await sb.rpc('restaurant_set_open', { p_open: open }))
}

/* ---------- the owner: who may log in for a restaurant ---------- */

/** null when this login can't see them (not the owner) or update 115 is not run yet. */
export async function adminRestaurantLogins(restaurantId) {
  if (!sb) return structuredClone(demo.logins)
  const { data, error } = await sb.rpc('admin_restaurant_logins', { p_restaurant: restaurantId })
  return error ? null : data ?? []
}

export async function adminAddRestaurantLogin(restaurantId, phone, name = '') {
  if (!sb) {
    const p = String(phone).replace(/\D/g, '').slice(-10)
    if (!/^[6-9][0-9]{9}$/.test(p)) throw new Error('Enter a valid 10-digit mobile number.')
    demo.logins.push({ id: `l${Date.now()}`, phone: p, name, active: true, logged_in: false, last_seen: null })
    return
  }
  check(await sb.rpc('admin_add_restaurant_login', { p_restaurant: restaurantId, p_phone: phone, p_name: name }))
}

export async function adminSetRestaurantLogin(id, active) {
  if (!sb) {
    const l = demo.logins.find((x) => x.id === id)
    if (l) Object.assign(l, { active, logged_in: active && l.logged_in })
    return
  }
  check(await sb.rpc('admin_set_restaurant_login', { p_id: id, p_active: active }))
}

/* ---------- small helpers for the pages ---------- */

export const dishLine = (i) => `${i.qty} × ${i.name}${i.variant ? ` (${i.variant})` : ''}`

export function timeText(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' })
}

/** "in 6 min" / "4 min late" */
export function minutesLeft(iso) {
  if (!iso) return ''
  const m = Math.round((new Date(iso).getTime() - Date.now()) / 60_000)
  if (m > 0) return `in ${m} min`
  if (m === 0) return 'now'
  return `${-m} min late`
}
