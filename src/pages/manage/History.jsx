import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ChevronDown, ChevronRight, Phone, Search } from 'lucide-react'
import { orderHistory } from '../../lib/managerBook.js'
import { dayShort } from '../../lib/books.js'
import { dateStr, fmtClock, rupee } from '../../lib/format.js'
import { DayPicker, daysOf } from './Numbers.jsx'
import { ErrorNote, box, input, plain, small } from './bits.jsx'

const STATES = [['all', 'All'], ['done', 'Delivered'], ['cancelled', 'Cancelled'], ['open', 'Open']]
const LOOK = { done: ['Delivered', 'bg-emerald-50 text-emerald-800'], cancelled: ['Cancelled', 'bg-red-50 text-red-700'], open: ['Open', 'bg-amber-50 text-amber-900'] }
const STEP = {
  placed: 'Order came', took: 'took it', took_over: 'took it over', given_to: 'given to a rider', gave_back: 'gave it back', restaurant_has: 'Restaurant has the order',
  picked: 'Picked up', on_the_way: 'On the way', delivered: 'Delivered', cancelled: 'Cancelled', undone: 'Delivered was undone',
}
function stepText(s) {
  const who = s.who || 'Someone'
  if (s.step === 'placed') return 'Order came'
  if (['took', 'took_over', 'gave_back'].includes(s.step)) return `${who} ${STEP[s.step]}`
  if (s.step === 'given_to') return `${who} gave it to ${s.rider || 'a rider'}`
  return `${STEP[s.step] ?? s.step} · ${who}`
}

// Every order that came, food and grocery apart: what was ordered, what was removed, the charges, why it was cancelled, and
// each step with its time.
export default function History() {
  const [params, setParams] = useSearchParams()
  const kind = params.get('kind') === 'grocery' ? 'grocery' : 'food'
  const [key, setKey] = useState('today')
  const [day, setDay] = useState(dateStr())
  const [state, setState] = useState('all')
  const [typed, setTyped] = useState('')
  const [q, setQ] = useState('')
  const [list, setList] = useState({ rows: null, counts: {}, error: '', busy: false })
  const [from, to] = daysOf(key, day)
  useEffect(() => { const t = setTimeout(() => setQ(typed.trim()), 350); return () => clearTimeout(t) }, [typed])
  const ask = `${kind}|${from}|${to}|${state}|${q}`

  useEffect(() => {
    let on = true
    setList((l) => ({ ...l, busy: true, error: '' }))
    orderHistory({ kind, from, to, state, q }).then((r) => on && setList({ rows: r.rows, counts: r.counts, error: '', busy: false }), (e) => on && setList((l) => ({ ...l, error: e.message, busy: false })))
    return () => { on = false }
  }, [ask])   // eslint-disable-line react-hooks/exhaustive-deps
  const older = async () => {
    setList((l) => ({ ...l, busy: true }))
    try {
      const r = await orderHistory({ kind, from, to, state, q, offset: list.rows.length })
      setList((l) => ({ ...l, rows: [...l.rows, ...r.rows.filter((x) => !l.rows.some((y) => y.id === x.id))], busy: false }))
    } catch (e) { setList((l) => ({ ...l, error: e.message, busy: false })) }
  }
  const total = list.counts[state] ?? 0
  let last = ''

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-black/[0.06] p-1" role="tablist" aria-label="Food or grocery">
        {[['food', 'Food'], ['grocery', 'Grocery']].map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setParams({ kind: k }, { replace: true })} className={`min-h-12 rounded-xl text-[16px] font-bold ${kind === k ? (k === 'food' ? 'bg-[#d0211c] text-white' : 'bg-[#1f6b3a] text-white') : 'text-neutral-700'}`}>{label}</button>)}
      </div>
      <DayPicker value={key} onChange={setKey} day={day} setDay={setDay} />
      <label className="relative block"><Search size={19} className="absolute left-4 top-1/2 -translate-y-1/2 text-neutral-500" />
        <input type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Order number, name, phone" aria-label="Find an order" className={`${input} pl-12`} /></label>
      <div className="grid grid-cols-4 gap-1.5" role="tablist" aria-label="Which orders">
        {STATES.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={state === k} onClick={() => setState(k)} className={`min-h-13 rounded-2xl text-[13px] font-semibold leading-tight ${state === k ? 'bg-[#14201a] text-[#fff]' : 'border border-black/10 bg-[#fff] text-neutral-700'}`}><b className="block text-[17px] tabular-nums">{list.counts[k] ?? '…'}</b>{label}</button>)}
      </div>
      <ErrorNote text={list.error} />
      {!list.rows && !list.error && <div className={`${box} h-48 animate-pulse`} />}
      {list.rows && !list.rows.length && !list.busy && <p className={`${box} p-6 text-center text-[15px] text-neutral-700`}>No {kind} orders here.</p>}
      <ol className={`space-y-2 ${list.busy ? 'opacity-60' : ''}`}>
        {(list.rows ?? []).map((o) => {
          const d = dateStr(new Date(o.at)), head = d !== last
          last = d
          return <li key={o.id}>{head && <h2 className="px-1 pb-1 pt-2 text-[16px] font-bold">{dayShort(d)}</h2>}<Order o={o} kind={kind} /></li>
        })}
      </ol>
      {list.rows && list.rows.length < total && <button type="button" disabled={list.busy} onClick={older} className={plain}>{list.busy ? 'Loading…' : `Show more (${total - list.rows.length})`}</button>}
    </div>
  )
}

function Order({ o, kind }) {
  const [open, setOpen] = useState(false)
  const [word, look] = LOOK[o.state]
  const phone = String(o.phone ?? '').replace(/\D/g, '').slice(-10)
  const cost = o.cost == null ? null : Number(o.cost)
  const noPrice = kind === 'grocery' ? o.items.filter((i) => i.cost == null).length : 0
  return (
    <article className={`${box} overflow-hidden`}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-start gap-3 px-4 py-3 text-left">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2"><b className="text-[16px]">{o.no}</b><span className={`rounded-full px-2 py-0.5 text-[12px] font-bold ${look}`}>{word}</span>{o.removed.length > 0 && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[12px] font-bold text-amber-900">{o.removed.length} removed</span>}</span>
          <span className="mt-0.5 block truncate text-[14px] text-neutral-700">{fmtClock(o.at)} · {o.name}{kind === 'food' && ` · ${o.place}`}</span>
          <span className="line-clamp-2 text-[14px]">{o.items.map((i) => `${i.name} ×${i.qty}`).join(', ')}</span>
          {o.state === 'cancelled' && <span className="block text-[14px] font-semibold text-red-700">{o.reason || 'No reason written'}</span>}
        </span>
        <span className="shrink-0 text-right"><b className="block text-[17px] tabular-nums">{rupee(o.total)}</b><ChevronDown size={18} className={`ml-auto mt-1 text-neutral-500 ${open ? 'rotate-180' : ''}`} /></span>
      </button>
      {open && (
        <div className="space-y-4 bg-[#f4f6f4] px-4 py-4 text-[14px]">
          <Block title="What was ordered">
            {o.items.map((i, n) => <Row key={n} a={`${i.name} × ${i.qty}`} b={rupee(i.total)} />)}
            {o.removed.map((i, n) => <p key={`r${n}`} className="flex justify-between gap-3 py-0.5 text-red-700"><span><s>{i.name} × {i.qty}</s> <span className="block text-[13px]">Removed by {i.who}, {fmtClock(i.at)}</span></span><s>{rupee(i.total)}</s></p>)}
          </Block>
          <Block title="Bill">
            {o.charges.filter(([, v], n) => n === 0 || Number(v)).map(([k, v]) => <Row key={k} a={k} b={Number(v) < 0 ? `−${rupee(-v)}` : rupee(v)} />)}
            <Row a={`Customer pays (${o.pay === 'cash' ? 'cash' : 'UPI'})`} b={rupee(o.total)} bold />
            {cost !== null && <Row a={kind === 'food' ? 'Restaurant gets' : 'Goods cost you'} b={`−${rupee(cost)}`} />}
            {noPrice > 0 && <p className="text-[13px] text-amber-900">{noPrice} item{noPrice > 1 ? 's have' : ' has'} no buying price.</p>}
          </Block>
          {o.steps.length > 0 && <Block title="What happened"><ol>{o.steps.map((s, n) => <li key={n} className="flex gap-3 py-0.5"><time className="w-[68px] shrink-0 tabular-nums text-neutral-700">{fmtClock(s.at)}</time><span>{stepText(s)}</span></li>)}</ol></Block>}
          <Block title="Customer"><p>{o.name}, {o.address}{o.km != null && ` · ${o.km} km`}</p>{o.note && <p>Note: “{o.note}”</p>}{o.rider && <p>Rider: {o.rider}</p>}</Block>
          <div className="grid grid-cols-2 gap-2"><a href={`tel:+91${phone}`} className={small}><Phone size={16} /> Call</a><Link to={kind === 'food' ? `/admin/food/orders/${o.id}` : `/admin/orders/${o.id}`} className={small}>Open the order <ChevronRight size={16} /></Link></div>
        </div>
      )}
    </article>
  )
}
const Block = ({ title, children }) => <section><h3 className="mb-1 text-[13px] font-bold text-neutral-700">{title}</h3>{children}</section>
const Row = ({ a, b, bold }) => <p className={`flex justify-between gap-3 py-0.5 tabular-nums ${bold ? 'font-bold' : ''}`}><span>{a}</span><span className="shrink-0">{b}</span></p>
