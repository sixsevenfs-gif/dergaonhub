// The numbers and the history of the orders in the manager's panel, and what the owner sees of the manager
// (Admin → Manager). Their Hisaab itself is in lib/books.js (update 152).
// Demo mode (no database) keeps an example in this tab.
import { supabase as sb } from './supabase.js'
import { addDays, dateStr } from './format.js'

const missing = (e) => /does not exist|Could not find|schema cache|PGRST20[0-9]/i.test(String(e?.message ?? e))
async function rpc(name, args = {}) {
  const { data, error } = await sb.rpc(name, args)
  if (error) throw new Error(missing(error) ? 'Run update 150 in Supabase first.' : error.message)
  return data
}

/* ---------- demo ---------- */

const T = dateStr()
const at = (day, h, m = 0) => `${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`
const demo = {
  start: addDays(T, -6),
}
const demoOrders = () => Array.from({ length: 7 }, (_, d) => addDays(T, -d)).flatMap((day, d) => Array.from({ length: 5 - (d % 3) }, (_, i) => {
  const food = i % 5 !== 4
  const total = food ? 120 + i * 45 : 412, cost = food ? 80 + i * 33 : 338, rider = 10 + i * 4
  return { kind: food ? 'food' : 'grocery', id: `${day}-${i}`, no: food ? `JF-${1400 - d * 6 - i}` : `DG-${1290 - d}`, at: at(day, 12 + i, 20), day, name: ['Rahul Das', 'Asha Devi', 'Ritu Das', 'Bikash Saikia', 'Mina Gogoi'][i],
    place: food ? ['Food delight', 'Vaibhav Kitchen', 'Delhi Darbar', 'Suki da cafe'][i % 4] : 'Grocery', total, cost, rider, profit: total - cost - rider, no_cost: food ? 0 : 1, status: 'delivered' }
}))
function demoHisaab(from, to) {
  const all = demoOrders().filter((o) => o.day >= demo.start)
  const list = all.filter((o) => o.day >= from && o.day <= to)
  const sum = (l, k) => l.reduce((n, o) => n + o[k], 0)
  const part = (l) => ({ came: l.length, cancelled: 0, delivered: l.length, sales: sum(l, 'total'), cost: sum(l, 'cost'), rider: sum(l, 'rider'), profit: sum(l, 'profit') })
  const days = []
  for (let d = to < T ? to : T; d >= from && d >= demo.start; d = addDays(d, -1)) {
    const l = list.filter((o) => o.day === d)
    days.push({ day: d, food: part(l.filter((o) => o.kind === 'food')), grocery: part(l.filter((o) => o.kind === 'grocery')) })
  }
  return { today: T, start_day: demo.start, started: T >= demo.start, days }
}
const act = (id, day, h, m, entity, area, action, label, changes, entityId = '') => ({ id, at: at(day, h, m), actor_id: 'm1', actor_role: 'manager', actor_name: 'Rahul', area, entity, entity_id: entityId, label, action, changes })
const demoLog = () => [
  act(9, T, 13, 5, 'product_costs', 'catalog', 'update', 'Aashirvaad Atta 1 kg', { cost: [52, 54] }),
  act(8, T, 12, 40, 'food_orders', 'orders', 'update', 'JF-1400', { rider_id: [null, 'r1'] }),
  act(7, T, 11, 2, 'mbook_entries', 'money', 'insert', 'Delivery bags', { kind: [null, 'expense'], amount: [null, 180] }),
  act(6, T, 9, 58, 'food_restaurants', 'catalog', 'update', 'Suki da cafe', { status: ['live', 'paused'] }),
  act(5, addDays(T, -1), 20, 14, 'pay_payments', 'money', 'insert', 'Sourav', { kind: [null, 'orders'], amount: [null, 90] }),
  act(4, addDays(T, -1), 18, 30, 'store_settings', 'settings', 'update', '', { close_time: ['20:00:00', '21:00:00'] }),
]

/** The orders of each day: { started, start_day, days: [{ day, food, grocery }] }. */
export const managerHisaab = (from, to) => (sb ? rpc('manager_hisaab', { p_from: from, p_to: to }) : Promise.resolve(demoHisaab(from, to)))
/** The panel is on the screen now. Never disturbs the page. */
export const managerSeen = () => { if (sb) sb.rpc('manager_seen').then(() => {}, () => {}) }

/* ---------- the numbers and the history of the orders (update 151) ---------- */

export function deskNumbers(from, to) {
  if (sb) return rpc('desk_numbers', { p_from: from, p_to: to })
  const l = demoOrders().filter((o) => o.day >= from && o.day <= to), f = l.filter((o) => o.kind === 'food'), g = l.filter((o) => o.kind === 'grocery')
  const s = (x, k) => x.reduce((n, o) => n + o[k], 0)
  return Promise.resolve({
    food: { came: f.length + 1, delivered: f.length, cancelled: 1, open: 0, sales: s(f, 'total'), cost: s(f, 'cost'), markup: s(f, 'total') - s(f, 'cost') - f.length * 20, delivery: f.length * 17, platform: f.length * 3, packing: 0, gst: 0, discount: 0, drinks: 0 },
    grocery: { came: g.length, delivered: g.length, cancelled: 0, open: 0, sales: s(g, 'total'), items: s(g, 'total') - g.length * 14.8, cost: s(g, 'cost'), margin: s(g, 'total') - s(g, 'cost') - g.length * 14.8, no_cost: 0, delivery: g.length * 11, packaging: g.length * 3.8, extra: 0, jholzo_money: 0 },
  })
}
/** Every order of these days: { counts: { all, done, cancelled, open }, rows }. 30 at a time. */
export function orderHistory({ kind, from, to, state = 'all', q = '', offset = 0 }) {
  if (sb) return rpc('desk_order_history', { p_kind: kind, p_from: from, p_to: to, p_status: state, p_q: q, p_offset: offset })
  const rows = demoOrders().filter((o) => o.kind === kind && o.day >= from && o.day <= to && (!q || `${o.no} ${o.name} ${o.place}`.toLowerCase().includes(q.toLowerCase()))).map((o, i) => ({
    id: o.id, no: o.no, at: o.at, state: kind === 'food' && i % 4 === 3 ? 'cancelled' : 'done', name: o.name, phone: '9876543210', place: o.place, address: 'Ward 3, near Dergaon Bazaar', km: 2.4, pay: 'cash', note: '', reason: kind === 'food' && i % 4 === 3 ? 'Dish not available' : '', rider: 'Sourav', total: o.total,
    items: kind === 'food' ? [{ name: 'Chicken Fried Rice', qty: 1, total: o.total - 20, cost: o.cost }] : [{ name: 'Aashirvaad Atta 1 kg', qty: 2, total: 116, cost: 104 }, { name: 'Amul Gold Milk 500 ml', qty: 4, total: 172, cost: null }],
    removed: kind === 'grocery' ? [{ name: 'Nissin Cup Noodles 45 g', qty: 1, total: 35, at: o.at, who: 'Sourav' }] : [], charges: kind === 'food' ? [['Dishes', o.total - 20], ['Delivery charge', 17], ['Platform fee', 3]] : [['Items', o.total - 14.8], ['Delivery charge', 11], ['Packaging charge', 3.8]], cost: o.cost,
    steps: [{ at: o.at, step: 'placed', who: 'Customer' }, { at: o.at, step: 'took', who: 'Sourav' }, { at: o.at, step: 'delivered', who: 'Sourav' }] }))
  const n = (k) => rows.filter((r) => k === 'all' || r.state === k).length
  return Promise.resolve({ counts: { all: n('all'), done: n('done'), cancelled: n('cancelled'), open: 0 }, rows: rows.filter((r) => state === 'all' || r.state === state).slice(offset, offset + 30) })
}

/* ---------- the owner ---------- */

export async function managerReport(from, to) {
  if (sb) return rpc('owner_manager_report', { p_from: from, p_to: to })
  const days = []
  for (let d = to; d >= from; d = addDays(d, -1)) if (d >= demo.start) days.push({ day: d, first_seen: at(d, 9, 52), last_seen: d === T ? new Date().toISOString() : at(d, 20, 18), minutes: 412, actions: d === T ? 4 : 2, came: 5, food_late: d === T ? 1 : 0, waited: d === T ? 2 : 0, cancelled: 0 })
  return { today: T, start_day: demo.start, managers: [{ id: 'm1', name: 'Rahul', phone: '9876501234', active: true, logged_in: true, last_seen: new Date().toISOString() }], days,
    undone: { no_rider: 1, late_open: 0, help: 2, complaints: 1, bills: [], grocery_closed: false, food_closed: false } }
}
/** { rows, names }: what the manager changed, newest first; `day` one day only. */
export async function managerActivity({ day = null, before = null, limit = 60 } = {}) {
  if (sb) return rpc('owner_manager_activity', { p_day: day, p_before: before, p_limit: limit })
  return { rows: demoLog().filter((r) => (!day || r.at.startsWith(day)) && (!before || r.id < before)), names: { people: { r1: 'Sourav' }, restaurants: {}, categories: {} } }
}
