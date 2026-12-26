// The manager's own Hisaab (update 150) and what the owner sees of the manager (Admin → Manager).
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
  entries: [
    { id: 'x1', kind: 'expense', amount: 180, day: T, title: 'Delivery bags', note: '', by_name: 'Rahul', created_at: at(T, 11) },
    { id: 'x2', kind: 'in', amount: 1000, day: addDays(T, -2), title: 'My own money', note: '', by_name: 'Rahul', created_at: at(addDays(T, -2), 9) },
  ],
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
    days.push({ day: d, expenses: demo.entries.filter((e) => e.kind === 'expense' && e.day === d).reduce((n, e) => n + e.amount, 0), food: part(l.filter((o) => o.kind === 'food')), grocery: part(l.filter((o) => o.kind === 'grocery')) })
  }
  const set = demo.entries.filter((e) => e.kind === 'balance').at(-1)
  const after = demo.entries.filter((e) => e.kind !== 'balance' && (!set || demo.entries.indexOf(e) > demo.entries.indexOf(set)))
  const balance = (set ? set.amount : sum(all, 'profit')) + after.reduce((n, e) => n + (e.kind === 'in' ? e.amount : -e.amount), 0)
  return { today: T, start_day: demo.start, started: T >= demo.start, balance, balance_set: set ? { amount: set.amount, at: set.created_at } : null, no_cost_products: 116, days, orders: list, entries: demo.entries.filter((e) => e.day >= from && e.day <= to).slice().reverse() }
}
const act = (id, day, h, m, entity, area, action, label, changes, entityId = '') => ({ id, at: at(day, h, m), actor_id: 'm1', actor_role: 'manager', actor_name: 'Rahul', area, entity, entity_id: entityId, label, action, changes })
const demoLog = () => [
  act(9, T, 13, 5, 'product_costs', 'catalog', 'update', 'Aashirvaad Atta 1 kg', { cost: [52, 54] }),
  act(8, T, 12, 40, 'food_orders', 'orders', 'update', 'JF-1400', { rider_id: [null, 'r1'] }),
  act(7, T, 11, 2, 'manager_entries', 'money', 'insert', 'Delivery bags', { kind: [null, 'expense'], amount: [null, 180] }),
  act(6, T, 9, 58, 'food_restaurants', 'catalog', 'update', 'Suki da cafe', { status: ['live', 'paused'] }),
  act(5, addDays(T, -1), 20, 14, 'pay_payments', 'money', 'insert', 'Sourav', { kind: [null, 'orders'], amount: [null, 90] }),
  act(4, addDays(T, -1), 18, 30, 'store_settings', 'settings', 'update', '', { close_time: ['20:00:00', '21:00:00'] }),
]

/* ---------- the manager's Hisaab ---------- */

export const managerHisaab = (from, to) => (sb ? rpc('manager_hisaab', { p_from: from, p_to: to }) : Promise.resolve(demoHisaab(from, to)))
export async function addManagerEntry({ kind, amount, day, title, note }) {
  if (!sb) return void demo.entries.push({ id: String(Math.random()), kind, amount: Number(amount), day: day || T, title: title ?? '', note: note ?? '', by_name: 'Rahul', created_at: new Date().toISOString() })
  await rpc('manager_entry_add', { p_kind: kind, p_amount: Number(amount), p_day: day || null, p_title: title ?? '', p_note: note ?? '' })
}
export async function deleteManagerEntry(id) {
  if (!sb) { demo.entries = demo.entries.filter((e) => e.id !== id); return }
  await rpc('manager_entry_delete', { p_id: id })
}
/** The panel is on the screen now. Never disturbs the page. */
export const managerSeen = () => { if (sb) sb.rpc('manager_seen').then(() => {}, () => {}) }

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
export async function setManagerStart(day) {
  if (!sb) { demo.start = day; return }
  await rpc('owner_manager_start', { p_day: day })
}
