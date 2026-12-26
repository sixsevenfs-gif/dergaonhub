// Admin → Delivery → Pay (update 138): salary for every N working days, money per order, what is due and when,
// and the payments made. Update 144: petrol per app km, each day's km and petrol, and today's orders one by one. Owner only (the database checks it; riders can't read any of it).
// Demo mode (no database) keeps a small example in this tab.
import { supabase as sb } from './supabase.js'
import { addDays, dateStr } from './format.js'
import { managerBook } from './manager.js'
import { bookEntries, bookPeople } from './books.js'

const missing = (e) => /does not exist|Could not find|schema cache|PGRST20[0-9]/i.test(String(e?.message ?? e))

async function rpc(name, args) {
  const { data, error } = await sb.rpc(name, args)
  if (error) { if (missing(error)) return null; throw new Error(error.message) }
  return data
}
/** For buttons: a missing update must not look like "saved". */
async function act(name, args) {
  const { error } = await sb.rpc(name, args)
  if (error) throw new Error(missing(error) ? 'Run update 144 in Supabase first.' : error.message)
}

/** { today, people: [...], payers: [{ id, name }] }. Null before update 138. */
export async function payBoard() {
  if (!managerBook()) return sb ? rpc('admin_pay_board', {}) : demoBoard()
  // For the manager: who paid is picked from their own book, and what was written there is marked (update 152).
  const [data, people, entries] = await Promise.all([sb ? rpc('admin_pay_board', {}) : demoBoard(), bookPeople(), bookEntries()])
  if (!data) return data
  const written = new Set((entries ?? []).map((e) => e.pay_id).filter(Boolean))
  return { ...data, payers: (people ?? []).filter((x) => x.active && x.role !== 'delivery'),
    people: data.people.map((p) => ({ ...p, payments: p.payments.map((x) => ({ ...x, in_hisaab: written.has(x.id) || (!sb && x.in_hisaab) })) })) }
}

export async function setPay(p, { salary, cycle, countFrom, perOrder, petrol, from }) {
  const n = (v) => Number(v) || 0
  if (!sb) return Object.assign(demo.find((x) => x.name === p.name), { salary: n(salary), cycle: n(cycle) || 30, per_order: n(perOrder), petrol_per_km: n(petrol), set: true })
  return act('admin_pay_set', { p_person: p.person_id, p_rider: p.rider_id, p_salary: n(salary), p_cycle: n(cycle) || 30, p_count_from: countFrom || null, p_per_order: n(perOrder), p_from: from || null, p_petrol: n(petrol) })
}
export async function markDay(p, day, worked) {
  if (!sb) { demo.find((x) => x.name === p.name).marks[day] = worked; return }
  return act('admin_pay_mark', { p_person: p.person_id, p_day: day, p_worked: worked })
}
export async function addPayment(p, { kind, amount, on, note, payer }) {
  if (!(Number(amount) > 0)) throw new Error('Write the amount paid.')
  if (!sb) { demo.find((x) => x.name === p.name).payments.unshift({ id: String(Math.random()), kind, amount: Number(amount), paid_on: on || dateStr(), note: note || '', in_hisaab: !!payer }); return }
  return act('admin_pay_paid', { p_person: p.person_id, p_kind: kind, p_amount: Number(amount), p_on: on || null, p_note: note || '', p_payer: payer || '', ...(managerBook() ? { p_book: 'manager' } : {}) })
}
export async function undoPayment(p, id) {
  if (!sb) { const d = demo.find((x) => x.name === p.name); d.payments = d.payments.filter((x) => x.id !== id); return }
  return act('admin_pay_undo', { p_id: id })
}

/** What the owner needs in the coming days if orders come every day: each salary with its day, soonest first. */
export function comingSalaries(people, today, days = 30) {
  return people
    .filter((p) => p.set && p.active && p.salary > 0 && p.next_day <= addDays(today, days))
    .map((p) => ({ name: p.name, day: p.next_day, left: p.days_left, amount: Math.max(0, p.salary - p.salary_ahead) }))
    .sort((a, b) => a.day.localeCompare(b.day))
}

/** The day the round ends at the speed of the last 14 days; '' when that is the same as working every day. */
export function paceDay(p, today) {
  const seen = p.first_day ? Math.min(14, Math.round((new Date(today) - new Date(p.first_day)) / 86400000) + 1) : 0
  if (seen < 5 || !p.recent || p.recent >= seen) return ''
  const day = addDays(today, Math.ceil((p.days_left * seen) / p.recent))
  return day > p.next_day ? day : ''
}

/* ---------- demo ---------- */

const T = dateStr()
const worked = (n, orders) => Object.fromEntries(Array.from({ length: n }, (_, i) => [addDays(T, -i), orders + (i % 3)]))
const demo = [
  { name: 'Babu', salary: 0, per_order: 15, petrol_per_km: 4.5, cycle: 30, set: true, orders: worked(28, 5), marks: {}, payments: [{ id: 'a', kind: 'orders', amount: 1500, paid_on: addDays(T, -1), note: 'UPI', in_hisaab: true }], logins: ['six', 'Babu'] },
  { name: 'Sourav', salary: 5000, per_order: 10, cycle: 30, set: true, orders: worked(31, 2), marks: {}, payments: [], logins: ['Sourav'] },
  { name: 'XYZ', salary: 5000, per_order: 10, cycle: 30, set: true, orders: { [T]: 3 }, marks: {}, payments: [], logins: ['XYZ'] },
  { name: 'KLM', salary: 0, per_order: 0, cycle: 30, set: false, orders: {}, marks: {}, payments: [], logins: ['KLM'] },
]
function demoBoard() {
  const people = demo.map((d) => {
    const keys = [...new Set([...Object.keys(d.orders), ...Object.keys(d.marks).filter((k) => d.marks[k] != null)])].sort()
    let no = 0
    const log = keys.map((day) => { const ok = d.marks[day] ?? true; return { day, orders: d.orders[day] ?? 0, worked: ok, mark: d.marks[day] ?? null, money: (d.orders[day] ?? 0) * d.per_order, no: ok ? ++no : null } })
    const sum = (kind) => d.payments.filter((p) => p.kind === kind).reduce((s, p) => s + p.amount, 0)
    const earned = log.reduce((s, x) => s + x.money, 0), salEarned = Math.floor(no / d.cycle) * d.salary
    const todayRow = log.find((x) => x.day === T), left = d.cycle - (no % d.cycle), done = !!todayRow?.worked
    return {
      person_id: d.name, rider_id: null, name: d.name, phone: '', active: true, logins: d.logins, set: d.set, salary: d.salary, per_order: d.per_order, rate_from: log[0]?.day ?? T,
      cycle: d.cycle, count_from: null, first_day: log[0]?.day ?? null, days: no, round: Math.floor(no / d.cycle) + 1, round_days: no % d.cycle, days_left: left, today_done: done,
      recent: log.filter((x) => x.worked && x.day > addDays(T, -14)).length, next_day: addDays(T, left - (done ? 0 : 1)),
      salary_due: Math.max(0, salEarned - sum('salary')), salary_ahead: Math.max(0, sum('salary') - salEarned), salary_since: salEarned > sum('salary') ? log.find((x) => x.no === d.cycle)?.day : null,
      orders_due: Math.max(0, earned - sum('orders')), orders_ahead: Math.max(0, sum('orders') - earned), today_orders: todayRow?.orders ?? 0, today_money: todayRow?.money ?? 0,
      month_orders: log.filter((x) => x.day.slice(0, 7) === T.slice(0, 7)).reduce((s, x) => s + x.orders, 0), month_money: log.filter((x) => x.day.slice(0, 7) === T.slice(0, 7)).reduce((s, x) => s + x.money, 0),
      all_orders: log.reduce((s, x) => s + x.orders, 0), log, payments: d.payments, ...demoPetrol(d, log),
    }
  })
  return { today: T, hour: new Date().getHours(), people, payers: [{ id: 'p1', name: 'Pinku' }] }
}

// About 4.6 km an order, like Babu in December.
function demoPetrol(d, log) {
  const rate = d.petrol_per_km || 0
  const petrol_log = log.map((x) => { const km = Math.round(x.orders * 46) / 10; return { day: x.day, km, petrol: Math.round((km * rate) / 10) * 10, no_km: 0 } })
  const t = petrol_log.find((x) => x.day === T)
  const earned = petrol_log.reduce((s, x) => s + x.petrol, 0), paid = d.payments.filter((p) => p.kind === 'petrol').reduce((s, p) => s + p.amount, 0)
  const places = ['Food delight', 'Delhi Darbar', 'Grocery', 'Sunmaina fastfood']
  return {
    petrol_per_km: rate, petrol_earned: earned, petrol_paid: paid, petrol_due: Math.max(0, earned - paid), petrol_ahead: Math.max(0, paid - earned),
    today_km: t?.km ?? 0, today_petrol: t?.petrol ?? 0, month_km: 0, month_petrol: 0, petrol_log,
    today_list: rate ? Array.from({ length: d.orders[T] ?? 0 }, (_, i) => ({ no: `JF-${1300 + i}`, kind: places[i % 4] === 'Grocery' ? 'grocery' : 'food', what: places[i % 4], address: 'Near Dergaon college', km: 4.6, at: `${T}T${String(10 + i).padStart(2, '0')}:30:00+05:30` })) : [],
  }
}
