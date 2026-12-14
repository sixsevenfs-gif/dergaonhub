import { useState } from 'react'
import { Check, ImageOff, Inbox, Phone, X } from 'lucide-react'
import { lbtn, lbtnOutline, lcard, lfield } from '../../../components/ui.js'
import { useData } from '../../../lib/useData.js'
import { useRole } from '../../../lib/role.js'
import { fmtDateTime, rupee } from '../../../lib/format.js'
import { REQUEST_KIND, REQUEST_STATUS, customerPrice, decideFoodRequest, foodPhotoUrl, foodRequests } from '../../../lib/foodRequests.js'
import { NeedsUpdate } from './FoodBits.jsx'

const TABS = [['pending', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Not approved'], ['all', 'All (60 days)']]
const DIET = { veg: '🟢 Veg', nonveg: '🔴 Non-veg', egg: '🟡 Egg', '': '—' }
const FIELDS = [
  ['name', 'Name'], ['section', 'Section'], ['diet', 'Type'], ['price', 'Price for Jholzo'], ['counter_price', 'Counter price'], ['shop_price', 'Shop price'],
  ['variants', 'Sizes'], ['packing_fee', 'Packing'], ['description', 'About'], ['photo', 'Photo'],
]

const money = (v) => (v == null || v === '' ? '—' : rupee(Number(v)))
function show(k, v) {
  if (k === 'diet') return DIET[v ?? ''] ?? v
  if (k === 'price' || k === 'counter_price' || k === 'shop_price' || k === 'packing_fee') return money(v)
  if (k === 'variants') return Array.isArray(v) && v.length ? v.map((s) => `${s.label} ${money(s.price)}${s.shop ? ` (shop ${money(s.shop)})` : ''}`).join(' · ') : '—'
  if (k === 'photo') return v ? 'New photo' : '—'
  return v || '—'
}

// Admin → Food → Requests (update 117): menu changes restaurants asked for in the Jholzo Restaurant app. Nothing
// reaches customers until the owner approves. The owner can fix the price before approving and leave a note.
export default function FoodRequests() {
  const { isOwner } = useRole()
  const [tab, setTab] = useState('pending')
  const { data: list, error, reload } = useData(() => foodRequests(tab), [tab])
  const [msg, setMsg] = useState(null)
  if (list === null) return <NeedsUpdate n="117" what="dish requests from the restaurant app" />

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-black"><Inbox className="text-red-600" /> Dish requests</h1>
        <p className="text-sm text-neutral-500">New dishes, price and photo changes, and removals that restaurants asked for in the Jholzo Restaurant app. Customers see a change only after you approve it. The price is the restaurant's price for Jholzo (what it gets); the app price adds its markup. The counter price is only for you to compare.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" onClick={() => { setMsg(null); setTab(k) }}
            className={`h-9 rounded-full px-4 text-sm font-bold ${tab === k ? 'bg-red-600 text-white' : 'border border-neutral-200 bg-white text-neutral-700'}`}>{label}</button>
        ))}
      </div>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
      {msg?.error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{msg.error}</p>}
      {msg?.ok && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{msg.ok}</p>}

      {list === undefined ? <p className="text-sm text-neutral-500">Loading…</p> : list.length === 0 ? (
        <div className={`${lcard} p-8 text-center`}>
          <p className="text-3xl">📭</p>
          <p className="mt-2 font-bold">{tab === 'pending' ? 'Nothing waiting' : 'No requests here'}</p>
          <p className="text-sm text-neutral-500">When a restaurant adds a dish or asks to change a price in its app, it shows here and on Telegram.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {list.map((q) => <RequestCard key={q.id} q={q} canDecide={isOwner && q.status === 'pending'} onDone={(ok) => { setMsg({ ok }); reload() }} onError={(e) => setMsg({ error: e })} />)}
        </ul>
      )}
    </div>
  )
}

function RequestCard({ q, canDecide, onDone, onError }) {
  const p = q.payload ?? {}
  const before = q.now ?? q.before ?? {}
  const [st, tone] = REQUEST_STATUS[q.status] ?? [q.status, 'bg-neutral-100']
  const [price, setPrice] = useState(p.price ?? '')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const sized = Array.isArray(p.variants) && p.variants.length > 0
  const hasPrice = q.kind === 'new' ? !sized : 'price' in p && !sized
  const keys = q.kind === 'new' ? FIELDS.map(([k]) => k).filter((k) => k in p) : Object.keys(p)
  const photo = foodPhotoUrl(p.photo)
  const oldPhoto = foodPhotoUrl(before.photo)
  const appPrice = customerPrice(price === '' ? null : price, q.deal_type, q.deal_value)

  async function decide(approve) {
    if (!approve && !note.trim()) { onError('Write a short note so the restaurant knows why (it shows in their app).'); return }
    setBusy(approve ? 'yes' : 'no')
    try {
      let edit = null
      if (approve && hasPrice) {
        edit = {}
        if (String(price) !== String(p.price ?? '')) edit.price = price === '' ? null : Number(price)
        if (!Object.keys(edit).length) edit = null
      }
      await decideFoodRequest(q.id, approve, note.trim(), edit)
      onDone(approve ? `Approved: ${p.name || before.name}. Customers see it within a minute.` : 'Not approved. The restaurant sees your note in its app.')
    } catch (e) {
      onError(e.message)
    } finally {
      setBusy('')
    }
  }

  return (
    <li className={`${lcard} p-4`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-black uppercase text-red-700">{REQUEST_KIND[q.kind] ?? q.kind}</span>
        <span className="font-black">{p.name || before.name || q.before?.name || 'Dish'}</span>
        <span className="text-sm text-neutral-500">· {q.restaurant}</span>
        <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-bold ${tone}`}>{st}</span>
      </div>
      <p className="mt-0.5 flex items-center gap-1 text-xs text-neutral-500">
        {fmtDateTime(q.created_at)}{q.asked_phone && <> · <Phone size={11} /> <a href={`tel:${q.asked_phone}`} className="underline">{q.asked_phone}</a></>}
        {q.deal_type === 'markup' && q.deal_value > 0 && <> · markup {Number(q.deal_value)}%</>}
      </p>

      <div className="mt-3 flex flex-wrap gap-4">
        {q.kind !== 'remove' && (photo || oldPhoto) && (
          <div className="flex gap-2">
            {q.kind === 'change' && 'photo' in p && (oldPhoto ? <img src={oldPhoto} alt="Before" className="h-24 w-24 rounded-xl object-cover opacity-70" /> : <span className="flex h-24 w-24 items-center justify-center rounded-xl bg-neutral-100 text-neutral-400"><ImageOff /></span>)}
            {photo && <a href={photo} target="_blank" rel="noreferrer"><img src={photo} alt="New" className="h-24 w-24 rounded-xl object-cover ring-2 ring-red-500" /></a>}
          </div>
        )}
        <table className="min-w-[260px] flex-1 text-sm">
          <tbody>
            {q.kind === 'remove' ? (
              <tr><td className="py-1 text-red-700">Take <b>{before.name}</b> ({before.section || 'no section'}, {show('price', before.price)}) off the menu.</td></tr>
            ) : keys.map((k) => {
              const label = FIELDS.find(([f]) => f === k)?.[1] ?? k
              return (
                <tr key={k} className="border-t border-neutral-100 first:border-0">
                  <td className="w-36 py-1 pr-2 text-neutral-500">{label}</td>
                  {q.kind === 'change' && <td className="py-1 pr-2 text-neutral-400 line-through">{show(k, before[k])}</td>}
                  <td className="py-1 font-semibold">{show(k, p[k])}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {q.note && <p className="mt-3 rounded-xl bg-neutral-50 p-2 text-sm"><b>Your note:</b> {q.note}</p>}

      {canDecide && (
        <div className="mt-3 space-y-2 rounded-xl bg-neutral-50 p-3">
          {hasPrice && (
            <div className="flex flex-wrap items-end gap-3 text-sm">
              <label className="block">Price for Jholzo<input type="number" min="1" value={price} onChange={(e) => setPrice(e.target.value)} className={`${lfield} mt-1 h-10 w-28`} /></label>
              {p.counter_price != null && <p className="pb-2 text-neutral-500">Their counter: <b>{rupee(Number(p.counter_price))}</b></p>}
              {appPrice != null && <p className="pb-2 text-neutral-600">Customers will see <b>{rupee(appPrice)}</b></p>}
            </div>
          )}
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Note for the restaurant (needed to refuse)" className={`${lfield} h-10`} />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!!busy} onClick={() => decide(true)} className={`${lbtn} bg-emerald-600 text-white`}><Check size={16} /> {busy === 'yes' ? 'Approving…' : q.kind === 'remove' ? 'Approve and remove' : 'Approve'}</button>
            <button type="button" disabled={!!busy} onClick={() => decide(false)} className={`${lbtnOutline} text-red-700`}><X size={16} /> {busy === 'no' ? 'Saving…' : 'Not approved'}</button>
          </div>
        </div>
      )}
    </li>
  )
}
