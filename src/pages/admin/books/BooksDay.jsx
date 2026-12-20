import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { lbtnDark, lbtnOutline, lcard, lfield } from '../../../components/ui.js'
import { useData } from '../../../lib/useData.js'
import { addDays, dateStr, dayLabel, fmtClock, rupee } from '../../../lib/format.js'
import { bookDeliveries, bookEntries, bookPeople, booksOrders, dayShort, deleteEntry, saveEntry, setDelivered } from '../../../lib/books.js'
import { NeedsUpdate } from '../food/FoodBits.jsx'
import { DeleteButton, Empty, Field, Msg, PersonSelect } from './BooksBits.jsx'

const keyOf = (o) => `${o.kind}:${o.id}`

async function load(day) {
  const [orders, people, entries, deliveries] = await Promise.all([booksOrders(day), bookPeople(), bookEntries(), bookDeliveries(day, addDays(day, 5))])
  if ([orders, people, entries, deliveries].includes(null)) return null
  return { orders, people, entries, deliveries }
}

// Admin → Hisaab → Day book: one day's grocery and food orders. Tick one or more and write what they earned
// (one line for one order, or one line for several together). Who delivered is filled in by itself when the rider taps
// Delivered (update 136); it can be changed by hand.
export default function BooksDay() {
  const [day, setDay] = useState(dateStr())
  const { data, error, reload } = useData(() => load(day), [day])
  const [picked, setPicked] = useState(() => new Set())
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [profit, setProfit] = useState({ amount: '', note: '' })
  const [rider, setRider] = useState('')

  const go = (d) => {
    setDay(d)
    setPicked(new Set())
    setMsg(null)
  }
  if (data === null) return <NeedsUpdate n="090" what="the Day book" />

  const orders = data?.orders ?? []
  const people = data?.people ?? []
  const profits = (data?.entries ?? []).filter((e) => e.kind === 'profit' && e.entry_date === day)
  const profitOf = {}
  for (const e of profits) for (const o of e.orders ?? []) profitOf[`${o.kind}:${o.id}`] = e
  const tickOf = Object.fromEntries((data?.deliveries ?? []).map((d) => [`${d.order_kind}:${d.order_id}`, d]))
  const riderOf = Object.fromEntries(orders.filter((o) => tickOf[keyOf(o)]).map((o) => [keyOf(o), tickOf[keyOf(o)].person_id]))
  const perBoy = {}
  for (const id of Object.values(riderOf)) perBoy[id] = (perBoy[id] ?? 0) + 1
  const nameOf = (id) => people.find((p) => p.id === id)?.name ?? ''
  const chosen = orders.filter((o) => picked.has(keyOf(o)))
  const dayProfit = profits.reduce((s, e) => s + Number(e.amount), 0)
  const delivered = new Set(Object.values(riderOf)).size
  const hasDeliveryBoys = people.some((p) => p.active)

  const toggle = (o) => {
    const next = new Set(picked)
    if (next.has(keyOf(o))) next.delete(keyOf(o))
    else next.add(keyOf(o))
    setPicked(next)
    setMsg(null)
  }
  const all = orders.length > 0 && chosen.length === orders.length

  async function run(fn, ok) {
    setBusy(true)
    setMsg(null)
    try {
      await fn()
      setMsg({ ok })
      reload()
    } catch (err) {
      setMsg({ error: err.message })
    } finally {
      setBusy(false)
    }
  }

  const writeProfit = () => run(async () => {
    await saveEntry({ kind: 'profit', entry_date: day, amount: profit.amount, note: profit.note, orders: chosen })
    setProfit({ amount: '', note: '' })
    setPicked(new Set())
  }, chosen.length ? `Profit written for ${chosen.length} order${chosen.length === 1 ? '' : 's'}.` : 'Profit written for the day.')

  const tickRider = (list, personId) => run(async () => {
    await setDelivered(list, personId)
    if (list === chosen) setPicked(new Set())
  }, personId ? `${nameOf(personId)} ticked for ${list.length} order${list.length === 1 ? '' : 's'}.` : 'Delivery boy cleared.')

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Day book</h1>
        <p className="text-sm text-neutral-500">Tick orders, write what they earned. Who delivered fills in by itself.</p>
      </div>

      <div className={`${lcard} flex items-center gap-2 p-2`}>
        <button type="button" aria-label="Day before" onClick={() => go(addDays(day, -1))} className={`${lbtnOutline} min-h-10 w-10 px-0`}><ChevronLeft size={18} /></button>
        <input type="date" className={`${lfield} flex-1 text-center font-semibold`} value={day} max={dateStr()} onChange={(e) => e.target.value && go(e.target.value)} />
        <button type="button" aria-label="Next day" disabled={day >= dateStr()} onClick={() => go(addDays(day, 1))} className={`${lbtnOutline} min-h-10 w-10 px-0`}><ChevronRight size={18} /></button>
      </div>
      <p className="-mt-2 text-center text-xs text-neutral-500">{dayLabel(day)} · {dayShort(day)}</p>

      <div className="grid grid-cols-3 gap-2 text-center">
        <Small label="Orders" value={orders.length} />
        <Small label="Profit written" value={rupee(dayProfit)} />
        <Small label="Delivery boys" value={delivered} />
      </div>

      {delivered > 0 && (
        <div className={`${lcard} flex flex-wrap gap-2 p-3 text-sm`}>
          {Object.entries(perBoy).sort((a, b) => b[1] - a[1]).map(([id, n]) => <span key={id} className="rounded-full bg-sky-100 px-3 py-1 font-semibold text-sky-900">{nameOf(id) || 'Delivery boy'} · {n} order{n === 1 ? '' : 's'}</span>)}
        </div>
      )}

      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
      {!data && !error && <p className="text-sm text-neutral-500">Loading…</p>}

      {data && (orders.length ? (
        <section className={`${lcard} overflow-hidden`}>
          <label className="flex items-center gap-3 border-b border-neutral-100 px-4 py-3 text-sm font-semibold">
            <input type="checkbox" className="h-5 w-5 accent-neutral-900" checked={all} onChange={() => setPicked(all ? new Set() : new Set(orders.map(keyOf)))} />
            {all ? 'All ticked' : 'Tick all'} <span className="font-normal text-neutral-500">({chosen.length} of {orders.length})</span>
          </label>
          <ul className="divide-y divide-neutral-100">
            {orders.map((o) => {
              const p = profitOf[keyOf(o)]
              const r = riderOf[keyOf(o)]
              return (
                <li key={keyOf(o)} className={`flex gap-3 px-4 py-3 ${picked.has(keyOf(o)) ? 'bg-amber-50' : ''}`}>
                  <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-neutral-900" checked={picked.has(keyOf(o))} onChange={() => toggle(o)} aria-label={`Tick ${o.number}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-bold">{o.number}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${o.kind === 'food' ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-800'}`}>{o.kind === 'food' ? 'Food' : 'Grocery'}</span>
                      <span className="text-xs text-neutral-500">{fmtClock(o.created_at)} · {o.name}</span>
                    </div>
                    <p className="mt-0.5 text-sm">
                      Bill {rupee(o.total)}
                      {o.kind === 'food' && o.menu_total != null && <span className="text-xs text-neutral-500"> · {o.restaurant || 'Restaurant'} gets {rupee(Number(o.restaurant_bill ?? o.menu_total))}, left {rupee(Number(o.total) - Number(o.restaurant_bill ?? o.menu_total))}</span>}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                      {p ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800">Profit {rupee(p.amount)}{(p.orders?.length ?? 0) > 1 ? ` (with ${p.orders.length - 1} more)` : ''}</span>
                        : <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-neutral-500">No profit written</span>}
                      {r ? <span className="rounded-full bg-sky-100 px-2 py-0.5 font-semibold text-sky-800">🛵 {nameOf(r) || 'Delivery boy'}{tickOf[keyOf(o)].by_hand === false ? '' : ' · by hand'}</span>
                        : hasDeliveryBoys && <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-neutral-500">{['completed', 'delivered'].includes(o.status) ? 'No name yet' : 'Not delivered yet'}</span>}
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      ) : <Empty>No orders on this day.</Empty>)}

      {data && (
        <section className={`${lcard} space-y-3 p-4`}>
          <h2 className="font-bold">{chosen.length ? `Profit for ${chosen.length} ticked order${chosen.length === 1 ? '' : 's'}` : 'Profit for the day'}</h2>
          <p className="-mt-2 text-xs text-neutral-500">
            {chosen.length ? chosen.map((o) => o.number).join(', ') : 'No order ticked: this line is for the whole day (or tick orders above).'}
          </p>
          <div className="grid grid-cols-[1fr_2fr] gap-2">
            <Field label="Profit ₹"><input inputMode="decimal" className={lfield} value={profit.amount} onChange={(e) => setProfit({ ...profit, amount: e.target.value.replace(/[^\d.]/g, '') })} placeholder="0" /></Field>
            <Field label="Note (optional)"><input className={lfield} maxLength={500} value={profit.note} onChange={(e) => setProfit({ ...profit, note: e.target.value })} placeholder="e.g. after rider pay" /></Field>
          </div>
          <button type="button" disabled={busy || !profit.amount} onClick={writeProfit} className={`${lbtnDark} w-full`}>Write profit</button>
        </section>
      )}

      {data && orders.length > 0 && (
        <section className={`${lcard} space-y-3 p-4`}>
          <h2 className="font-bold">Change who delivered, by hand</h2>
          <p className="text-xs text-neutral-500">Only when the name above is wrong. Tick the orders first; your choice stays.</p>
          {hasDeliveryBoys ? (
            <>
              <PersonSelect people={people} value={rider} onChange={setRider} placeholder="Pick the delivery boy" />
              <button type="button" disabled={busy || !rider || !chosen.length} onClick={() => tickRider(chosen, rider)} className={`${lbtnDark} w-full`}>{chosen.length ? `Save for ${chosen.length} ticked order${chosen.length === 1 ? '' : 's'}` : 'Tick orders above first'}</button>
              <button type="button" disabled={busy || !chosen.length} onClick={() => tickRider(chosen, null)} className="text-xs font-semibold text-neutral-500 disabled:opacity-40">Clear the delivery boy of the ticked orders</button>
            </>
          ) : <p className="text-sm text-neutral-500">Add a delivery boy in Hisaab → People first.</p>}
        </section>
      )}

      <Msg msg={msg} />

      {profits.length > 0 && (
        <section className={`${lcard} p-4`}>
          <h2 className="font-bold">Profit lines on this day</h2>
          <ul className="mt-2 divide-y divide-neutral-100">
            {profits.map((e) => (
              <li key={e.id} className="flex items-start gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold tabular-nums">{rupee(e.amount)}</p>
                  <p className="text-xs text-neutral-500">{(e.orders ?? []).length ? (e.orders ?? []).map((o) => o.number).join(', ') : 'The whole day'}{e.note && ` · ${e.note}`}</p>
                </div>
                <DeleteButton onDelete={() => run(() => deleteEntry(e.id), 'Profit line deleted.')} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function Small({ label, value }) {
  return (
    <div className={`${lcard} px-2 py-3`}>
      <p className="text-lg font-bold tabular-nums">{value}</p>
      <p className="text-[11px] text-neutral-500">{label}</p>
    </div>
  )
}
