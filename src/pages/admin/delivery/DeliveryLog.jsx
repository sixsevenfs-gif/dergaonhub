import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Bike, ChevronDown, Link2, Search, Smartphone, X } from 'lucide-react'
import { lbtnDark, lbtnOutline, lcard, lfield } from '../../../components/ui.js'
import { useData } from '../../../lib/useData.js'
import { addDays, dateStr, rupee } from '../../../lib/format.js'
import { seesFrom } from '../../../lib/manager.js'
import { bookPeople, dayText } from '../../../lib/books.js'
import { accountLinks, compareDays, deliveryLog, linkAccount, orderStory, phoneName, stepText } from '../../../lib/deliveryLog.js'
import { isFullAdmin } from '../../../lib/adminMode.js'
import { deliveryPhotoUrl } from '../../../lib/store.js'
import { NeedsUpdate } from '../food/FoodBits.jsx'
import { Empty, Msg } from '../books/BooksBits.jsx'

const START = '2026-11-01'
const monthStart = (d) => `${d.slice(0, 8)}01`
function presets() {
  const t = dateStr()
  const before = addDays(monthStart(t), -1)
  return [
    ['today', 'Today', t, t],
    ['yesterday', 'Yesterday', addDays(t, -1), addDays(t, -1)],
    ['week', 'Last 7 days', addDays(t, -6), t],
    ['month', 'This month', monthStart(t), t],
    ['last', 'Last month', monthStart(before), before],
    ['all', 'All time', START > addDays(t, -400) ? START : addDays(t, -400), t],
  ].filter(([, , , to]) => to >= seesFrom())
}
const time = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`

// Admin → Delivery → Who delivered, and Admin → Hisaab → Deliveries (update 136). Which account delivered which order
// on which day and from which phone; tap an order for every step of it.
// ?person=Babu&from=…&to=… (Details in Hisaab) shows one person's orders only.
export default function DeliveryLog() {
  const p = presets()
  const full = isFullAdmin()
  const [params, setParams] = useSearchParams()
  const person = params.get('person') ?? ''
  const [range, setRange] = useState(() => {
    const from = params.get('from')
    const to = params.get('to')
    if (!/^\d{4}-\d\d-\d\d$/.test(from ?? '') || !/^\d{4}-\d\d-\d\d$/.test(to ?? '')) return { key: 'week', from: p[2][2], to: p[2][3] }
    const all = p[5]
    return { key: '', from: from < all[2] ? all[2] : from, to: to > all[3] ? all[3] : to }
  })
  const { data, error, reload } = useData(() => deliveryLog(range.from, range.to), [range.from, range.to])
  const [view, setView] = useState('days')
  const [who, setWho] = useState('')
  const [story, setStory] = useState('')
  const [text, setText] = useState('')

  const orders = useMemo(() => (data?.orders ?? []).filter((o) => (person ? o.person === person : !who || o.account_id === who)), [data, who, person])
  const days = useMemo(() => {
    const by = {}
    for (const o of orders) (by[o.day] ??= []).push(o)
    return Object.entries(by).sort((a, b) => b[0].localeCompare(a[0]))
  }, [orders])
  if (data === null) return <NeedsUpdate n="136" what="who delivered each order" />
  const names = [...new Map((data?.orders ?? []).map((o) => [o.account_id, o.account])).entries()]
  const find = (e) => {
    e.preventDefault()
    if (text.trim()) setStory(text.trim())
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-black"><Bike size={24} /> {person ? `${person}: all deliveries` : 'Who delivered'}</h1>
        <p className="text-sm text-neutral-600">{person ? 'The orders counted for this person in Hisaab. Tap one to see every step of it.' : "From each rider's own login. Tap an order to see every step of it."}</p>
        {person && <button type="button" onClick={() => setParams({}, { replace: true })} className={`${lbtnOutline} mt-2 text-sm`}>See everyone</button>}
      </div>
      {person && data && (
        <div className="grid grid-cols-3 gap-2 text-center">
          {[['Days', days.length], ['Orders', orders.length], ['Cash', rupee(orders.reduce((s, o) => s + Number(o.cash), 0))]].map(([k, v]) => (
            <div key={k} className={`${lcard} px-2 py-3`}><p className="text-lg font-bold tabular-nums">{v}</p><p className="text-[11px] text-neutral-500">{k}</p></div>
          ))}
        </div>
      )}

      <form onSubmit={find} className="flex gap-2">
        <input className={lfield} value={text} onChange={(e) => setText(e.target.value)} placeholder="Order number, like DG-1200" aria-label="Order number" />
        <button type="submit" className={lbtnDark}><Search size={16} /> Find</button>
      </form>
      {story && <Story key={story} number={story} onClose={() => setStory('')} />}

      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
        {p.map(([k, label, from, to]) => (
          <button key={k} type="button" aria-pressed={range.key === k} onClick={() => setRange({ key: k, from, to })}
            className={`h-10 shrink-0 rounded-full px-3 text-sm font-semibold ${range.key === k ? 'bg-neutral-900 text-white' : 'bg-white ring-1 ring-neutral-200'}`}>{label}</button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-neutral-500">From<input type="date" className={lfield} min={seesFrom() || undefined} value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, key: '', from: e.target.value })} /></label>
        <label className="text-xs text-neutral-500">To<input type="date" className={lfield} value={range.to} min={range.from} onChange={(e) => e.target.value && setRange({ ...range, key: '', to: e.target.value })} /></label>
      </div>

      {!person && <div className="grid grid-cols-2 gap-1 rounded-xl bg-neutral-200/70 p-1" role="tablist">
        {[['days', 'Day by day'], ['accounts', 'Accounts and phones']].map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)}
            className={`h-10 rounded-lg text-sm font-semibold ${view === k ? 'bg-white shadow' : 'text-neutral-600'}`}>{label}</button>
        ))}
      </div>}
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
      {!data && !error && <p className="text-sm text-neutral-500">Loading…</p>}

      {data && (person || view === 'days') && (
        <>
          {!person && names.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {[['', 'Everyone'], ...names].map(([id, name]) => (
                <button key={id ?? 'none'} type="button" aria-pressed={who === id} onClick={() => setWho(id)}
                  className={`h-9 rounded-full px-3 text-sm font-semibold ${who === id ? 'bg-emerald-700 text-white' : 'bg-white ring-1 ring-neutral-200'}`}>{name}</button>
              ))}
            </div>
          )}
          {days.length ? days.map(([day, list]) => <Day key={day} day={day} list={list} />)
            : <Empty>No deliveries on these dates.</Empty>}
        </>
      )}
      {data && !person && view === 'accounts' && <Accounts accounts={data.accounts} orders={data.orders} />}

      {/* Hisaab stays out of the limited /admin. */}
      {data && full && <Compare range={range} onChanged={reload} />}
      {data && full && <Links onChanged={reload} />}
    </div>
  )
}

function Day({ day, list }) {
  const [open, setOpen] = useState('')
  const count = {}
  for (const o of list) count[o.account] = (count[o.account] ?? 0) + 1
  return (
    <section className={`${lcard} overflow-hidden`}>
      <div className="border-b border-neutral-100 px-4 py-3">
        <h2 className="font-black">{dayText(day)} <span className="font-normal text-neutral-500">· {plural(list.length, 'order')} · {rupee(list.reduce((s, o) => s + Number(o.cash), 0))} cash</span></h2>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {Object.entries(count).sort((a, b) => b[1] - a[1]).map(([n, c]) => <span key={n} className="rounded-full bg-sky-100 px-2.5 py-0.5 text-sm font-semibold text-sky-900">{n} {c}</span>)}
        </div>
      </div>
      <ul className="divide-y divide-neutral-100">
        {list.map((o) => (
          <li key={`${o.kind}${o.id}`}>
            <button type="button" aria-expanded={open === o.number} onClick={() => setOpen(open === o.number ? '' : o.number)} className="flex w-full items-start gap-3 px-4 py-3 text-left active:bg-neutral-50">
              <div className="min-w-0 flex-1">
                <p className="font-bold">{o.number} <span className="text-xs font-semibold text-neutral-500">{o.kind === 'food' ? 'Food' : 'Grocery'} · {time(o.at)}</span></p>
                <p className="text-sm"><b>{o.account}</b>{o.phone && <span className="text-neutral-500"> · {phoneName(o.phone)}</span>}</p>
                <p className="truncate text-xs text-neutral-500">{o.customer}{o.place ? ` · ${o.place}` : ''}</p>
                {o.way_at && <p className="text-xs text-neutral-500">{o.kind === 'food' ? 'Picked up' : 'On the way'} {time(o.way_at)} → delivered {time(o.at)}</p>}
                {o.takes > 1 && <p className="mt-0.5 text-xs font-semibold text-amber-700">Changed hands: {o.takers.join(' → ')}</p>}
                {o.tapped_by && <p className="mt-0.5 text-xs text-neutral-500">Delivered was tapped by {o.tapped_by}</p>}
                {o.person && o.person.toLowerCase() !== o.account.toLowerCase() && <p className="mt-0.5 text-xs text-neutral-500">In Hisaab: {o.person}</p>}
              </div>
              <span className="shrink-0 text-right text-sm font-semibold">{rupee(o.total)}<span className="block text-xs font-normal text-neutral-500">{o.payment === 'cash' ? 'cash' : 'UPI'}</span></span>
              <ChevronDown size={16} className={`mt-1 shrink-0 text-neutral-400 transition-transform ${open === o.number ? 'rotate-180' : ''}`} />
            </button>
            {open === o.number && <div className="px-3 pb-3"><Story number={o.number} onClose={() => setOpen('')} /></div>}
          </li>
        ))}
      </ul>
    </section>
  )
}

function Accounts({ accounts, orders }) {
  if (!accounts.length) return <Empty>No rider worked on these dates.</Empty>
  return (
    <ul className="space-y-3">
      {accounts.map((a) => {
        const mine = orders.filter((o) => o.account_id === a.id)
        return (
          <li key={a.id} className={`${lcard} p-4`}>
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-lg font-black">{a.name}{!a.active && <span className="ml-1 text-xs font-normal text-neutral-500">(off)</span>}</p>
              <p className="text-sm"><b>{plural(mine.length, 'order')}</b> · {plural(new Set(mine.map((o) => o.day)).size, 'day')}</p>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
              {[['Food', mine.filter((o) => o.kind === 'food').length], ['Grocery', mine.filter((o) => o.kind === 'grocery').length], ['Took new orders', a.took], ['Took over from others', a.took_over],
                ['Gave back', a.gave_back], ['Cash collected', rupee(mine.reduce((s, o) => s + Number(o.cash), 0))]].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-2"><dt className="text-neutral-500">{k}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>
              ))}
            </dl>
            <div className="mt-3 border-t border-neutral-100 pt-3 text-sm">
              {a.phones.length ? a.phones.map((f) => (
                <p key={f.phone} className="flex items-center gap-2 py-0.5"><Smartphone size={15} className="shrink-0 text-neutral-500" /> <b>{phoneName(f.phone)}</b> <span className="text-neutral-500">{f.delivered} delivered · last {dayText(dateStr(new Date(f.last)))}</span></p>
              )) : <p className="text-neutral-500">Phone not recorded on these dates.</p>}
              {a.phones.length > 1 && <p className="mt-1 text-xs font-semibold text-amber-700">This account was used on {a.phones.length} phones.</p>}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function Story({ number, onClose }) {
  const { data, error } = useData(() => orderStory(number), [number])
  return (
    <section className={`${lcard} border-2 border-neutral-900 p-4`}>
      <div className="flex items-start justify-between gap-3">
        <h2 className="pt-1.5 text-lg font-black">{data?.length === 1 ? data[0].number : `Order ${number}`}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="flex h-10 w-10 items-center justify-center"><X size={20} /></button>
      </div>
      {error && <p className="text-sm text-red-700">{error.message}</p>}
      {!data && !error && <p className="text-sm text-neutral-500">Loading…</p>}
      {data?.length === 0 && <p className="text-sm text-neutral-600">No order with this number.</p>}
      {data?.map((o) => <OneStory key={o.id} o={o} many={data.length > 1} />)}
    </section>
  )
}

function OneStory({ o, many }) {
  const [photo, setPhoto] = useState('')
  const taken = o.steps.filter((s) => ['took', 'took_over', 'given_to'].includes(s.step))
  const times = {}
  for (const s of taken) { const n = s.rider || s.who; times[n] = (times[n] ?? 0) + 1 }
  return (
    <div className={many ? 'mt-3 border-t border-neutral-200 pt-3' : ''}>
      {many && <p className="font-black">{o.number}</p>}
      <p className="text-sm">{o.kind === 'food' ? 'Food' : 'Grocery'} · {rupee(o.total)} {o.payment === 'cash' ? 'cash' : 'UPI'} · {dayText(dateStr(new Date(o.created_at)))}</p>
      <p className="text-sm">{o.customer} · <a className="underline" href={`tel:${o.customer_phone}`}>{o.customer_phone}</a>{o.place ? ` · ${o.place}` : ''}</p>
      {o.items?.length > 0 && <p className="text-xs text-neutral-500">{o.items.join(', ')}</p>}
      {o.cancel_reason && <p className="text-sm text-red-700">Cancelled: {o.cancel_reason}</p>}
      {taken.length > 0 && <p className="mt-2 text-sm">Taken by <b>{Object.entries(times).map(([n, c]) => `${n} ${c}×`).join(', ')}</b>{o.person && <> · in Hisaab: <b>{o.person}</b></>}</p>}
      <ol className="mt-3 space-y-3 border-l-2 border-neutral-200 pl-4">
        {o.steps.map((s, i) => (
          <li key={i} className="relative">
            <span className={`absolute -left-[22px] top-1.5 h-2.5 w-2.5 rounded-full ${s.step === 'delivered' ? 'bg-emerald-600' : s.step === 'cancelled' ? 'bg-red-600' : 'bg-neutral-400'}`} />
            <p className="text-sm font-semibold">{stepText(s)} <span className="font-normal text-neutral-500">· {time(s.at)}</span></p>
            <p className="text-xs text-neutral-500">{[s.who, phoneName(s.phone), s.via, s.note].filter(Boolean).join(' · ')}</p>
          </li>
        ))}
      </ol>
      {o.photo && (photo ? <img src={photo} alt="Delivery photo" className="mt-3 max-h-72 rounded-xl" />
        : <button type="button" className={`${lbtnOutline} mt-3 text-sm`} onClick={() => deliveryPhotoUrl(o.photo).then(setPhoto).catch(() => {})}>See the delivery photo</button>)}
    </div>
  )
}

// Orders whose name in Hisaab is not the account that delivered them: look first, then change, and undo if wanted.
function Compare({ range, onChanged }) {
  const { data, reload } = useData(() => compareDays(range.from, range.to), [range.from, range.to])
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const rows = data?.rows ?? []
  if (!data || (!rows.length && !data.can_go_back)) return msg ? <Msg msg={msg} /> : null
  const pairs = {}
  for (const r of rows) { const k = `${r.now || 'No name'} → ${r.to}`; pairs[k] = (pairs[k] ?? 0) + 1 }
  async function go(what) {
    if (what === 'change' && !window.confirm(`Change the name of ${plural(rows.length, 'order')} in Hisaab? Days worked will change too. You can put it back.`)) return
    setBusy(true)
    try {
      const r = await compareDays(range.from, range.to, what)
      setMsg({ ok: `${plural(r.changed, 'order')} ${what === 'back' ? 'put back' : 'changed'}.` })
      await reload()
      onChanged()
    } catch (e) {
      setMsg({ error: e.message })
    }
    setBusy(false)
  }
  return (
    <section className={`${lcard} space-y-3 p-4`}>
      <h2 className="font-bold">Hisaab and the accounts</h2>
      {rows.length > 0 && (
        <>
          <p className="text-sm text-neutral-600">On these dates {plural(rows.length, 'order')} {rows.length === 1 ? 'has' : 'have'} another name in Hisaab than the account that delivered.</p>
          <ul className="text-sm">{Object.entries(pairs).sort((a, b) => b[1] - a[1]).map(([k, n]) => <li key={k} className="flex justify-between py-0.5"><span>{k}</span><b>{n}</b></li>)}</ul>
          <details className="text-sm"><summary className="cursor-pointer py-1 font-semibold">See the orders</summary>
            <ul className="mt-1 max-h-60 overflow-y-auto text-xs text-neutral-600">{rows.map((r) => <li key={r.kind + r.id} className="py-0.5">{dayText(r.day)} · {r.number} · {r.now || 'no name'} → {r.to}</li>)}</ul>
          </details>
          <button type="button" disabled={busy} onClick={() => go('change')} className={`${lbtnDark} w-full`}>{busy ? 'Saving…' : 'Use the account names'}</button>
        </>
      )}
      {data.can_go_back > 0 && <button type="button" disabled={busy} onClick={() => go('back')} className={`${lbtnOutline} w-full`}>Put back my own names ({data.can_go_back})</button>}
      <Msg msg={msg} />
    </section>
  )
}

function Links({ onChanged }) {
  const [open, setOpen] = useState(false)
  const { data, reload } = useData(async () => {
    const [links, people] = await Promise.all([accountLinks(), bookPeople()])
    return links && people ? { links, people } : null
  })
  const [msg, setMsg] = useState(null)
  if (!data) return null
  const change = (l, v) => linkAccount(l.rider_id, v === 'nobody' ? null : v).then(() => { setMsg({ ok: `${l.name} saved.` }); reload(); onChanged() }, (e) => setMsg({ error: e.message }))
  return (
    <section className={`${lcard} p-4`}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-10 w-full items-center gap-2 text-left font-bold"><Link2 size={17} /> <span className="flex-1">Accounts and Hisaab names</span><ChevronDown size={18} className={open ? 'rotate-180' : ''} /></button>
      {open && (
        <div className="mt-2 space-y-3">
          <p className="text-xs text-neutral-500">The same name is matched by itself, and a new rider is added to Hisaab with their first delivery. Change it here only when it is wrong, or when one person used two accounts.</p>
          <Msg msg={msg} />
          <ul className="divide-y divide-neutral-100">
            {data.links.map((l) => (
              <li key={l.rider_id} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1 text-sm font-semibold">{l.name}{!l.active && <span className="font-normal text-neutral-500"> (off)</span>}<span className="block truncate text-xs font-normal text-neutral-500">{l.email}</span></span>
                <select aria-label={`Hisaab name of ${l.name}`} className={`${lfield} w-40`} value={l.nobody ? 'nobody' : l.person_id ?? ''} onChange={(e) => e.target.value && change(l, e.target.value)}>
                  {!l.person_id && !l.nobody && <option value="">By itself</option>}
                  {data.people.filter((x) => x.active !== false || x.id === l.person_id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  <option value="nobody">Don&apos;t count</option>
                </select>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
