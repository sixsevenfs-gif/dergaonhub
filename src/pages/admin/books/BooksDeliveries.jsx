import { useMemo, useState } from 'react'
import { Bike, ChevronDown, Link2 } from 'lucide-react'
import { lcard, lfield } from '../../../components/ui.js'
import { useData } from '../../../lib/useData.js'
import { addDays, dateStr, rupee } from '../../../lib/format.js'
import { adminDeliveries, bookPeople, dayText, linkRider, riderLinks } from '../../../lib/books.js'
import { NeedsUpdate } from '../food/FoodBits.jsx'
import { Empty, Msg } from './BooksBits.jsx'

const START = '2026-11-01'
function monthStart(d) { return `${d.slice(0, 8)}01` }
function presets() {
  const t = dateStr()
  const lastMonthEnd = addDays(monthStart(t), -1)
  const day = new Date(`${t}T00:00:00`).getDay() || 7
  return [
    ['today', 'Today', t, t],
    ['yesterday', 'Yesterday', addDays(t, -1), addDays(t, -1)],
    ['week', 'This week', addDays(t, 1 - day), t],
    ['month', 'This month', monthStart(t), t],
    ['last', 'Last month', monthStart(lastMonthEnd), lastMonthEnd],
    ['all', 'All time', START, t],
  ]
}
const time = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })

// Admin → Hisaab → Deliveries (update 112): who delivered which order, days worked, orders and cash, for any dates.
export default function BooksDeliveries() {
  const p = presets()
  const [range, setRange] = useState({ key: 'month', from: p[3][2], to: p[3][3] })
  const { data: rows } = useData(() => adminDeliveries(range.from, range.to), [range.from, range.to])
  const [open, setOpen] = useState('')

  const people = useMemo(() => {
    const by = {}
    for (const r of rows ?? []) {
      const x = (by[r.who_key] ??= { key: r.who_key, who: r.who, orders: 0, grocery: 0, food: 0, cash: 0, total: 0, days: {}, last: null })
      x.orders++
      x[r.kind]++
      x.cash += Number(r.cash) || 0
      x.total += Number(r.total) || 0
      ;(x.days[r.day] ??= []).push(r)
      if (!x.last || r.day > x.last) x.last = r.day
    }
    return Object.values(by).sort((a, b) => Object.keys(b.days).length - Object.keys(a.days).length || b.orders - a.orders)
  }, [rows])
  if (rows === null) return <NeedsUpdate n="112" what="the deliveries report" />
  const totals = { orders: (rows ?? []).length, cash: (rows ?? []).reduce((s, r) => s + (Number(r.cash) || 0), 0) }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-black"><Bike size={24} /> Deliveries</h1>
        <p className="text-sm text-neutral-600">Who delivered which order, from each person's own login. A day is midnight to midnight (India).</p>
      </div>

      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
        {p.map(([k, label, from, to]) => (
          <button key={k} type="button" onClick={() => setRange({ key: k, from, to })}
            className={`h-9 shrink-0 rounded-full px-3 text-sm font-semibold ${range.key === k ? 'bg-neutral-900 text-white' : 'bg-white ring-1 ring-neutral-200'}`}>{label}</button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-neutral-500">From<input type="date" className={lfield} value={range.from} max={range.to} onChange={(e) => setRange({ key: 'custom', from: e.target.value, to: range.to })} /></label>
        <label className="text-xs text-neutral-500">To<input type="date" className={lfield} value={range.to} min={range.from} onChange={(e) => setRange({ key: 'custom', from: range.from, to: e.target.value })} /></label>
      </div>
      <p className="text-sm text-neutral-600">{dayText(range.from)}{range.to !== range.from ? ` – ${dayText(range.to)}` : ''} · <b>{totals.orders}</b> orders delivered · <b>{rupee(totals.cash)}</b> cash</p>

      {people.length ? (
        <ul className="space-y-3">
          {people.map((x) => {
            const days = Object.keys(x.days).sort().reverse()
            return (
              <li key={x.key} className={`${lcard} overflow-hidden`}>
                <button type="button" onClick={() => setOpen(open === x.key ? '' : x.key)} className="flex w-full items-center gap-3 p-4 text-left">
                  <div className="min-w-0 flex-1">
                    <p className="text-lg font-black">{x.who}</p>
                    <p className="text-xs text-neutral-500">Last: {x.last ? dayText(x.last) : '—'}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-2xl font-black leading-none">{days.length}</p>
                    <p className="text-[11px] text-neutral-500">day{days.length === 1 ? '' : 's'} worked</p>
                  </div>
                  <ChevronDown size={18} className={`text-neutral-400 transition-transform ${open === x.key ? 'rotate-180' : ''}`} />
                </button>
                <div className="grid grid-cols-3 gap-2 border-t border-neutral-100 px-4 py-3 text-center text-sm">
                  <div><b className="block text-base">{x.orders}</b><span className="text-[11px] text-neutral-500">orders</span></div>
                  <div><b className="block text-base">{x.grocery} · {x.food}</b><span className="text-[11px] text-neutral-500">grocery · food</span></div>
                  <div><b className="block text-base">{rupee(x.cash)}</b><span className="text-[11px] text-neutral-500">cash taken</span></div>
                </div>
                {open === x.key && (
                  <ul className="divide-y divide-neutral-100 border-t border-neutral-100 bg-neutral-50/60">
                    {days.map((d) => (
                      <li key={d} className="px-4 py-2.5">
                        <p className="text-sm font-bold">{dayText(d)} <span className="font-normal text-neutral-500">· {x.days[d].length} order{x.days[d].length === 1 ? '' : 's'}</span></p>
                        <ul className="mt-1 space-y-0.5 text-xs text-neutral-600">
                          {x.days[d].map((r) => (
                            <li key={r.number}>{r.kind === 'food' ? '🍽️' : '🛒'} {r.number} · {time(r.at)} · {rupee(r.total)} {r.payment === 'cash' ? 'cash' : 'UPI'}
                              {r.by_hand ? ' · ticked in Hisaab' : r.login && r.login !== x.who ? ` · login: ${r.login}` : ''}</li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      ) : <Empty>No deliveries on these dates.</Empty>}

      <LoginLinks />
    </div>
  )
}

// Which team login is which person in Hisaab. Linked logins tick their deliveries in the day book by themselves.
function LoginLinks() {
  const { data, reload } = useData(async () => {
    const [links, people] = await Promise.all([riderLinks(), bookPeople()])
    return links === null || people === null ? null : { links, people }
  })
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState('')
  if (!data) return null
  const persons = data.people.filter((x) => x.active !== false)

  async function change(l, personId) {
    setBusy(l.rider_id)
    setMsg(null)
    try {
      if (personId) {
        const n = await linkRider(personId, l.rider_id)
        setMsg({ ok: `${l.name} linked. ${n ? `${n} earlier deliveries ticked in the day book.` : ''}` })
      } else if (l.person_id) {
        await linkRider(l.person_id, null)
        setMsg({ ok: `${l.name} unlinked.` })
      }
      reload()
    } catch (e) {
      setMsg({ error: e.message })
    } finally {
      setBusy('')
    }
  }

  return (
    <section className={`${lcard} space-y-3 p-4`}>
      <h2 className="flex items-center gap-2 font-bold"><Link2 size={17} /> Logins and Hisaab people</h2>
      <p className="text-xs text-neutral-500">Pick who each login is in Hisaab → People, once. Then every order that login delivers is ticked in the day book by itself, and days worked keep counting from what is already there.</p>
      <Msg msg={msg} />
      <ul className="divide-y divide-neutral-100">
        {data.links.map((l) => (
          <li key={l.rider_id} className="flex items-center gap-3 py-2">
            <span className={`min-w-0 flex-1 text-sm font-semibold ${l.active ? '' : 'text-neutral-400'}`}>{l.name}<span className="ml-1 text-xs font-normal text-neutral-500">{l.role === 'collector' ? 'price collector' : 'rider'}{l.active ? '' : ' · off'}</span></span>
            <select className={`${lfield} w-40`} disabled={busy === l.rider_id} value={l.person_id ?? ''} onChange={(e) => change(l, e.target.value)}>
              <option value="">Not linked</option>
              {persons.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </li>
        ))}
      </ul>
    </section>
  )
}
