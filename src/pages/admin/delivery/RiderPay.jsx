import { useState } from 'react'
import { HandCoins, Check, ChevronDown, CalendarClock, Lock, Wallet, Bike, Fuel } from 'lucide-react'
import { lcard, lfield, lbtnDark, lbtnOutline } from '../../../components/ui.js'
import { useData } from '../../../lib/useData.js'
import { addDays, fmtClock, rupee } from '../../../lib/format.js'
import { dayShort, dayText } from '../../../lib/books.js'
import { addPayment, comingSalaries, markDay, paceDay, payBoard, setPay, undoPayment } from '../../../lib/riderPay.js'
import { NeedsUpdate } from '../food/FoodBits.jsx'
import { inPanel } from '../../../lib/manager.js'
import { DeleteButton, Field, Msg, Stat } from '../books/BooksBits.jsx'

const days = (n) => `${n} day${n === 1 ? '' : 's'}`
const orders = (n) => `${n} order${n === 1 ? '' : 's'}`
const km = (n) => `${Math.round((Number(n) || 0) * 10) / 10} km`
const hasPetrol = (p) => Number(p.petrol_per_km) > 0 || Number(p.petrol_due) > 0

// Admin → Delivery → Pay (update 138): everything about the riders' money on one page. What to pay now, the day each
// salary is due, ₹ per order, petrol by km (update 144), the days each one worked and every payment. Only the owner can open it.
export default function RiderPay() {
  const { data, error, reload } = useData(payBoard)
  if (data === null) return <NeedsUpdate n="138" what="rider pay" />
  const all = data?.people ?? []
  const people = all.filter((p) => p.set && (p.active || p.salary_due + p.orders_due + (p.petrol_due ?? 0) > 0))
    .sort((a, b) => (b.salary_due > 0) - (a.salary_due > 0) || a.next_day.localeCompare(b.next_day))
  const notSet = all.filter((p) => !p.set && p.active)
  const sum = (f) => people.reduce((s, p) => s + Number(f(p)), 0)
  const salaryDue = sum((p) => p.salary_due), ordersDue = sum((p) => p.orders_due), petrolDue = sum((p) => p.petrol_due ?? 0)
  const coming = data ? comingSalaries(people, data.today) : []

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-black"><HandCoins /> Rider pay</h1>
        <p className="flex items-center gap-1 text-sm text-neutral-500"><Lock size={13} /> Only you can see this. Riders see nothing of it.</p>
      </div>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
      {data === undefined && !error && <p className="text-sm text-neutral-500">Loading…</p>}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="To pay now" value={rupee(salaryDue + ordersDue + petrolDue)} sub={petrolDue ? `salary + per order + petrol ${rupee(petrolDue)}` : 'salary + per order'} />
            <Stat label="Salary due" value={rupee(salaryDue)} sub={salaryDue ? people.filter((p) => p.salary_due > 0).map((p) => p.name).join(', ') : 'Nobody is waiting'} />
            <Stat label="Per order due" value={rupee(ordersDue)} sub={`today ${rupee(sum((p) => p.today_money))} for ${orders(sum((p) => p.today_orders))}`} />
            <Stat label="Salary in the next 30 days" value={rupee(coming.reduce((s, c) => s + c.amount, 0))} sub="if orders come every day" />
          </div>

          {coming.length > 0 && (
            <section className={`${lcard} p-4`}>
              <h2 className="flex items-center gap-2 font-bold"><CalendarClock size={18} /> Next salaries</h2>
              <ul className="mt-2 divide-y divide-neutral-100">
                {coming.map((c) => (
                  <li key={c.name} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <span className="min-w-0"><b>{c.name}</b> <span className="text-neutral-500">· {c.left === 0 ? 'today' : `${days(c.left)} of work left`}</span></span>
                    <span className="shrink-0 font-semibold tabular-nums">{dayShort(c.day)} · {rupee(c.amount)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <ul className="space-y-3">
            {people.map((p) => <Person key={p.person_id} p={p} today={data.today} hour={data.hour ?? new Date().getHours()} payers={data.payers} done={reload} />)}
          </ul>

          {notSet.length > 0 && (
            <section className="space-y-2">
              <h2 className="font-bold">Pay not set yet</h2>
              <p className="text-sm text-neutral-500">Set it only for people you pay. Their working days and orders are counted all along.</p>
              <ul className="space-y-2">{notSet.map((p) => <NotSet key={p.person_id ?? p.rider_id} p={p} today={data.today} done={reload} />)}</ul>
            </section>
          )}
          {all.length === 0 && <p className={`${lcard} p-4 text-sm text-neutral-500`}>No riders yet.</p>}
        </>
      )}
    </div>
  )
}

function NotSet({ p, today, done }) {
  const [open, setOpen] = useState(false)
  return (
    <li className={`${lcard} p-4`}>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-bold">{p.name}</p>
          <p className="text-xs text-neutral-500">{p.days ? `${days(p.days)} worked · ${orders(p.all_orders)}` : 'No delivery yet'}</p>
        </div>
        <button type="button" className={lbtnOutline} onClick={() => setOpen(!open)}>{open ? 'Close' : 'Set pay'}</button>
      </div>
      {open && <PayForm p={p} today={today} done={done} />}
    </li>
  )
}

function Person({ p, today, hour, payers, done }) {
  const [open, setOpen] = useState('')   // '', 'pay-salary', 'pay-orders', 'set', 'more'
  const toggle = (k) => setOpen(open === k ? '' : k)
  const pace = paceDay(p, today)
  const due = Number(p.salary_due) + Number(p.orders_due) + Number(p.petrol_due ?? 0)
  const petrol = hasPetrol(p)

  return (
    <li className={`${lcard} p-4 ${p.salary_due > 0 ? 'border-2 border-amber-400' : ''}`}>
      <div className="flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-lg font-bold text-white">{p.name.slice(0, 1).toUpperCase()}</span>
        <div className="min-w-0 flex-1">
          <p className="text-lg font-black capitalize">{p.name}</p>
          <p className="text-xs text-neutral-500">
            {[p.salary > 0 && `${rupee(p.salary)} for ${p.cycle} working days`, p.per_order > 0 && `${rupee(p.per_order)} per order`, p.petrol_per_km > 0 && `petrol ${rupee(p.petrol_per_km)} per km`].filter(Boolean).join(' + ') || 'No amount set'}
            {p.logins.length > 1 && ` · logins: ${p.logins.join(', ')}`}
          </p>
        </div>
        <div className="text-right">
          <p className="text-xs text-neutral-500">To pay now</p>
          <p className={`text-xl font-black tabular-nums ${due > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>{rupee(due)}</p>
        </div>
      </div>

      {p.salary > 0 && (
        <div className="mt-4">
          <div className="flex items-end justify-between gap-2 text-sm">
            <p><b className="text-base">{p.round_days} of {p.cycle}</b> working days{p.round > 1 && <span className="text-neutral-500"> · round {p.round}</span>}</p>
            <p className="text-right font-semibold">{days(p.days_left)} left</p>
          </div>
          <div className="mt-2 grid gap-1" style={{ gridTemplateColumns: 'repeat(15, minmax(0, 1fr))' }} role="img" aria-label={`${p.round_days} of ${p.cycle} working days done`}>
            {Array.from({ length: p.cycle }, (_, i) => <span key={i} className={`h-3 rounded ${i < p.round_days ? 'bg-emerald-600' : 'bg-neutral-200'}`} />)}
          </div>
          <div className="mt-3 rounded-xl bg-neutral-50 p-3 text-sm">
            {p.salary_due > 0 && <p className="mb-1 font-bold text-amber-800">Salary {rupee(p.salary_due)} is due since {dayText(p.salary_since)}.</p>}
            <p>{p.salary_due > 0 ? 'The one after that' : 'Next salary'}: <b>{rupee(Math.max(0, p.salary - p.salary_ahead))}</b> on <b>{dayText(p.next_day)}</b>, if there is an order every day.</p>
            {pace && <p className="text-neutral-500">Worked {p.recent} of the last 14 days. At that speed: about {dayText(pace)}.</p>}
            {p.salary_ahead > 0 && <p className="text-neutral-500">{rupee(p.salary_ahead)} is already paid in advance.</p>}
          </div>
        </div>
      )}

      {petrol && <TodayHisaab p={p} hour={hour} />}

      <div className={`mt-3 grid gap-2 text-sm ${petrol ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}>
        <Box title="Today" big={p.today_orders} small={p.per_order > 0 ? rupee(p.today_money) : 'orders'} />
        <Box title="This month" big={p.month_orders} small={p.per_order > 0 ? rupee(p.month_money) : 'orders'} />
        <Box title="Per order due" big={rupee(p.orders_due)} small={p.orders_ahead > 0 ? `${rupee(p.orders_ahead)} paid extra` : p.per_order > 0 && p.rate_from ? `since ${dayShort(p.rate_from)}` : 'not set'} />
        {petrol && <Box title="Petrol due" big={rupee(p.petrol_due)} small={p.petrol_ahead > 0 ? `${rupee(p.petrol_ahead)} paid extra` : `month ${km(p.month_km)}`} />}
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {p.per_order > 0 || p.orders_due > 0 ? <button type="button" onClick={() => toggle('pay-orders')} className={p.orders_due > 0 ? lbtnDark : lbtnOutline}><Bike size={16} /> Pay orders</button> : null}
        {petrol ? <button type="button" onClick={() => toggle('pay-petrol')} className={p.petrol_due > 0 ? lbtnDark : lbtnOutline}><Fuel size={16} /> Pay petrol</button> : null}
        {p.salary > 0 || p.salary_due > 0 ? <button type="button" onClick={() => toggle('pay-salary')} className={p.salary_due > 0 ? lbtnDark : lbtnOutline}><Wallet size={16} /> {p.salary_due > 0 ? 'Pay salary' : 'Salary advance'}</button> : null}
        <button type="button" onClick={() => toggle('set')} className={lbtnOutline}>Change pay</button>
        <button type="button" onClick={() => toggle('more')} aria-expanded={open === 'more'} className={`${lbtnOutline} ml-auto`}>Days and payments <ChevronDown size={16} className={open === 'more' ? 'rotate-180' : ''} /></button>
      </div>

      {open.startsWith('pay-') && <PaidForm key={open} p={p} kind={open.slice(4)} today={today} payers={payers} done={() => { setOpen(''); done() }} />}
      {open === 'set' && <PayForm p={p} today={today} done={() => { setOpen(''); done() }} />}
      {open === 'more' && <More p={p} today={today} done={done} />}
    </li>
  )
}

function useSave(done) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  async function run(fn) {
    setBusy(true); setMsg(null)
    try { await fn(); await done() } catch (e) { setMsg({ error: e.message }) } finally { setBusy(false) }
  }
  return { busy, msg, run }
}

function PaidForm({ p, kind, today, payers, done }) {
  const due = Number(kind === 'salary' ? p.salary_due : kind === 'petrol' ? p.petrol_due : p.orders_due)
  const [f, setF] = useState({ amount: due ? String(due) : '', on: today, note: '', payer: '' })
  const { busy, msg, run } = useSave(done)
  const set = (patch) => setF({ ...f, ...patch })
  return (
    <div className="mt-3 space-y-3 rounded-xl bg-neutral-50 p-3">
      <p className="text-sm">{kind === 'salary' ? (due ? `Salary due: ${rupee(due)}` : 'An advance is taken off the next salary.') : kind === 'petrol' ? `Petrol due: ${rupee(due)}` : `Per order money due: ${rupee(due)}`}. Pay {p.name} yourself first, then write it here.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Amount paid (₹)"><input className={lfield} inputMode="decimal" value={f.amount} onChange={(e) => set({ amount: e.target.value.replace(/[^0-9.]/g, '') })} /></Field>
        <Field label="Paid on"><input type="date" className={lfield} max={today} value={f.on} onChange={(e) => set({ on: e.target.value })} /></Field>
        <Field label="Note (optional)"><input className={lfield} maxLength={200} placeholder="e.g. UPI, cash" value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>
        {/* The owner's books. A manager's salary payment goes into their own Hisaab by itself (update 150). */}
        {!inPanel() && <Field label="Also write it in Hisaab expenses?">
          <select className={lfield} value={f.payer} onChange={(e) => set({ payer: e.target.value })}>
            <option value="">No</option>
            <option value="company">Yes, paid from company balance</option>
            {payers.map((x) => <option key={x.id} value={x.id}>Yes, {x.name} paid</option>)}
          </select>
        </Field>}
      </div>
      <Msg msg={msg} />
      <button type="button" disabled={busy || !(Number(f.amount) > 0)} onClick={() => run(() => addPayment(p, { kind, ...f }))} className={`${lbtnDark} w-full`}><Check size={16} /> Save as paid</button>
    </div>
  )
}

function PayForm({ p, today, done }) {
  const [f, setF] = useState({ salary: p.set ? String(p.salary) : '', cycle: String(p.cycle), countFrom: p.count_from ?? '', perOrder: p.set ? String(p.per_order) : '', petrol: p.set ? String(p.petrol_per_km ?? 0) : '', from: p.set ? today : (p.first_day ?? today) })
  const { busy, msg, run } = useSave(done)
  const set = (patch) => setF({ ...f, ...patch })
  const num = (k) => (e) => set({ [k]: e.target.value.replace(/[^0-9.]/g, '') })
  return (
    <div className="mt-3 space-y-3 rounded-xl bg-neutral-50 p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Salary (₹)" hint="0 = no salary"><input className={lfield} inputMode="decimal" value={f.salary} onChange={num('salary')} placeholder="e.g. 5000" /></Field>
        <Field label="For how many working days?" hint="A day with at least one delivered order"><input className={lfield} inputMode="numeric" value={f.cycle} onChange={num('cycle')} /></Field>
        <Field label="Per order (₹)" hint="0 = nothing per order"><input className={lfield} inputMode="decimal" value={f.perOrder} onChange={num('perOrder')} placeholder="e.g. 10" /></Field>
        <Field label="Petrol per km (₹)" hint="0 = no petrol. The app's km is one way; 4.5 ≈ there and back"><input className={lfield} inputMode="decimal" value={f.petrol} onChange={num('petrol')} placeholder="e.g. 4.5" /></Field>
        <Field label="These amounts start from" hint="Orders before this day keep the old amount"><input type="date" className={lfield} value={f.from} onChange={(e) => set({ from: e.target.value })} /></Field>
        <Field label="Count working days from (optional)" hint={`Empty = from the first delivery${p.first_day ? ` (${dayText(p.first_day)})` : ''}`}><input type="date" className={lfield} max={today} value={f.countFrom} onChange={(e) => set({ countFrom: e.target.value })} /></Field>
      </div>
      <Msg msg={msg} />
      <button type="button" disabled={busy} onClick={() => run(() => setPay(p, f))} className={`${lbtnDark} w-full`}>Save pay</button>
    </div>
  )
}

// The last 35 days as a calendar (tap a day to correct it) and every payment.
function More({ p, today, done }) {
  const { busy, msg, run } = useSave(done)
  const [pick, setPick] = useState('')
  const by = Object.fromEntries(p.log.map((d) => [d.day, d]))
  const fuel = Object.fromEntries((p.petrol_log ?? []).map((d) => [d.day, d]))
  const dow = (new Date(`${today}T00:00:00`).getDay() + 6) % 7
  const start = addDays(today, -28 - dow)
  const cells = Array.from({ length: 29 + dow }, (_, i) => addDays(start, i))
  const sel = pick && (by[pick] ?? { day: pick, orders: 0, worked: false, mark: null, money: 0 })
  return (
    <div className="mt-3 space-y-4 rounded-xl bg-neutral-50 p-3">
      <div>
        <p className="text-sm font-bold">Days</p>
        <p className="text-xs text-neutral-500">Green = counted as a working day, with its number of orders. Tap a day to correct it.</p>
        <div className="mt-2 grid grid-cols-7 gap-1 text-center">
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <span key={i} className="text-xs font-semibold text-neutral-400">{d}</span>)}
          {cells.map((day) => {
            const d = by[day]
            const tone = d?.worked ? 'bg-emerald-600 text-white' : d ? 'bg-red-100 text-red-700' : 'bg-white text-neutral-500'
            return (
              <button key={day} type="button" onClick={() => setPick(pick === day ? '' : day)} aria-label={`${dayShort(day)}, ${orders(d?.orders ?? 0)}${d?.worked ? ', counted' : ', not counted'}`}
                className={`min-h-11 rounded-lg text-xs font-bold ${tone} ${pick === day ? 'ring-2 ring-neutral-900' : ''}`}>
                {Number(day.slice(8))}<span className="block text-[11px] font-semibold opacity-90">{d?.orders ? d.orders : d?.mark ? 'came' : '·'}</span>
              </button>
            )
          })}
        </div>
        {sel && (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-white p-2 text-sm">
            <span className="min-w-0 flex-1"><b>{dayShort(sel.day)}</b> · {orders(sel.orders)}{sel.money > 0 && ` · ${rupee(sel.money)}`}{fuel[sel.day]?.petrol > 0 && ` · ${km(fuel[sel.day].km)}, petrol ${rupee(fuel[sel.day].petrol)}`}{sel.no && ` · working day ${sel.no}`}</span>
            {sel.mark != null
              ? <button type="button" disabled={busy} onClick={() => run(() => markDay(p, sel.day, null))} className={lbtnOutline}>Back to automatic</button>
              : sel.worked
                ? <button type="button" disabled={busy} onClick={() => run(() => markDay(p, sel.day, false))} className={lbtnOutline}>Don't count this day</button>
                : <button type="button" disabled={busy} onClick={() => run(() => markDay(p, sel.day, true))} className={lbtnOutline}>Came, but no order</button>}
          </div>
        )}
        <Msg msg={msg} />
      </div>
      <div>
        <p className="text-sm font-bold">Payments</p>
        {p.payments.length === 0 && <p className="text-sm text-neutral-500">Nothing paid yet.</p>}
        <ul className="divide-y divide-neutral-200">
          {p.payments.map((x) => (
            <li key={x.id} className="flex items-center gap-3 py-2 text-sm">
              <span className="min-w-0 flex-1"><b className="tabular-nums">{rupee(x.amount)}</b> · {x.kind === 'salary' ? 'Salary' : x.kind === 'petrol' ? 'Petrol' : 'Per order'} · {dayText(x.paid_on)}{x.note && ` · ${x.note}`}{x.in_hisaab && <span className="text-neutral-500"> · in Hisaab</span>}</span>
              <DeleteButton onDelete={() => run(() => undoPayment(p, x.id))} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

// Today's orders, km and petrol, and what to give. The final hisaab is after 8 PM, when the day's work is over.
function TodayHisaab({ p, hour }) {
  const [open, setOpen] = useState(false)
  const final = hour >= 20
  const give = Number(p.today_money) + Number(p.today_petrol)
  const list = p.today_list ?? []
  const noKm = list.filter((o) => o.km == null).length
  return (
    <div className={`mt-3 rounded-xl p-3 text-sm ${final ? 'bg-emerald-50' : 'bg-neutral-50'}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 font-bold"><Fuel size={16} /> {final ? "Today's hisaab" : 'Today so far'}</p>
          <p className="text-xs text-neutral-500">{orders(p.today_orders)} · {km(p.today_km)}{final ? '' : ' · final hisaab after 8 PM'}</p>
        </div>
        <div className="text-right">
          <p className="text-xs text-neutral-500">{final ? `Give ${p.name} today` : 'So far'}</p>
          <p className={`text-xl font-black tabular-nums ${final ? 'text-emerald-700' : ''}`}>{rupee(give)}</p>
        </div>
      </div>
      <div className="mt-2 space-y-0.5 tabular-nums">
        {p.per_order > 0 && <p className="flex justify-between"><span>{p.today_orders} orders × {rupee(p.per_order)}</span><b>{rupee(p.today_money)}</b></p>}
        <p className="flex justify-between"><span>Petrol: {km(p.today_km)} × {rupee(p.petrol_per_km)}</span><b>{rupee(p.today_petrol)}</b></p>
      </div>
      {list.length > 0 && (
        <>
          <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="mt-2 flex min-h-11 items-center gap-1 text-xs font-semibold text-neutral-600">
            Where each order went <ChevronDown size={14} className={open ? 'rotate-180' : ''} />
          </button>
          {open && (
            <ul className="divide-y divide-neutral-200">
              {list.map((o) => (
                <li key={o.no} className="flex items-start gap-3 py-1.5">
                  <span className="w-16 shrink-0 whitespace-nowrap text-xs text-neutral-500 tabular-nums">{fmtClock(o.at)}</span>
                  <span className="min-w-0 flex-1"><b>{o.no}</b> · {o.what}{o.address && <span className="block truncate text-xs text-neutral-500">{o.address}</span>}</span>
                  <span className="shrink-0 font-semibold tabular-nums">{o.km == null ? '4 km?' : km(o.km)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <p className="mt-1 text-xs text-neutral-500">Petrol is an estimate from the app's km (shop to customer, there and back){noKm ? `; ${orders(noKm)} had no km and count as 4 km` : ''}. Rounded to ₹10.</p>
    </div>
  )
}

function Box({ title, big, small }) {
  return (
    <div className="rounded-xl bg-neutral-50 p-3">
      <p className="text-xs font-semibold text-neutral-500">{title}</p>
      <p className="text-lg font-black tabular-nums">{big}</p>
      <p className="text-xs text-neutral-500">{small}</p>
    </div>
  )
}
