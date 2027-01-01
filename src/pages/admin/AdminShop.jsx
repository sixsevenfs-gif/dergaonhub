import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { Check, Copy, Inbox, Search, Store, Tag, Trash2, X } from 'lucide-react'
import { lbtnDark, lbtnOutline, lcard, lfield } from '../../components/ui.js'
import { useData } from '../../lib/useData.js'
import { rupee, timeAgo } from '../../lib/format.js'
import { adminShopApprove, adminShopBoard, adminShopDecide, adminShopItem, adminShopMarkup, adminShopReject, adminShopRemove } from '../../lib/shops.js'
import { NeedsUpdate } from './food/FoodBits.jsx'

// Admin → Ranjit Store (update 142): what the shop sent (approve into the app or reject), the new prices it asks for
// (update 155: nothing changes before the owner's yes), and every item of the shop.
const margin = (price, cost) => (price && cost ? `${rupee(price - cost)} · ${Math.round(((price - cost) / price) * 100)}%` : '—')

export default function AdminShop() {
  const { id = 'ranjit' } = useParams()
  const { data, error, reload } = useData(() => adminShopBoard(id), [id])
  const [tab, setTab] = useState('')
  if (data === null) return <NeedsUpdate n="142" what="shops" />
  if (error) return <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>
  if (!data) return <p className="text-sm text-neutral-500">Loading…</p>
  const waiting = data.requests.filter((r) => r.status === 'waiting')
  const asked = data.items.filter((i) => i.ask_cost != null)
  const view = tab || (asked.length ? 'prices' : waiting.length ? 'requests' : 'items')
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black"><Store /> {data.shop.name}</h1>
          <p className="text-sm text-neutral-500">
            Their page: <b>jholzo.com/seller</b>{data.shop.login ? ` · login ${data.shop.login.email}${data.shop.login.last ? `, last ${timeAgo(data.shop.login.last)}` : ''}` : ' · no login linked'}
          </p>
        </div>
        <button type="button" className={lbtnOutline} onClick={() => navigator.clipboard.writeText('https://jholzo.com/seller')}><Copy size={16} /> Copy link</button>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {[['prices', 'New prices', asked.length, Tag], ['requests', 'New items', waiting.length, Inbox], ['items', 'All items', data.items.length, Store]].map(([k, l, n, Icon]) => (
          <button key={k} type="button" onClick={() => setTab(k)} aria-pressed={view === k}
            className={`${lcard} p-3 text-left ${view === k ? 'ring-2 ring-neutral-900' : ''}`}>
            <p className="flex items-center gap-1.5 text-xs font-bold text-neutral-500"><Icon size={14} /> {l}</p>
            <p className={`text-2xl font-black tabular-nums ${k !== 'items' && n ? 'text-amber-700' : ''}`}>{n}</p>
          </button>
        ))}
      </div>

      <Recent log={data.log} />
      {view === 'requests' && <Requests list={data.requests} categories={data.categories} markup={data.shop.markup} done={reload} />}
      {view === 'prices' && <Asked list={asked} shop={data.shop} mayDecide={data.may_decide} done={reload} />}
      {view === 'items' && <AllItems list={data.items} shop={data.shop} done={reload} />}
    </div>
  )
}

const rule = (cost, markup) => { const t = cost * (1 + markup / 100); const step = t < 15 ? 1 : t < 200 ? 5 : 10; let p = Math.round(t / step) * step; while (p < cost + 2) p += step; return p }

function Requests({ list, categories, markup, done }) {
  if (!list.length) return <p className={`${lcard} p-5 text-center text-sm text-neutral-500`}>Nothing sent by the shop.</p>
  return <ul className="space-y-3">{list.map((r) => <Request key={r.id} r={r} categories={categories} markup={markup} done={done} />)}</ul>
}

function Request({ r, categories, markup, done }) {
  const loose0 = !r.mrp
  const [f, setF] = useState({ name: r.name, size: r.size, category: '', mrp: r.mrp ?? '', price: String(loose0 ? rule(r.cost, markup) : r.mrp), loose: loose0 })
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  async function run(fn) {
    setBusy(true); setMsg('')
    try { await fn(); await done() } catch (e) { setMsg(e.message) }
    setBusy(false)
  }
  if (r.status !== 'waiting') {
    return (
      <li className={`${lcard} flex items-center gap-3 p-3 opacity-70`}>
        {r.photo ? <img src={r.photo} alt="" className="h-14 w-14 rounded-xl object-contain" /> : null}
        <span className="flex-1 text-sm"><b>{r.name}</b> · {r.size} · {r.status === 'added' ? 'added to the app' : `rejected${r.owner_note ? `: ${r.owner_note}` : ''}`}</span>
      </li>
    )
  }
  return (
    <li className={`${lcard} p-4`}>
      <div className="flex gap-3">
        {r.photo ? <a href={r.photo} target="_blank" rel="noreferrer" className="shrink-0"><img src={r.photo} alt={r.name} className="h-28 w-28 rounded-xl border border-neutral-200 bg-white object-contain" /></a> : <span className="h-28 w-28 shrink-0 rounded-xl bg-neutral-100" />}
        <div className="min-w-0 flex-1 text-sm">
          <p className="text-lg font-black leading-tight">{r.name}</p>
          <p className="text-neutral-600">{r.size}{r.mrp ? ` · MRP ${rupee(r.mrp)}` : ' · no MRP (loose)'}</p>
          <p className="mt-1">Shop's price: <b>{rupee(r.cost)}</b></p>
          <p className="text-xs text-neutral-500">Sent {timeAgo(r.created_at)}</p>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <label className="text-xs font-semibold">Name<input className={`${lfield} mt-1`} value={f.name} onChange={set('name')} /></label>
        <label className="text-xs font-semibold">Size<input className={`${lfield} mt-1`} value={f.size} onChange={set('size')} /></label>
        <label className="text-xs font-semibold">Section
          <select className={`${lfield} mt-1`} value={f.category} onChange={set('category')}>
            <option value="">Pick…</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold">MRP (₹)<input className={`${lfield} mt-1`} inputMode="numeric" value={f.mrp} onChange={set('mrp')} placeholder="none" /></label>
        <label className="text-xs font-semibold">Price in the app (₹)<input className={`${lfield} mt-1`} inputMode="numeric" value={f.price} onChange={set('price')} /></label>
        <div className="text-xs font-semibold">Margin<p className="mt-1 flex h-11 items-center rounded-xl bg-neutral-50 px-3 text-sm">{margin(Number(f.price), r.cost)}</p></div>
      </div>
      <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={f.loose} onChange={(e) => setF({ ...f, loose: e.target.checked, price: e.target.checked ? String(rule(r.cost, markup)) : f.price })} /> Loose item: the price follows the shop's price + {markup}%</label>
      {msg && <p className="mt-2 rounded-xl bg-red-50 p-2 text-sm text-red-700">{msg}</p>}
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={busy || !f.category || !(Number(f.price) > 0)} className={`${lbtnDark} flex-1`} onClick={() => run(() => adminShopApprove(r, f))}><Check size={16} /> Add to the app</button>
        <button type="button" disabled={busy} className={lbtnOutline} onClick={() => { const n = window.prompt('Why not? The shop sees this (optional).', ''); if (n !== null) run(() => adminShopReject(r, n)) }}><X size={16} /> Reject</button>
      </div>
    </li>
  )
}

// Prices the shop asks for. Yes: it becomes what you pay the shop. No: everything stays as it was.
function Asked({ list, shop, mayDecide, done }) {
  if (!list.length) return <p className={`${lcard} p-5 text-center text-sm text-neutral-500`}>No new price from the shop. When it changes one, it waits here for your yes.</p>
  return (
    <div className="space-y-2">
      <p className="text-sm text-neutral-600">{mayDecide === false ? 'Only the owner can say yes or no to these.' : 'Nothing has changed yet. A price changes only when you say yes.'}</p>
      <ul className="space-y-2">{list.map((i) => <AskedRow key={`${i.id}-${i.ask_cost}-${i.ask_mrp}`} i={i} shop={shop} mayDecide={mayDecide !== false} done={done} />)}</ul>
    </div>
  )
}

function AskedRow({ i, shop, mayDecide, done }) {
  const [price, setPrice] = useState(String(Number(i.ask_rule ?? i.price)))
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const earn = Math.round((Number(price) - i.ask_cost) * 100) / 100
  async function decide(yes) {
    setBusy(true); setMsg('')
    try { await adminShopDecide(i, yes, yes && Number(price) !== Number(i.price) ? price : yes && i.loose ? price : null); await done() } catch (e) { setMsg(e.message); setBusy(false) }
  }
  const line = (label, was, now) => (
    <p className="flex items-baseline justify-between gap-3"><span className="text-neutral-600">{label}</span><span className="shrink-0">{was != null ? <span className="text-neutral-500">{rupee(was)}</span> : <span className="text-neutral-500">not written</span>} → <b className="text-base">{rupee(now)}</b></span></p>
  )
  return (
    <li className={`${lcard} p-4`}>
      <div className="flex items-center gap-3">
        {i.photo ? <img src={i.photo} alt="" className="h-14 w-14 shrink-0 rounded-lg bg-white object-contain" /> : <span className="h-14 w-14 shrink-0 rounded-lg bg-neutral-100" />}
        <div className="min-w-0 flex-1">
          <p className="font-bold leading-tight">{i.name}</p>
          <p className="text-sm text-neutral-500">{i.size} · asked {timeAgo(i.ask_at)}</p>
        </div>
      </div>
      <div className="mt-3 space-y-1 rounded-xl bg-neutral-50 p-3 text-sm">
        {line(`You pay ${shop.name}`, i.cost, i.ask_cost)}
        {i.ask_mrp != null && line('MRP on the pack', i.mrp, i.ask_mrp)}
      </div>
      {mayDecide && <>
        <label className="mt-3 flex items-center justify-between gap-3 text-sm font-semibold">Customers pay
          <span className="relative"><span className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500">₹</span><input className={`${lfield} w-28 pl-7`} inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9]/g, ''))} aria-label={`App price of ${i.name}`} /></span>
        </label>
        <p className="mt-1 text-xs text-neutral-500">{i.loose ? `Loose item: now ${rupee(i.price)}, the rule (+${shop.markup}%) gives ${rupee(i.ask_rule)}.` : `Now ${rupee(i.price)}. It stays so unless you write another price.`}</p>
        <p className={`mt-2 rounded-xl p-2.5 text-center text-sm font-bold ${earn > 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>{earn > 0 ? `You earn ${rupee(earn)} on each one` : earn === 0 ? 'You earn nothing on this' : `You lose ${rupee(-earn)} on each one`}</p>
        {msg && <p role="alert" className="mt-2 rounded-xl bg-red-50 p-2 text-sm text-red-700">{msg}</p>}
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button type="button" disabled={busy} className={lbtnOutline} onClick={() => decide(false)}><X size={16} /> No</button>
          <button type="button" disabled={busy || !(Number(price) > 0)} className={lbtnDark} onClick={() => decide(true)}><Check size={16} /> Yes, change</button>
        </div>
      </>}
    </li>
  )
}

function AllItems({ list, shop, done }) {
  const [find, setFind] = useState('')
  const [markup, setMarkup] = useState(String(shop.markup))
  const [msg, setMsg] = useState('')
  const q = find.trim().toLowerCase()
  const shown = list.filter((i) => !q || `${i.name} ${i.size} ${i.category}`.toLowerCase().includes(q))
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="relative min-w-52 flex-1"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" /><input className={`${lfield} pl-9`} value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find an item" aria-label="Find an item" /></label>
        <label className="text-xs font-semibold">Loose items markup %
          <span className="mt-1 flex gap-1"><input className={`${lfield} w-20`} inputMode="numeric" value={markup} onChange={(e) => setMarkup(e.target.value.replace(/[^0-9.]/g, ''))} />
            <button type="button" className={lbtnOutline} onClick={async () => { try { await adminShopMarkup(shop.id, markup); setMsg('Saved. New loose prices use it from the shop\'s next price.'); done() } catch (e) { setMsg(e.message) } }}>Save</button></span>
        </label>
      </div>
      {msg && <p className="text-sm text-neutral-600">{msg}</p>}
      <ul className="space-y-2">{shown.map((i) => <Row key={i.id} i={i} shop={shop} done={done} />)}</ul>
    </div>
  )
}

// One item: shop's price, Jholzo's price and margin; set the price, switch "loose", or take it off the shop's list.
function Row({ i, shop, done }) {
  const [price, setPrice] = useState(String(i.price ?? ''))
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  async function run(fn) {
    setBusy(true); setMsg('')
    try { await fn(); await done() } catch (e) { setMsg(e.message) }
    setBusy(false)
  }
  const low = i.cost != null && i.price != null && i.price - i.cost < 2
  return (
    <li className={`${lcard} p-3 ${i.in_stock ? '' : 'opacity-60'}`}>
      <div className="flex items-center gap-3">
        {i.photo ? <img src={i.photo} alt="" className="h-12 w-12 shrink-0 rounded-lg bg-white object-contain" /> : <span className="h-12 w-12 shrink-0 rounded-lg bg-neutral-100" />}
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-bold leading-tight">{i.name} <span className="font-normal text-neutral-500">· {i.size}{i.in_stock ? '' : ' · finished'}</span></p>
          <p className="text-neutral-600">Shop {i.cost != null ? rupee(i.cost) : '—'} · App {rupee(i.price)}{i.mrp ? ` · MRP ${rupee(i.mrp)}` : ''} · <span className={low ? 'font-bold text-red-700' : ''}>margin {margin(i.price, i.cost)}</span></p>
          {i.cost_at && <p className="text-xs text-neutral-500">Shop changed it {timeAgo(i.cost_at)}{i.loose && i.rule ? ` · rule gives ${rupee(i.rule)}` : ''}</p>}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {!i.loose && <>
          <input className={`${lfield} w-24`} inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9]/g, ''))} aria-label={`App price of ${i.name}`} />
          <button type="button" disabled={busy} className={lbtnDark} onClick={() => run(() => adminShopItem(i.id, price, false))}><Check size={16} /> Save</button>
        </>}
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={!!i.loose} disabled={busy} onChange={(e) => run(() => adminShopItem(i.id, null, e.target.checked))} /> Loose (+{shop.markup}%)</label>
        <button type="button" disabled={busy} className="ml-auto flex h-10 items-center gap-1 px-2 text-xs font-semibold text-red-600" onClick={() => window.confirm(`Take ${i.name} off ${shop.name}'s list? It stays in the app.`) && run(() => adminShopRemove(i.id))}><Trash2 size={14} /> Not theirs</button>
      </div>
      {msg && <p className="mt-1 text-sm text-red-700">{msg}</p>}
    </li>
  )
}

// What the shop did lately (update 143 adds "took" / "not theirs"), newest first.
const SAID = { ask: 'asks for a new price', refused: 'you said no to', price: 'new price', stock: 'stock', request: 'sent a new item', added: 'you added', rejected: 'taken off', owner_price: 'your price', claim: 'said "mine"', unclaim: 'said "not mine"' }
function Recent({ log }) {
  const [all, setAll] = useState(false)
  const list = (log ?? []).filter((l) => l.kind !== 'owner_price')
  if (!list.length) return null
  return (
    <section className={`${lcard} p-3`}>
      <p className="text-xs font-bold text-neutral-500">From the shop lately</p>
      <ul className="mt-1 space-y-0.5 text-sm">
        {(all ? list : list.slice(0, 6)).map((l) => (
          <li key={l.id} className="flex gap-2"><span className="w-20 shrink-0 text-xs text-neutral-400">{timeAgo(l.at)}</span>
            <span className="min-w-0"><b>{l.item}</b> · {SAID[l.kind] ?? l.kind}{['price', 'ask', 'refused'].includes(l.kind) && l.new_value != null ? ` ${rupee(l.new_value)}${l.old_value != null ? ` (was ${rupee(l.old_value)})` : ''}` : ''}{l.kind === 'stock' ? (l.in_stock ? ': in stock' : ': finished') : ''}</span></li>
        ))}
      </ul>
      {list.length > 6 && <button type="button" onClick={() => setAll(!all)} className="mt-1 text-xs font-semibold text-neutral-600 underline">{all ? 'Less' : `All ${list.length}`}</button>}
    </section>
  )
}
