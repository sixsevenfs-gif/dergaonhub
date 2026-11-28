import { useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Search, Sparkles, Trash2 } from 'lucide-react'
import Toggle from '../../components/Toggle.jsx'
import { lbtn, lcard, lfield } from '../../components/ui.js'
import { CategoryIcon } from '../../components/icons.jsx'
import { listProducts } from '../../lib/store.js'
import { useData } from '../../lib/useData.js'
import { rupee } from '../../lib/format.js'
import { DEAL_DEFAULTS, dealLive, loadDeal, saveDeal, timeLeft } from '../../lib/deal.js'

// Owner: the ₹1 deal for grocery (update 081). Once a customer's items reach the unlock amount, they may add ONE
// of these items, one piece, for the deal price. The apps show it on Home and in the cart; the bill has its own line.
const RUN_FOR = [[2, '2 hours'], [4, '4 hours'], [6, '6 hours'], [12, '12 hours'], [24, '1 day'], [72, '3 days'], [0, 'Until I switch it off']]
const UNLOCK = [299, 499, 699, 999]
const pad = (n) => String(n).padStart(2, '0')
const toLocal = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const whenText = (iso) => new Date(iso).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

export default function AdminDeal() {
  const { data, reload } = useData(loadDeal)
  if (data === null) {
    return (
      <div className="space-y-3">
        <h1 className="text-2xl font-black">₹1 deal</h1>
        <p className={`${lcard} p-4 text-sm`}>Run database update <b>081</b> in Supabase → SQL Editor first.</p>
      </div>
    )
  }
  if (!data) return null
  return <Form key={JSON.stringify(data)} saved={data} onSaved={reload} />
}

function Form({ saved, onSaved }) {
  const [v, setV] = useState({ ...DEAL_DEFAULTS, ...saved })
  const [runFor, setRunFor] = useState(null) // hours picked now (0 = no end); null: keep the saved end
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [, tick] = useState(0)
  const { data: products } = useData(() => listProducts())
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30000)
    return () => clearInterval(t)
  }, [])

  const byId = useMemo(() => new Map((products ?? []).map((p) => [p.id, p])), [products])
  const picked = v.deal_items.map((id) => byId.get(id)).filter(Boolean)
  const set = (patch) => {
    setV({ ...v, ...patch })
    setMsg(null)
  }
  const endsAt = runFor === null ? v.deal_ends_at : runFor === 0 ? null : new Date(Date.now() + runFor * 3600000).toISOString()
  const live = dealLive({ ...v, deal_ends_at: endsAt })
  const savedLive = dealLive(saved)
  const query = q.trim().toLowerCase()
  const results = query.length >= 2
    ? (products ?? []).filter((p) => p.available && !v.deal_items.includes(p.id) && `${p.name} ${p.size}`.toLowerCase().includes(query)).slice(0, 12)
    : []

  function move(i, d) {
    const list = [...v.deal_items]
    const j = i + d
    if (j < 0 || j >= list.length) return
    ;[list[i], list[j]] = [list[j], list[i]]
    set({ deal_items: list })
  }

  async function save() {
    setBusy(true)
    setMsg(null)
    try {
      await saveDeal({ ...v, deal_ends_at: endsAt })
      setMsg({ ok: v.deal_on ? 'Saved. The deal shows in the apps within a minute.' : 'Saved. The deal is off.' })
      setRunFor(null)
      onSaved()
    } catch (err) {
      setMsg({ error: err.message })
    }
    setBusy(false)
  }

  const chip = (on) => `h-9 rounded-full border px-3 text-sm font-semibold ${on ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300 bg-white'}`
  const price = Number(v.deal_price) || 0

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black"><Sparkles className="text-amber-500" size={24} /> {rupee(price)} deal</h1>
          <p className="text-sm text-neutral-600">
            When a customer's items reach {rupee(Number(v.deal_unlock_at) || 0)}, they can add <b>one</b> of these items for {rupee(price)}.
            It shows on the app's Home and in the cart, and as its own line on the bill.
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold ${savedLive ? 'bg-green-100 text-green-800' : 'bg-neutral-100 text-neutral-600'}`}>
          {savedLive ? (saved.deal_ends_at ? `Live · ${timeLeft(saved.deal_ends_at)} left` : 'Live') : saved.deal_on && saved.deal_ends_at ? 'Ended' : 'Off'}
        </span>
      </div>

      <div className={`${lcard} space-y-4 p-4`}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="font-bold">Deal on</p>
            <p className="text-xs text-neutral-500">Off: the apps hide it at once. Orders already placed keep their deal item.</p>
          </div>
          <Toggle checked={!!v.deal_on} onChange={(on) => set({ deal_on: on })} label="Deal on" />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="text-sm font-semibold">Deal price</span>
            <div className="relative mt-1">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 font-semibold text-neutral-500">₹</span>
              <input inputMode="decimal" className={`${lfield} pl-7 text-lg font-bold`} value={v.deal_price} onChange={(e) => set({ deal_price: e.target.value.replace(/[^0-9.]/g, '') })} />
            </div>
            <span className="mt-1 block text-xs text-neutral-500">Usually ₹1. One piece per order.</span>
          </label>
          <div>
            <span className="text-sm font-semibold">Unlocks when the items reach</span>
            <div className="relative mt-1">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 font-semibold text-neutral-500">₹</span>
              <input inputMode="numeric" className={`${lfield} pl-7 text-lg font-bold`} value={v.deal_unlock_at} onChange={(e) => set({ deal_unlock_at: e.target.value.replace(/[^0-9]/g, '') })} />
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {UNLOCK.map((n) => <button key={n} type="button" onClick={() => set({ deal_unlock_at: n })} className={chip(Number(v.deal_unlock_at) === n)}>₹{n}</button>)}
            </div>
            <span className="mt-1 block text-xs text-neutral-500">The deal item itself doesn't count, nor delivery or packaging.</span>
          </div>
        </div>

        <div>
          <span className="text-sm font-semibold">How long it runs</span>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {RUN_FOR.map(([h, label]) => <button key={h} type="button" onClick={() => { setRunFor(h); setMsg(null) }} className={chip(runFor === h)}>{label}</button>)}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-xs text-neutral-500">Or ends on</span>
            <input type="datetime-local" className={`${lfield} max-w-[240px]`} value={toLocal(endsAt)}
              onChange={(e) => { set({ deal_ends_at: e.target.value ? new Date(e.target.value).toISOString() : null }); setRunFor(null) }} />
          </div>
          <p className="mt-1 text-xs text-neutral-500">
            {endsAt ? `Ends ${whenText(endsAt)}${new Date(endsAt) > new Date() ? ` (${timeLeft(endsAt)} from now)` : ' (already passed)'}. The apps show a countdown.` : 'No end time: it runs until you switch it off.'}
          </p>
        </div>
      </div>

      <div className={`${lcard} space-y-3 p-4`}>
        <div className="flex items-center justify-between">
          <p className="font-bold">Deal items ({picked.length})</p>
          <span className="text-xs text-neutral-500">The customer picks one. 4–8 items look best.</span>
        </div>
        {picked.length === 0 && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">No items yet. Search below and add the items customers can pick for {rupee(price)}.</p>}
        <ul className="divide-y divide-neutral-100">
          {picked.map((p, i) => (
            <li key={p.id} className="flex items-center gap-3 py-2">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-neutral-50">
                {p.photo_url ? <img src={p.photo_url} alt="" className="h-full w-full object-contain" /> : <CategoryIcon id={p.category_id} size={20} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{p.name} <span className="font-normal text-neutral-500">{p.size}</span></span>
                <span className="text-xs">
                  <b className="text-green-700">{rupee(price)}</b> <span className="text-neutral-400 line-through">{rupee(p.price)}</span>
                  <span className="text-neutral-500"> · customer saves {rupee(Math.max(0, p.price - price))}</span>
                  {!p.available && <span className="font-semibold text-red-600"> · out of stock (hidden in the app)</span>}
                </span>
              </span>
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className="grid h-8 w-8 place-items-center rounded-full border border-neutral-200 disabled:opacity-30" aria-label="Move up"><ArrowUp size={14} /></button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === picked.length - 1} className="grid h-8 w-8 place-items-center rounded-full border border-neutral-200 disabled:opacity-30" aria-label="Move down"><ArrowDown size={14} /></button>
              <button type="button" onClick={() => set({ deal_items: v.deal_items.filter((x) => x !== p.id) })} className="grid h-8 w-8 place-items-center rounded-full border border-red-200 text-red-600" aria-label="Remove"><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
        {picked.length < 20 && (
          <div>
            <label className="relative block">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a product to add (e.g. potato, kurkure)" className={`${lfield} pl-9`} />
            </label>
            {results.length > 0 && (
              <ul className="mt-2 max-h-72 divide-y divide-neutral-100 overflow-y-auto rounded-xl border border-neutral-200">
                {results.map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => { set({ deal_items: [...v.deal_items, p.id] }); setQ('') }} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-neutral-50">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-neutral-50">
                        {p.photo_url ? <img src={p.photo_url} alt="" className="h-full w-full object-contain" /> : <CategoryIcon id={p.category_id} size={16} />}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm">{p.name} <span className="text-neutral-500">{p.size}</span></span>
                      <span className="text-sm font-semibold">{rupee(p.price)}</span>
                      <Plus size={16} className="text-green-700" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {query.length >= 2 && results.length === 0 && <p className="mt-2 text-xs text-neutral-500">No product matches (or it is already in the deal, or out of stock).</p>}
          </div>
        )}
      </div>

      {v.deal_on && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          <p className="font-bold">Customers will see</p>
          <p className="mt-1">"Add items worth {rupee(Number(v.deal_unlock_at) || 0)} and get any one of these for {rupee(price)}"{endsAt ? `, with ${timeLeft(endsAt) || '0m'} left on the timer` : ''}.</p>
          {!live && <p className="mt-1 font-semibold text-red-700">{!v.deal_items.length ? 'Add items first.' : 'The end time has passed: pick how long it runs.'}</p>}
        </div>
      )}

      {msg?.error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{msg.error}</p>}
      {msg?.ok && <p className="rounded-xl bg-green-50 p-3 text-sm text-green-800">{msg.ok}</p>}
      <button type="button" disabled={busy} onClick={save} className={`${lbtn} w-full bg-neutral-900 text-white`}>{busy ? 'Saving…' : 'Save'}</button>
      <p className="text-xs text-neutral-500">Works in the apps from iPhone 1.1 and Android 1.1.1. The website shop doesn't show the deal.</p>
    </div>
  )
}
