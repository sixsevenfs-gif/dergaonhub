import { useEffect, useState } from 'react'
import { Carrot, Check, ExternalLink, History, ListPlus, RefreshCw, SlidersHorizontal } from 'lucide-react'
import { lbtnDark, lbtnOutline, lcard, lfieldBase } from '../../components/ui.js'
import {
  adminSaveSupplierSettings, adminSupplierApplyRule, adminSupplierLog, adminSupplierManage, adminSupplierMarkup,
  adminSupplierProducts, adminSupplierSettings, supplierItems, supplierSetShop, supplierShopState,
} from '../../lib/store.js'
import { useData } from '../../lib/useData.js'
import { dateStr, fmtDateTime, rupee } from '../../lib/format.js'
import { UNIT_WORD, slabMarkup, supplierPrice } from '../../lib/supplierPrice.js'

const today = dateStr()
const isToday = (iso) => !!iso && dateStr(new Date(iso)) === today
const money = (n) => (n == null ? '—' : rupee(Math.round(n * 100) / 100))
const pct = (price, cost) => (price > 0 && cost != null ? Math.round(((price - cost) / price) * 100) : null)

// Admin → Sabzi supplier (update 091). The supplier writes their rate at jholzo.com/supplier; here the owner sets
// the markup that turns it into the customer price, sees every item's margin, and what changed when.
export default function AdminSupplier() {
  const { data: items, error, reload } = useData(supplierItems)
  const { data: settings, reload: reloadSettings } = useData(adminSupplierSettings)
  const { data: log = [], reload: reloadLog } = useData(adminSupplierLog)
  const { data: shop, reload: reloadShop } = useData(supplierShopState)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const refresh = () => { reload(); reloadLog(); reloadSettings(); reloadShop() }
  const run = async (fn, ok) => {
    setErr('')
    setMsg('')
    try {
      const r = await fn()
      if (ok) setMsg(typeof ok === 'function' ? ok(r) : ok)
      refresh()
    } catch (e) {
      setErr(e.message)
    }
  }

  const list = items ?? []
  const packs = list.flatMap((i) => i.packs.filter((k) => k.cost != null))
  const sell = packs.reduce((s, k) => s + k.price, 0)
  const buy = packs.reduce((s, k) => s + k.cost, 0)
  const ruleChanges = packs.filter((k) => k.rule_price != null && k.rule_price !== k.price).length

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-black"><Carrot size={24} /> Sabzi supplier</h1>
        <p className="text-sm text-neutral-500">
          The supplier opens <b>{window.location.host}/supplier</b> and writes the rate they give Jholzo, and marks items out of stock.
          The customer price is made here from your markup, rounded to a clean figure. Add the supplier in Settings → Team as
          <b> Sabzi supplier</b>. Only you see this page.
        </p>
      </div>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}

      {shop && (
        <div className={`${lcard} flex flex-wrap items-center gap-3 p-3 ${shop.open ? '' : 'border-red-200 bg-red-50'}`}>
          <span className={`h-3 w-3 rounded-full ${shop.open ? 'bg-green-600' : 'bg-red-600'}`} />
          <span className="font-bold">{shop.open ? "Supplier's shop is open" : "Supplier's shop is closed: every sabzi is Out of stock"}</span>
          {shop.changed_at && <span className="text-xs text-neutral-500">{shop.changed_by || 'Supplier'} · {fmtDateTime(shop.changed_at)}</span>}
          <button type="button" onClick={() => run(() => supplierSetShop(!shop.open), shop.open ? 'Shop closed.' : 'Shop opened.')} className={`${lbtnOutline} ml-auto min-h-9 px-3 text-sm`}>
            {shop.open ? 'Close it' : 'Open it'}
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Items" value={list.length} />
        <Stat label="Rate updated today" value={`${list.filter((i) => isToday(i.updated_at)).length}/${list.length}`} />
        <Stat label="Out of stock" value={list.filter((i) => !i.in_stock).length} />
        <Stat label="Margin (all packs)" value={sell ? `${Math.round(((sell - buy) / sell) * 100)}%` : '—'} hint={sell ? `${rupee(sell - buy)} on ${rupee(sell)}` : ''} />
      </div>

      {settings && <Rule settings={settings} changes={ruleChanges} onSave={(v) => run(() => adminSaveSupplierSettings(v), 'Markup saved. Prices change the next time a rate comes in, or tap "Put on all now".')}
        onApply={() => window.confirm(`Put the markup rule on every supplier item now? ${ruleChanges} pack${ruleChanges === 1 ? '' : 's'} will change price.`)
          && run(adminSupplierApplyRule, (n) => `Done: ${n} price${n === 1 ? '' : 's'} changed.`)} />}
      {msg && <p className="flex items-center gap-2 rounded-xl bg-green-50 p-3 text-sm font-semibold text-green-800"><Check size={16} /> {msg}</p>}
      {err && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{err}</p>}

      <div className="grid gap-3 lg:grid-cols-2">
        {list.map((i) => <ItemCard key={i.name} item={i} settings={settings} onMarkup={(m) => run(() => adminSupplierMarkup(i.name, m), `${i.name}: markup ${m === '' ? 'back to the slab' : `${m}%`}.`)} />)}
      </div>
      {items && !list.length && <p className={`${lcard} p-6 text-center text-neutral-500`}>No items on the supplier's list. Add them below.</p>}

      <Log log={log} items={list} />
      <Manage onChanged={refresh} />
    </div>
  )
}

function Stat({ label, value, hint }) {
  return (
    <div className={`${lcard} p-3`}>
      <div className="text-xs text-neutral-500">{label}</div>
      <div className="text-xl font-black">{value}</div>
      {hint && <div className="text-[11px] text-neutral-500">{hint}</div>}
    </div>
  )
}

// The three markup slabs (on the buy price of one pack), with a worked example.
function Rule({ settings, changes, onSave, onApply }) {
  const [v, setV] = useState(settings)
  useEffect(() => setV(settings), [settings])
  const dirty = ['low', 'mid', 'high'].some((k) => Number(v[k]) !== settings[k])
  const ex = [8, 25, 50, 90].map((c) => [c, supplierPrice(c, slabMarkup(c, { low: Number(v.low), mid: Number(v.mid), high: Number(v.high) }))])
  return (
    <section className={`${lcard} p-4`}>
      <h2 className="flex items-center gap-2 font-bold"><SlidersHorizontal size={18} /> Markup rule</h2>
      <p className="mt-1 text-sm text-neutral-500">
        Customer price = buy price + markup, then the nearest ₹5 (whole rupees under ₹15, ₹10 above ₹200). Jholzo always keeps at
        least ₹2 a pack. Cheap packs get more % (packing and delivery cost the same), costly packs less, so customers still get a fair price.
      </p>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {[['low', 'Pack under ₹30'], ['mid', '₹30 – ₹60'], ['high', 'Above ₹60']].map(([k, l]) => (
          <label key={k} className="block">
            <span className="text-xs font-semibold text-neutral-600">{l}</span>
            <span className="relative mt-1 block">
              <input inputMode="decimal" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value.replace(/[^0-9.]/g, '') })} className={`${lfieldBase} w-full pr-8 text-lg font-bold`} />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400">%</span>
            </span>
          </label>
        ))}
      </div>
      <p className="mt-2 text-xs text-neutral-500">Example: {ex.map(([c, p]) => `buy ₹${c} → ₹${p}`).join(' · ')}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={!dirty} onClick={() => onSave(v)} className={lbtnDark}>Save markup</button>
        <button type="button" onClick={onApply} className={lbtnOutline}><RefreshCw size={16} /> Put on all now{changes ? ` (${changes})` : ''}</button>
      </div>
    </section>
  )
}

function ItemCard({ item, settings, onMarkup }) {
  const own = item.packs[0]?.markup
  const [m, setM] = useState(own ?? '')
  useEffect(() => setM(own ?? ''), [own])
  const unit = UNIT_WORD[item.unit] ?? 'kg'
  const slab = settings && item.packs[0]?.cost != null ? slabMarkup(item.packs[0].cost, settings) : null
  return (
    <article className={`${lcard} p-3 ${item.in_stock ? '' : 'bg-neutral-50'}`}>
      <div className="flex items-center gap-3">
        <img src={item.photo} alt="" loading="lazy" className={`h-14 w-14 shrink-0 rounded-xl border border-neutral-200 object-cover ${item.in_stock ? '' : 'opacity-50 grayscale'}`} />
        <div className="min-w-0 flex-1">
          <div className="font-bold leading-tight">{item.name}</div>
          <div className="text-xs text-neutral-500">
            Rate {money(item.rate == null ? null : item.rate * (item.packs[0]?.qty ?? 1))} for {item.packs[0]?.size ?? unit} · {item.updated_at ? (isToday(item.updated_at) ? 'today' : fmtDateTime(item.updated_at)) : 'no rate yet'}
          </div>
        </div>
        {!item.in_stock && <span className="shrink-0 rounded-full bg-red-100 px-2 py-1 text-xs font-semibold text-red-700">Out of stock</span>}
      </div>
      <table className="mt-2 w-full text-sm">
        <thead><tr className="text-left text-[11px] text-neutral-500"><th className="font-medium">Pack</th><th className="font-medium">Buy</th><th className="font-medium">Customer</th><th className="font-medium">Margin</th></tr></thead>
        <tbody>
          {item.packs.map((k) => (
            <tr key={k.product_id} className="border-t border-neutral-100">
              <td className="py-1">{k.size}</td>
              <td>{money(k.cost)}</td>
              <td className="font-bold">{rupee(k.price)}{k.rule_price != null && k.rule_price !== k.price && <span className="ml-1 text-xs font-normal text-amber-700">(rule ₹{k.rule_price})</span>}</td>
              <td className={pct(k.price, k.cost) < 8 ? 'text-red-600' : 'text-green-700'}>{k.cost == null ? '—' : `${rupee(k.price - k.cost)} · ${pct(k.price, k.cost)}%`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex items-center gap-2 border-t border-neutral-100 pt-2">
        <span className="text-xs text-neutral-500">Own markup</span>
        <span className="relative">
          <input inputMode="decimal" value={m} onChange={(e) => setM(e.target.value.replace(/[^0-9.]/g, ''))} placeholder={slab != null ? `${slab}` : '—'} aria-label={`${item.name} markup`} className={`${lfieldBase} h-9 w-20 pr-6 text-sm`} />
          <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-neutral-400">%</span>
        </span>
        <button type="button" disabled={String(m) === String(own ?? '')} onClick={() => onMarkup(m)} className={`${lbtnOutline} min-h-9 px-3 text-sm`}>Save</button>
        <span className="ml-auto text-[11px] text-neutral-400">{own == null ? 'empty = slab' : <button type="button" onClick={() => onMarkup('')} className="underline">use slab</button>}</span>
      </div>
    </article>
  )
}

const KIND = { rate: 'Rate', stock: 'Stock', markup: 'Markup', rule: 'Rule put on all', shop: 'Shop' }

function Log({ log, items }) {
  // Rates are kept per kg; show them for the item's smallest pack (500 g), as the supplier writes them.
  const packOf = (name) => items.find((i) => i.name.toLowerCase() === String(name).toLowerCase())?.packs[0]
  const rateText = (l) => {
    const k = packOf(l.item)
    const q = l.unit === 'kg' || l.unit === 'pc' ? (k?.qty ?? 1) : 1
    const at = (v) => (v == null ? '—' : money(v * q))
    return <>{KIND.rate}: {at(l.old_rate)} → <b>{at(l.new_rate)}</b> for {k?.size ?? UNIT_WORD[l.unit] ?? 'kg'}</>
  }
  const [all, setAll] = useState(false)
  if (!log.length) return null
  const shown = all ? log : log.slice(0, 12)
  return (
    <section className={`${lcard} p-4`}>
      <h2 className="flex items-center gap-2 font-bold"><History size={18} /> What changed</h2>
      <ul className="mt-2 divide-y divide-neutral-100 text-sm">
        {shown.map((l) => (
          <li key={l.id} className="flex flex-wrap items-baseline gap-x-2 py-2">
            <span className="w-28 shrink-0 text-xs text-neutral-500">{fmtDateTime(l.at)}</span>
            {l.kind !== 'shop' && <span className="font-semibold">{l.item}</span>}
            <span className="text-neutral-600">
              {l.kind === 'rate' && rateText(l)}
              {l.kind === 'stock' && (l.in_stock ? <span className="text-green-700">Back in stock</span> : <span className="text-red-600">Out of stock</span>)}
              {l.kind === 'markup' && <>Markup {l.new_rate == null ? 'back to slab' : `${l.new_rate}%`}</>}
              {l.kind === 'rule' && KIND.rule}
              {l.kind === 'shop' && (l.in_stock ? <span className="text-green-700">Shop opened</span> : <span className="text-red-600">Shop closed: all out of stock</span>)}
            </span>
            {(l.prices ?? []).filter((p) => p.old_price !== p.new_price).map((p) => (
              <span key={p.size} className="rounded bg-neutral-100 px-1.5 text-xs">{p.size}: ₹{p.old_price} → ₹{p.new_price}</span>
            ))}
            <span className="ml-auto text-xs text-neutral-400">{l.by_name}</span>
          </li>
        ))}
      </ul>
      {log.length > 12 && <button type="button" onClick={() => setAll(!all)} className="mt-1 text-sm font-semibold underline">{all ? 'Show less' : `Show all ${log.length}`}</button>}
    </section>
  )
}

// Which products are on the supplier's list (vegetables first).
function Manage({ onChanged }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [err, setErr] = useState('')
  const { data: products = [], reload } = useData(() => (open ? adminSupplierProducts() : Promise.resolve([])), [open])
  const shown = (products ?? [])
    .filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => (a.category_id === 'vegetables' ? 0 : 1) - (b.category_id === 'vegetables' ? 0 : 1) || a.name.localeCompare(b.name))
  const toggle = async (p) => {
    setErr('')
    try {
      await adminSupplierManage(p.id, !p.managed)
      reload()
      onChanged()
    } catch (e) {
      setErr(e.message)
    }
  }
  return (
    <section className={`${lcard} p-4`}>
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 text-left font-bold"><ListPlus size={18} /> Items on the supplier's list <span className="ml-auto text-sm font-normal text-neutral-500">{open ? 'Close' : 'Open'}</span></button>
      {open && (
        <div className="mt-3">
          <p className="text-sm text-neutral-500">Tick what the supplier gives you. Packs with the same name (Onion 500 g and 1 kg) share one rate.</p>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products" className={`${lfieldBase} mt-2 w-full`} />
          {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
          <ul className="mt-2 max-h-96 divide-y divide-neutral-100 overflow-y-auto">
            {shown.map((p) => (
              <li key={p.id}>
                <label className="flex items-center gap-3 py-2 text-sm">
                  <input type="checkbox" checked={p.managed} onChange={() => toggle(p)} className="h-4 w-4 accent-neutral-900" />
                  {p.photo_url ? <img src={p.photo_url} alt="" className="h-8 w-8 rounded-lg object-cover" /> : <span className="h-8 w-8 rounded-lg bg-neutral-100" />}
                  <span className="flex-1">{p.name} <span className="text-neutral-500">{p.size}</span></span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
      <a href="/supplier" target="_blank" rel="noreferrer" className={`${lbtnOutline} mt-3 min-h-9 px-3 text-sm`}><ExternalLink size={15} /> Open the supplier page</a>
    </section>
  )
}
