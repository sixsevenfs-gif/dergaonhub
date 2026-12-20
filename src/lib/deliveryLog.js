// Admin → Delivery → Who delivered (update 136): each delivered order with its account and phone, the whole story of
// one order, and which Hisaab person each rider account is. Owner only (the database checks it too).
// Every read returns null when update 136 is not in the database yet.
import { supabase as sb } from './supabase.js'
import { addDays, dateStr } from './format.js'

const missing = (e) => /does not exist|Could not find|schema cache|PGRST20[0-9]/i.test(String(e?.message ?? e))
async function rpc(name, args) {
  const { data, error } = await sb.rpc(name, args)
  if (error) {
    if (missing(error)) return null
    throw new Error(error.message)
  }
  return data
}

export const deliveryLog = async (from, to) => (sb ? rpc('admin_delivery_log', { p_from: from, p_to: to }) : demoLog(from, to))
export const orderStory = async (number) => (sb ? rpc('admin_order_story', { p_number: number }) : demoStory(number))
export const accountLinks = async () => (sb ? rpc('admin_rider_links') : demoLinks.map((l) => ({ ...l })))

/** The Hisaab person of an account; null = nobody, its deliveries are not counted. */
export async function linkAccount(riderId, personId) {
  if (!sb) return Object.assign(demoLinks.find((l) => l.rider_id === riderId), { person_id: personId, nobody: !personId, chosen: true })
  const { error } = await sb.rpc('book_link_login', { p_rider: riderId, p_person: personId })
  if (error) throw new Error(error.message)
}

/** Hisaab's names against the accounts. what: '' only looks, 'change' follows the accounts, 'back' undoes that. */
export async function compareDays(from, to, what = '') {
  if (!sb) return demoCompare(from, to, what)
  return rpc('book_compare_days', { p_from: from, p_to: to, p_do: what })
}

// The phone's own model code with its maker, as far as the code tells it.
export function phoneName(code) {
  if (!code) return ''
  if (/^RMX/i.test(code)) return `realme ${code}`
  if (/^V\d{4}/i.test(code)) return `vivo ${code}`
  if (/^SM-/i.test(code)) return `Samsung ${code}`
  if (/^CPH/i.test(code)) return `OPPO ${code}`
  return code
}

const STEPS = {
  placed: () => 'Order placed',
  took: (s) => `${s.who} took the order`,
  took_over: (s) => `${s.who} took it over${s.from_name ? ` from ${s.from_name}` : ''}`,
  given_to: (s) => `Given to ${s.rider || 'a rider'}${s.from_name ? `, taken from ${s.from_name}` : ''}`,
  gave_back: (s) => (s.from_name && s.from_name !== s.who ? `Taken back from ${s.from_name}` : `${s.who} gave it back`),
  confirmed: () => 'Order confirmed',
  restaurant_has: () => 'Restaurant has the order',
  to_restaurant: () => 'Going to the restaurant',
  at_restaurant: () => 'At the restaurant',
  picked: () => 'Picked up the food',
  on_the_way: () => 'On the way',
  arriving: () => 'Almost there',
  delivered: () => 'Delivered',
  undone: () => 'Delivered was undone',
  cancelled: () => 'Cancelled',
  call: () => 'Called the customer',
  confirm_call: () => 'Called the customer to confirm',
  customer_ok: () => 'Customer said yes',
  no_answer: () => 'Customer did not answer',
  cancel_code_sent: () => 'Cancel code sent to the customer',
}
export const stepText = (s) => STEPS[s.step]?.(s) ?? String(s.step).replace(/_/g, ' ')

/* ---------- demo (no database) ---------- */

const demoLinks = [
  { rider_id: 'r1', name: 'Babu', email: 'babu@example.com', active: true, person_id: 'p2', chosen: true },
  { rider_id: 'r2', name: 'Sourav', email: 'sourav@example.com', active: true, person_id: null, chosen: false },
]
let demoChanged = false
const demoOrders = () => {
  const t = dateStr()
  return Array.from({ length: 18 }, (_, i) => {
    const day = addDays(t, -Math.floor(i / 3))
    const babu = i % 3 !== 1
    const food = i % 2 === 1
    return { kind: food ? 'food' : 'grocery', id: `o${i}`, number: `${food ? 'JF' : 'DG'}-${2100 - i}`, at: `${day}T${19 - (i % 3) * 3}:15:00+05:30`, day, total: 180 + i * 17,
      payment: i % 4 ? 'cash' : 'upi', cash: i % 4 ? 180 + i * 17 : 0, customer: ['Asha', 'Ravi', 'Mina'][i % 3], place: food ? 'Food delight' : 'Dergaon Town',
      account_id: babu ? 'r1' : 'r2', account: babu ? 'Babu' : 'Sourav', tapped_by: '', person: babu || demoChanged ? (babu ? 'Babu' : 'Sourav') : 'Babu', by_hand: !demoChanged && !babu,
      phone: i > 11 ? '' : babu ? 'RMX3660' : 'V2111', takes: i % 3 === 1 ? 2 : 1, takers: i % 3 === 1 ? ['Babu', 'Sourav'] : ['Babu'], way_by: babu ? 'Babu' : 'Sourav', way_at: `${day}T${18 - (i % 3) * 3}:55:00+05:30` }
  })
}
function demoLog(from, to) {
  const orders = demoOrders().filter((o) => o.day >= from && o.day <= to)
  const n = (id) => orders.filter((o) => o.account_id === id).length
  return { orders, accounts: [
    { id: 'r1', name: 'Babu', active: true, took: orders.length, took_over: 0, gave_back: 1, on_the_way: n('r1'), delivered: n('r1'), phones: [{ phone: 'RMX3660', delivered: n('r1'), steps: 40, last: `${to}T19:15:00+05:30` }] },
    { id: 'r2', name: 'Sourav', active: true, took: 0, took_over: n('r2'), gave_back: 0, on_the_way: n('r2'), delivered: n('r2'), phones: [{ phone: 'V2111', delivered: n('r2'), steps: 20, last: `${to}T16:15:00+05:30` }] },
  ].filter((a) => a.delivered) }
}
function demoStory(number) {
  return demoOrders().filter((o) => o.number === number.toUpperCase() || o.number.endsWith(`-${number}`)).map((o) => {
    const at = (m) => new Date(new Date(o.at).getTime() - m * 60000).toISOString()
    const s = (m, step, who, more = {}) => ({ at: at(m), step, who, role: 'rider', rider: who, from_name: '', phone: o.phone, via: o.phone ? 'Partner app' : '', note: '', ...more })
    return { ...o, status: 'delivered', created_at: at(48), rider: o.account, customer_phone: '9876500000', cancel_reason: '', photo: '', items: null, steps: [
      s(48, 'placed', o.customer, { role: 'customer', phone: '', via: '' }), s(46, 'took', 'Babu', { phone: o.phone && 'RMX3660' }), s(45, 'customer_ok', 'Babu', { phone: '', via: '' }),
      ...(o.takes > 1 ? [s(38, 'took_over', 'Sourav', { from_name: 'Babu' })] : []), s(20, 'on_the_way', o.account), s(0, 'delivered', o.account)] }
  })
}
function demoCompare(from, to, what) {
  const list = () => demoOrders().filter((o) => o.day >= from && o.day <= to && o.person !== o.account)
  const rows = list().map((o) => ({ day: o.day, kind: o.kind, id: o.id, number: o.number, account: o.account, now: o.person, to: o.account }))
  if (what) demoChanged = what === 'change'
  return { rows, changed: what ? rows.length : 0, can_go_back: demoChanged ? 6 : 0 }
}
