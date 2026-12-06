// Hisaab (update 090), the owner's money book, all written by hand: profit per order or for several orders,
// expenses (what, why, which kind, who paid), money people put into the company, the company balance, and which
// delivery boy took which order. Owner only (the database checks it too). Demo mode keeps it in this tab.
import { supabase as sb } from './supabase.js'
import { addDays, dateStr } from './format.js'

const check = ({ data, error }) => {
  if (error) throw new Error(error.message || 'Something went wrong. Please try again.')
  return data
}
const missing = (e) => /does not exist|Could not find|schema cache|PGRST20[0-9]|42P01/i.test(String(e?.message ?? e))

export const ROLES = [['partner', 'Partner'], ['delivery', 'Delivery boy'], ['other', 'Other']]
export const roleLabel = (r) => ROLES.find(([k]) => k === r)?.[1] ?? 'Other'

// Kinds of expense (the owner can also type their own).
export const CATEGORIES = [
  'Database / Supabase', 'WhatsApp / SMS OTP', 'Website / Domain', 'App Store / Play Store', 'Petrol / Delivery',
  'Delivery boy pay', 'Bags / Packing', 'Stock purchase', 'Posters / Marketing', 'Rent / Shop', 'Electricity / Internet', 'Other',
]

// A profit written on the Balance page (category = this) also adds to the company balance. Profit written in the
// Day book doesn't.
export const TO_BALANCE = 'Company balance'

export const KIND_LABEL = {
  profit: 'Profit', expense: 'Expense', money_in: 'Money put in', balance_set: 'Balance written', balance_out: 'Taken out',
}

/* ---------- demo (no database) ---------- */

const today = dateStr()
const demo = {
  people: [
    { id: 'p1', name: 'Pinku', role: 'partner', phone: '', note: '', active: true, created_at: '2026-11-01T10:00:00Z' },
    { id: 'p2', name: 'Babu', role: 'delivery', phone: '9876500001', note: '', active: true, created_at: '2026-11-01T10:00:00Z' },
  ],
  entries: [
    { id: 'e1', kind: 'balance_set', entry_date: addDays(today, -20), amount: 15000, title: '', note: 'Counted the cash and the bank', category: '', person_id: null, from_company: false, orders: [], created_at: '2026-11-10T10:00:00Z' },
    { id: 'e2', kind: 'expense', entry_date: addDays(today, -6), amount: 2100, title: 'Supabase Pro', note: 'Database for this month', category: 'Database / Supabase', person_id: 'p1', from_company: false, orders: [], created_at: '2026-11-24T10:00:00Z' },
    { id: 'e3', kind: 'expense', entry_date: addDays(today, -2), amount: 350, title: 'WhatsApp OTP', note: 'Login messages', category: 'WhatsApp / SMS OTP', person_id: null, from_company: true, orders: [], created_at: '2026-11-28T10:00:00Z' },
    { id: 'e4', kind: 'profit', entry_date: addDays(today, -1), amount: 180, title: '', note: '3 orders', category: '', person_id: null, from_company: false, orders: [], created_at: '2026-11-29T10:00:00Z' },
  ],
  deliveries: [],
  notes: [
    { id: 'n1', note_date: addDays(today, -1), body: 'Took from the company bank account (not the cash balance) for petrol. Will give back the change.', person_id: 'p2', amount: 500, direction: 'took', settled: false, created_at: '2026-11-29T12:00:00Z', updated_at: '2026-11-29T12:00:00Z' },
    { id: 'n2', note_date: addDays(today, -3), body: 'Shop owner said rent goes up from January.', person_id: null, amount: null, direction: 'note', settled: false, created_at: '2026-11-27T12:00:00Z', updated_at: '2026-11-27T12:00:00Z' },
  ],
  orders: [
    { kind: 'grocery', id: 'g1', number: 'DG-1101', name: 'Asha', total: 540, status: 'completed', created_at: `${today}T05:10:00Z`, day: today },
    { kind: 'grocery', id: 'g2', number: 'DG-1102', name: 'Ravi', total: 312, status: 'confirmed', created_at: `${today}T07:40:00Z`, day: today },
    { kind: 'food', id: 'f1', number: 'JF-1021', name: 'Mina', total: 236, menu_total: 170, restaurant: 'Food delight', status: 'delivered', created_at: `${today}T08:05:00Z`, day: today },
    { kind: 'grocery', id: 'g3', number: 'DG-1100', name: 'Asha', total: 410, status: 'completed', created_at: `${addDays(today, -1)}T06:00:00Z`, day: addDays(today, -1) },
  ],
}
let seq = 100
const newId = () => `d${++seq}`

/* ---------- reading ---------- */

/** Everyone in the book. Null before update 090. */
export async function bookPeople() {
  if (!sb) return demo.people.map((p) => ({ ...p }))
  const { data, error } = await sb.from('book_people').select('*').order('created_at')
  if (error) {
    if (missing(error)) return null
    throw new Error(error.message)
  }
  return data
}

/** Every line of the book, oldest first (a few thousand at most, read in pages of 1000). */
export async function bookEntries() {
  if (!sb) return demo.entries.map((e) => ({ ...e }))
  const all = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('book_entries').select('*').order('entry_date').order('created_at').range(from, from + 999)
    if (error) {
      if (missing(error)) return null
      throw new Error(error.message)
    }
    all.push(...data)
    if (data.length < 1000) return all
  }
}

/** Who delivered which order, for these days (from–to, India dates). */
export async function bookDeliveries(from, to = from) {
  if (!sb) return demo.deliveries.filter((d) => d.day >= from && d.day <= to).map((d) => ({ ...d }))
  const all = []
  for (let i = 0; ; i += 1000) {
    const { data, error } = await sb.from('book_deliveries').select('*').gte('day', from).lte('day', to).order('day').range(i, i + 999)
    if (error) {
      if (missing(error)) return null
      throw new Error(error.message)
    }
    all.push(...data)
    if (data.length < 1000) return all
  }
}

/** The grocery and food orders of these days (not cancelled), oldest first. */
export async function booksOrders(from, to = from) {
  if (!sb) return demo.orders.filter((o) => o.day >= from && o.day <= to)
  const { data, error } = await sb.rpc('books_orders', { p_from: from, p_to: to })
  if (error) {
    if (missing(error)) return null
    throw new Error(error.message)
  }
  return data ?? []
}

/* ---------- writing ---------- */

export async function savePerson(p) {
  const row = {
    name: String(p.name ?? '').trim().slice(0, 60),
    role: ROLES.some(([k]) => k === p.role) ? p.role : 'other',
    phone: String(p.phone ?? '').replace(/[^\d+ ]/g, '').slice(0, 20),
    note: String(p.note ?? '').trim().slice(0, 200),
    active: p.active !== false,
  }
  if (!row.name) throw new Error('Write the name.')
  if (!sb) {
    if (p.id) Object.assign(demo.people.find((x) => x.id === p.id), row)
    else demo.people.push({ ...row, id: newId(), created_at: new Date().toISOString() })
    return
  }
  if (p.id) check(await sb.from('book_people').update(row).eq('id', p.id))
  else check(await sb.from('book_people').insert(row))
}

export async function deletePerson(id) {
  if (!sb) {
    if (demo.entries.some((e) => e.person_id === id)) throw new Error('This person has lines in the book. Switch them off instead.')
    demo.people = demo.people.filter((p) => p.id !== id)
    demo.deliveries = demo.deliveries.filter((d) => d.person_id !== id)
    return
  }
  const { error } = await sb.from('book_people').delete().eq('id', id)
  if (error) throw new Error(/foreign key/i.test(error.message) ? 'This person has lines in the book. Switch them off instead.' : error.message)
}

/** One line: { id?, kind, entry_date, amount, title, note, category, person_id, from_company, orders }. */
export async function saveEntry(e) {
  const amount = Math.round(Number(e.amount) * 100) / 100
  if (!(amount >= 0) || !String(e.amount ?? '').trim()) throw new Error('Write the amount.')
  if (amount > 100000000) throw new Error('That amount is too big.')
  if (!e.entry_date) throw new Error('Pick the date.')
  const row = {
    kind: e.kind,
    entry_date: e.entry_date,
    amount,
    title: String(e.title ?? '').trim().slice(0, 120),
    note: String(e.note ?? '').trim().slice(0, 500),
    category: String(e.category ?? '').trim().slice(0, 40),
    person_id: e.person_id || null,
    from_company: e.kind === 'expense' && !!e.from_company,
    orders: (e.orders ?? []).map((o) => ({ kind: o.kind, id: o.id, number: o.number })),
  }
  if (row.kind === 'expense') {
    if (!row.title) throw new Error('Write what the money was spent on.')
    if (row.from_company) row.person_id = null
    else if (!row.person_id) throw new Error('Pick who paid (a person, or the company balance).')
  }
  if (row.kind === 'money_in' && !row.person_id) throw new Error('Pick who put the money in.')
  if (!['expense', 'money_in'].includes(row.kind)) row.person_id = row.kind === 'balance_out' ? row.person_id : null
  if (!sb) {
    if (e.id) Object.assign(demo.entries.find((x) => x.id === e.id), row)
    else demo.entries.push({ ...row, id: newId(), created_at: new Date().toISOString() })
    demo.entries.sort((a, b) => (a.entry_date === b.entry_date ? a.created_at.localeCompare(b.created_at) : a.entry_date.localeCompare(b.entry_date)))
    return
  }
  if (e.id) check(await sb.from('book_entries').update(row).eq('id', e.id))
  else check(await sb.from('book_entries').insert(row))
}

export async function deleteEntry(id) {
  if (!sb) {
    demo.entries = demo.entries.filter((e) => e.id !== id)
    return
  }
  check(await sb.from('book_entries').delete().eq('id', id))
}

/* ---------- notes (update 097) ---------- */

export const DIRECTIONS = [['took', 'Took'], ['gave', 'Gave'], ['note', 'Just a note']]

/** Every note, newest first. Null before update 097. */
export async function bookNotes() {
  if (!sb) return [...demo.notes].sort((a, b) => b.note_date.localeCompare(a.note_date) || b.created_at.localeCompare(a.created_at)).map((n) => ({ ...n }))
  const all = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('book_notes').select('*').order('note_date', { ascending: false }).order('created_at', { ascending: false }).range(from, from + 999)
    if (error) {
      if (missing(error)) return null
      throw new Error(error.message)
    }
    all.push(...data)
    if (data.length < 1000) return all
  }
}

export async function saveNote(n) {
  const direction = DIRECTIONS.some(([k]) => k === n.direction) ? n.direction : 'note'
  const amount = direction === 'note' ? null : Math.round(Number(n.amount) * 100) / 100
  const row = {
    note_date: n.note_date || dateStr(),
    body: String(n.body ?? '').trim().slice(0, 2000),
    person_id: n.person_id || null,
    amount,
    direction,
    settled: !!n.settled,
    updated_at: new Date().toISOString(),
  }
  if (!row.body) throw new Error('Write the note.')
  if (direction !== 'note' && !(amount > 0)) throw new Error('Write the amount, or pick "Just a note".')
  if (!sb) {
    if (n.id) Object.assign(demo.notes.find((x) => x.id === n.id), row)
    else demo.notes.push({ ...row, id: newId(), created_at: row.updated_at })
    return
  }
  if (n.id) check(await sb.from('book_notes').update(row).eq('id', n.id))
  else check(await sb.from('book_notes').insert(row))
}

export async function setNoteSettled(id, settled) {
  if (!sb) {
    Object.assign(demo.notes.find((x) => x.id === id), { settled })
    return
  }
  check(await sb.from('book_notes').update({ settled, updated_at: new Date().toISOString() }).eq('id', id))
}

export async function deleteNote(id) {
  if (!sb) {
    demo.notes = demo.notes.filter((n) => n.id !== id)
    return
  }
  check(await sb.from('book_notes').delete().eq('id', id))
}

/** Per person: what they took and gave in notes not yet settled. */
export function notesByPerson(notes, people) {
  const map = new Map()
  for (const n of notes) {
    if (!n.person_id || n.settled || n.direction === 'note') continue
    const r = map.get(n.person_id) ?? { person: people.find((p) => p.id === n.person_id), took: 0, gave: 0 }
    r[n.direction] += Number(n.amount) || 0
    map.set(n.person_id, r)
  }
  return [...map.values()].filter((r) => r.person).sort((a, b) => (b.took + b.gave) - (a.took + a.gave))
}

/** Ticks (or clears, with no personId) the delivery boy of these orders. */
export async function setDelivered(orders, personId) {
  if (!orders.length) return
  if (!sb) {
    for (const o of orders) {
      demo.deliveries = demo.deliveries.filter((d) => !(d.order_kind === o.kind && d.order_id === o.id))
      if (personId) demo.deliveries.push({ order_kind: o.kind, order_id: o.id, order_number: o.number, day: o.day, person_id: personId, created_at: new Date().toISOString() })
    }
    return
  }
  if (!personId) {
    for (const kind of ['grocery', 'food']) {
      const ids = orders.filter((o) => o.kind === kind).map((o) => o.id)
      if (ids.length) check(await sb.from('book_deliveries').delete().eq('order_kind', kind).in('order_id', ids))
    }
    return
  }
  const rows = orders.map((o) => ({ order_kind: o.kind, order_id: o.id, order_number: o.number, day: o.day, person_id: personId }))
  check(await sb.from('book_deliveries').upsert(rows, { onConflict: 'order_kind,order_id' }))
}

/* ---------- adding up ---------- */

/** Periods for the chips. */
export function periodRange(key, custom = {}) {
  const t = dateStr()
  if (key === 'today') return { from: t, to: t }
  if (key === 'yesterday') return { from: addDays(t, -1), to: addDays(t, -1) }
  if (key === '7d') return { from: addDays(t, -6), to: t }
  if (key === 'month') return { from: `${t.slice(0, 7)}-01`, to: t }
  if (key === 'lastmonth') {
    const first = `${t.slice(0, 7)}-01`
    const end = addDays(first, -1)
    return { from: `${end.slice(0, 7)}-01`, to: end }
  }
  if (key === 'custom') return { from: custom.from || t, to: custom.to || custom.from || t }
  return { from: '2000-01-01', to: '2999-12-31' }
}

export const inRange = (day, r) => day >= r.from && day <= r.to

/**
 * The company balance over time: every balance_set starts the count again; money put in adds; money taken
 * out and expenses paid from the company take off. Profit is not added (the owner adds money in by hand).
 * Returns { now, lines: [{ entry, change, after }] } oldest first; `now` is null before any balance is written.
 */
export function balanceBook(entries) {
  let bal = null
  const lines = []
  for (const e of entries) {
    const amt = Number(e.amount)
    let change = null
    if (e.kind === 'balance_set') {
      change = bal == null ? amt : amt - bal
      bal = amt
    } else if (e.kind === 'money_in' || (e.kind === 'profit' && e.category === TO_BALANCE)) change = amt
    else if (e.kind === 'balance_out' || (e.kind === 'expense' && e.from_company)) change = -amt
    if (change == null) continue
    if (e.kind !== 'balance_set') bal = (bal ?? 0) + change
    lines.push({ entry: e, change, after: bal })
  }
  return { now: bal, lines }
}

/** Totals for a period: profit, expenses, by kind, by person, delivery boys. */
export function summary(entries, deliveries, people, range) {
  const inside = entries.filter((e) => inRange(e.entry_date, range))
  const sum = (list) => list.reduce((s, e) => s + Number(e.amount), 0)
  const profits = inside.filter((e) => e.kind === 'profit')
  const expenses = inside.filter((e) => e.kind === 'expense')
  const byCategory = {}
  for (const e of expenses) byCategory[e.category || 'Other'] = (byCategory[e.category || 'Other'] ?? 0) + Number(e.amount)
  const byPerson = people.map((p) => {
    const paid = expenses.filter((e) => e.person_id === p.id)
    const putIn = inside.filter((e) => e.kind === 'money_in' && e.person_id === p.id)
    const dels = (deliveries ?? []).filter((d) => d.person_id === p.id && inRange(d.day, range))
    return {
      person: p, paid: sum(paid), paidCount: paid.length, putIn: sum(putIn), putInCount: putIn.length,
      orders: dels.length, days: new Set(dels.map((d) => d.day)).size, lastDay: dels.map((d) => d.day).sort().at(-1) ?? null,
    }
  })
  const fromCompany = expenses.filter((e) => e.from_company)
  return {
    profit: sum(profits), profitLines: profits.length,
    profitOrders: profits.reduce((s, e) => s + (e.orders?.length ?? 0), 0),
    expenses: sum(expenses), expenseLines: expenses.length,
    fromCompany: sum(fromCompany),
    byCategory: Object.entries(byCategory).sort((a, b) => b[1] - a[1]),
    byPerson,
  }
}

/** "30 Nov 2026" */
export const dayText = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
/** "Mon, 30 Nov" */
export const dayShort = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })

/** A CSV of the book lines in a period (Excel / Google Sheets). */
export function entriesCSV(entries, people) {
  const name = (id) => people.find((p) => p.id === id)?.name ?? ''
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const head = ['Date', 'Type', 'Amount', 'What', 'Why / note', 'Kind', 'Paid by / person', 'Orders']
  const rows = entries.map((e) => [
    e.entry_date, KIND_LABEL[e.kind] ?? e.kind, e.amount, e.title, e.note, e.category,
    e.kind === 'expense' && e.from_company ? 'Company balance' : name(e.person_id), (e.orders ?? []).map((o) => o.number).join(' '),
  ])
  return [head, ...rows].map((r) => r.map(esc).join(',')).join('\n')
}

/* ---------- bills and renewals (update 109) ---------- */

export const CYCLES = [['monthly', 'Every month'], ['yearly', 'Every year'], ['top_up', 'Top up when low'], ['one_time', 'One time']]
export const cycleLabel = (c) => CYCLES.find(([k]) => k === c)?.[1] ?? c

const demoBills = [
  { id: 'b1', name: 'Supabase Pro', what: 'Database, logins, photos, app backend', amount: 25, currency: 'USD', cycle: 'monthly', last_paid: '2026-12-03', next_due: '2027-01-03', account: 'Supabase (your login)', how_to_pay: 'supabase.com → Organization → Billing', note: '', active: true, sort: 1 },
  { id: 'b2', name: 'jholzo.com domain', what: 'Website address', amount: null, currency: 'INR', cycle: 'yearly', last_paid: '2026-10-31', next_due: '2027-10-30', account: "Hostinger (Bittu's login)", how_to_pay: 'Hostinger → Domains → Renew', note: '', active: true, sort: 2 },
  { id: 'b3', name: 'Apple Developer Program', what: 'iPhone app', amount: 99, currency: 'USD', cycle: 'yearly', last_paid: null, next_due: null, account: 'Apple ID', how_to_pay: 'developer.apple.com → Membership', note: 'Write the date from Membership details.', active: true, sort: 3 },
  { id: 'b4', name: 'MSG91 SMS credits', what: 'OTP SMS', amount: null, currency: 'INR', cycle: 'top_up', last_paid: null, next_due: null, account: 'MSG91', how_to_pay: 'msg91.com → Wallet', note: '', active: true, sort: 5 },
]

/** Every bill, the next one to pay first; null before update 109. */
export async function bookBills() {
  if (!sb) return demoBills.map((b) => ({ ...b }))
  const { data, error } = await sb.from('renewals').select('*').order('sort').order('name')
  if (error) {
    if (missing(error)) return null
    throw new Error(error.message)
  }
  return data ?? []
}

export async function saveBill(b) {
  const row = {
    name: b.name.trim(), what: (b.what ?? '').trim(), amount: b.amount === '' || b.amount == null ? null : Number(b.amount),
    currency: b.currency || 'INR', cycle: b.cycle || 'yearly', last_paid: b.last_paid || null, next_due: b.next_due || null,
    account: (b.account ?? '').trim(), how_to_pay: (b.how_to_pay ?? '').trim(), note: (b.note ?? '').trim(),
    active: b.active !== false, updated_at: new Date().toISOString(),
  }
  if (!row.name) throw new Error('Write what it is.')
  if (!sb) {
    if (b.id) Object.assign(demoBills.find((x) => x.id === b.id), row)
    else demoBills.push({ ...row, id: newId(), sort: 99 })
    return
  }
  if (b.id) check(await sb.from('renewals').update(row).eq('id', b.id))
  else check(await sb.from('renewals').insert({ ...row, sort: 99 }))
}

export async function deleteBill(id) {
  if (!sb) {
    const i = demoBills.findIndex((x) => x.id === id)
    if (i >= 0) demoBills.splice(i, 1)
    return
  }
  check(await sb.from('renewals').delete().eq('id', id))
}

/** Paid today: the next date moves one month / one year on. */
export async function billPaid(b, amount) {
  if (!sb) {
    const x = demoBills.find((y) => y.id === b.id)
    const from = x.next_due || dateStr()
    x.last_paid = dateStr()
    if (amount !== '' && amount != null) x.amount = Number(amount)
    if (x.cycle === 'monthly' || x.cycle === 'yearly') {
      const d = new Date(`${from}T00:00:00`)
      if (x.cycle === 'monthly') d.setMonth(d.getMonth() + 1)
      else d.setFullYear(d.getFullYear() + 1)
      x.next_due = dateStr(d)
    }
    return
  }
  check(await sb.rpc('renewal_paid', { p_id: b.id, p_amount: amount === '' || amount == null ? null : Number(amount) }))
}

/** Days from today (India) to the date; negative when it has passed. */
export function daysLeft(date) {
  if (!date) return null
  const today = new Date(`${dateStr()}T00:00:00`)
  return Math.round((new Date(`${date}T00:00:00`) - today) / 86400000)
}

/* ---------- deliveries report (update 112) ---------- */

const demoDeliveries = () => {
  const t = dateStr()
  const rows = []
  const people = [['p:babu', 'Babu'], ['p:sourav', 'Sourav']]
  for (let d = 0; d < 14; d++) {
    const day = addDays(t, -d)
    const [key, who] = d % 5 === 3 ? people[1] : people[0]
    for (let k = 0; k < 1 + (d % 3); k++) {
      rows.push({ kind: k % 2 ? 'food' : 'grocery', number: `${k % 2 ? 'JF' : 'DG'}-${2000 + d * 3 + k}`, day, at: `${day}T${String(9 + k * 3).padStart(2, '0')}:15:00+05:30`,
        total: 250 + k * 90, payment: k % 2 ? 'upi' : 'cash', cash: k % 2 ? 0 : 250 + k * 90, who_key: key, who, login: who, by_hand: d > 1 })
    }
  }
  return rows
}

/** Every delivered order of these India dates with who delivered it; null before update 112. */
export async function adminDeliveries(from, to) {
  if (!sb) return demoDeliveries().filter((r) => r.day >= from && r.day <= to)
  const { data, error } = await sb.rpc('admin_deliveries', { p_from: from, p_to: to })
  if (error) {
    if (missing(error)) return null
    throw new Error(error.message)
  }
  return data ?? []
}

/** Team logins and the Hisaab person each is linked to. */
export async function riderLinks() {
  if (!sb) return [{ rider_id: 'r1', name: 'Babu', role: 'rider', active: true, person_id: 'p1' }, { rider_id: 'r2', name: 'Sourav', role: 'rider', active: true, person_id: null }]
  const { data, error } = await sb.rpc('admin_rider_links')
  if (error) {
    if (missing(error)) return null
    throw new Error(error.message)
  }
  return data ?? []
}

/** Links a login to a Hisaab person (null unlinks); returns how many earlier deliveries were ticked. */
export async function linkRider(personId, riderId) {
  if (!sb) return 0
  return check(await sb.rpc('book_link_rider', { p_person: personId, p_rider: riderId })) ?? 0
}
