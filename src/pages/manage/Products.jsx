import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, Plus, Search } from 'lucide-react'
import ProductThumb from '../../components/ProductThumb.jsx'
import { listCategories, listProductCosts, listProducts, setProductAvailable, setProductCost, updateProduct } from '../../lib/store.js'
import { margin } from '../../lib/profit.js'
import { matches, rupee } from '../../lib/format.js'
import { cleanProductName } from '../../lib/productName.js'
import { useData } from '../../lib/useData.js'
import { ErrorNote, Sheet, Switch, box, green, input, plain, toast, useRun } from './bits.jsx'

const PAGE = 40
const num = (v) => (v === '' || v == null ? null : Number(v))
const tone = (n) => (n > 0 ? 'text-emerald-800' : 'text-red-700')

// Grocery products on a phone: in stock or finished with one tap; tap the name for its name, prices and margin.
export default function Products() {
  const { data: products, error, reload } = useData(() => listProducts({ includeHidden: true }))
  const { data: costs = {}, reload: reloadCosts } = useData(listProductCosts)
  const { data: categories = [] } = useData(listCategories)
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [only, setOnly] = useState('')      // '', 'out', 'loss', 'nocost'
  const [many, setMany] = useState(PAGE)
  const [open, setOpen] = useState(null)
  const all = products ?? []
  const test = {
    out: (p) => !p.available,
    loss: (p) => costs[p.id] != null && Number(p.price) <= costs[p.id],
    nocost: (p) => costs[p.id] == null,
  }
  const shown = useMemo(() => all.filter((p) => (!cat || p.category_id === cat) && (!only || test[only](p)) && (!q.trim() || matches(`${p.name} ${p.size} ${p.keywords ?? ''}`, q))),
    [products, costs, q, cat, only])   // eslint-disable-line react-hooks/exhaustive-deps
  const chips = [['', 'All', all.length], ['out', 'Out of stock', all.filter(test.out).length], ['loss', 'No margin', all.filter(test.loss).length], ['nocost', 'No buying price', all.filter(test.nocost).length]]
  const pick = (fn) => (v) => { fn(v); setMany(PAGE) }

  return (
    <div className="space-y-4">
      <label className="relative block">
        <Search size={19} className="absolute left-4 top-1/2 -translate-y-1/2 text-neutral-500" />
        <input type="search" value={q} onChange={(e) => pick(setQ)(e.target.value)} placeholder="Find a product" aria-label="Find a product" className={`${input} pl-12`} />
      </label>
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
        {chips.map(([k, label, n]) => (
          <button key={k} type="button" aria-pressed={only === k} onClick={() => pick(setOnly)(k)}
            className={`min-h-11 shrink-0 rounded-full px-4 text-[14px] font-semibold ${only === k ? 'bg-[#14201a] text-white' : 'border border-black/10 bg-[#fff] text-neutral-700'}`}>{label} {products && n}</button>
        ))}
      </div>
      <select value={cat} onChange={(e) => pick(setCat)(e.target.value)} aria-label="Category" className={input}>
        <option value="">Every category</option>
        {categories.map((c) => <option key={c.id} value={c.id}>{c.short ?? c.name}</option>)}
      </select>
      <ErrorNote text={error?.message} />
      {!products && !error && <p className="px-1 text-neutral-600">Loading…</p>}
      <ul className={`${box} divide-y divide-black/5`}>
        {shown.slice(0, many).map((p) => <Row key={p.id} p={p} cost={costs[p.id]} onOpen={() => setOpen(p.id)} done={reload} />)}
        {products && !shown.length && <li className="p-6 text-center text-neutral-600">No product here.</li>}
      </ul>
      {shown.length > many && <button type="button" onClick={() => setMany(many + PAGE * 2)} className={plain}>Show more ({shown.length - many})</button>}
      <Link to="/admin/products-full" className={plain}><Plus size={18} /> Add a product, photos and offers</Link>
      {open && all.find((p) => p.id === open) && <Prices p={all.find((x) => x.id === open)} cost={costs[open]} onClose={() => setOpen(null)} done={() => Promise.all([reload(), reloadCosts()])} />}
    </div>
  )
}

function Row({ p, cost, onOpen, done }) {
  const { busy, error, run } = useRun()
  const m = cost == null ? null : margin(p.price, cost)
  return (
    <li className="px-3 py-2">
      <div className="flex items-center gap-3">
        <button type="button" onClick={onOpen} className="flex min-h-16 min-w-0 flex-1 items-center gap-3 text-left">
          <ProductThumb product={p} size="size-14" />
          <span className="min-w-0 flex-1">
            <span className={`block text-[16px] font-semibold leading-tight ${p.status !== 'active' ? 'text-neutral-500' : ''}`}>{p.name}</span>
            <span className="block text-[13px] text-neutral-600">{p.size}{p.status !== 'active' && ' · hidden'}</span>
            <span className="block text-[14px]"><b>{rupee(p.price)}</b>{m ? <span className={`font-semibold ${tone(m.rupees)}`}> · {m.rupees < 0 ? 'loss' : 'earn'} {rupee(Math.abs(m.rupees))}</span> : <span className="text-neutral-600"> · no buying price</span>}</span>
          </span>
          <ChevronRight size={17} className="shrink-0 text-neutral-400" />
        </button>
        <Switch on={p.available} label={`${p.name} in stock`} busy={busy} onChange={(on) => run(async () => { await setProductAvailable(p.id, on); await done(); toast(on ? `${p.name} is in stock` : `${p.name} is finished`) })} />
      </div>
      <ErrorNote text={error} />
    </li>
  )
}

function Prices({ p, cost, onClose, done }) {
  const [v, setV] = useState({ name: p.name, buy: cost == null ? '' : String(cost), sell: String(Number(p.price)), before: p.compare_price == null ? '' : String(Number(p.compare_price)) })
  const { busy, error, run } = useRun()
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value.replace(/[^0-9.]/g, '') })
  const buy = num(v.buy), sell = num(v.sell), before = num(v.before)
  const m = buy != null && sell > 0 ? margin(sell, buy) : null
  const save = async () => {
    const ok = await run(async () => {
      const name = cleanProductName(v.name)
      if (!(sell > 0)) throw new Error('Write the selling price.')
      if (before != null && before <= sell) throw new Error('The crossed-out price must be higher than the selling price. Or leave it empty.')
      const change = { ...(name !== p.name && { name }), ...((sell !== Number(p.price) || before !== num(p.compare_price)) && { price: sell, compare_price: before }) }
      if (Object.keys(change).length) await updateProduct(p.id, change)
      if (buy !== (cost ?? null)) await setProductCost(p.id, v.buy)
      await done()
    })
    if (ok) { toast(`${v.name.trim()}: saved`); onClose() }
  }
  const box2 = (k, label, hint) => (
    <label className="block"><span className="text-[14px] font-semibold text-neutral-700">{label}</span>
      <span className="relative mt-1 block"><span className="absolute left-4 top-1/2 -translate-y-1/2 text-[17px] text-neutral-600">₹</span><input inputMode="decimal" value={v[k]} onChange={set(k)} className={`${input} pl-9`} /></span>
      {hint && <span className="mt-1 block text-[13px] text-neutral-600">{hint}</span>}</label>
  )
  return (
    <Sheet title={p.name} text={p.size} onClose={onClose}>
      <div className="space-y-3">
        <label className="block"><span className="text-[14px] font-semibold text-neutral-700">Name customers see</span>
          <input value={v.name} maxLength={80} onChange={(e) => setV({ ...v, name: e.target.value })} className={`${input} mt-1`} /></label>
        <div className="grid grid-cols-2 gap-3">{box2('buy', 'You buy at')}{box2('sell', 'You sell at')}</div>
        <p className={`rounded-2xl p-4 text-center ${!m ? 'bg-neutral-100' : m.rupees > 0 ? 'bg-emerald-50' : 'bg-red-50'}`} aria-live="polite">
          {m ? <><b className={`block text-[26px] leading-tight ${tone(m.rupees)}`}>{m.rupees < 0 ? 'Loss' : 'You earn'} {rupee(Math.abs(Math.round(m.rupees * 100) / 100))}</b><span className="text-[14px] text-neutral-700">on each one · margin {m.percent}%</span></> : <span className="text-[14px] text-neutral-700">Write both prices to see what you earn.</span>}
        </p>
        <div className="flex flex-wrap gap-2" aria-label="Set the selling price by margin">
          {buy > 0 && [5, 10, 15, 20].map((x) => <button key={x} type="button" onClick={() => setV({ ...v, sell: String(Math.ceil(buy * (1 + x / 100))) })} className="min-h-11 flex-1 rounded-xl border border-black/10 text-[14px] font-semibold">Buy +{x}%</button>)}
        </div>
        {box2('before', 'Crossed-out price (optional)', 'The old or MRP price, shown with a line through it.')}
        <ErrorNote text={error} />
        <button type="button" disabled={busy} onClick={save} className={green}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </Sheet>
  )
}
