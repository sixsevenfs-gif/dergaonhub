import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, FileText, MapPin, Phone, Store, Undo2 } from 'lucide-react'
import { lbtn, lbtnOutline, lcard, lfield } from '../../../components/ui.js'
import { useData } from '../../../lib/useData.js'
import { useRole } from '../../../lib/role.js'
import { fmtDateTime, rupee } from '../../../lib/format.js'
import { APPLICATION_STATUS, applicationPaperLinks, customerPrice, decideApplication, foodPhotoUrl, restaurantApplications } from '../../../lib/foodRequests.js'
import { NeedsUpdate } from './FoodBits.jsx'

const TABS = [['submitted', 'Waiting'], ['rejected', 'Sent back'], ['approved', 'Approved'], ['draft', 'Still filling in'], ['all', 'All']]
const PAPER = { fssai: 'FSSAI', gst: 'GST', upi: 'UPI QR', menu: 'Menu card', shop: 'Shop', other: 'Other' }
const PAY = { pickup: 'At pickup (rider pays)', daily: 'Every day', weekly: 'Every week', '': '—' }
const FOOD = { veg: 'Veg only', nonveg: 'Non-veg only', both: 'Veg and non-veg', '': '—' }

// Admin → Food → Applications (update 118): restaurants that filled the "Join Jholzo" form in the Jholzo Restaurant
// app. Approving makes the restaurant (Agreed, not shown to customers yet), its menu, papers and app login; then
// check it in Restaurants and turn it Live.
export default function FoodApplications({ embedded = false }) {
  const { isOwner } = useRole()
  const [tab, setTab] = useState('submitted')
  const { data: list, error, reload } = useData(() => restaurantApplications(tab), [tab])
  const [msg, setMsg] = useState(null)
  if (list === null) return <NeedsUpdate n="118" what="restaurants joining from the app" />

  return (
    <div className="space-y-4">
      {!embedded && <div>
        <h1 className="flex items-center gap-2 text-2xl font-black"><Store className="text-red-600" /> New restaurants</h1>
        <p className="text-sm text-neutral-500">Restaurants that asked to join from the Jholzo Restaurant app (Join Jholzo). Call them, check the papers, then approve with the deal. Approving makes the restaurant as Agreed; customers see it only after you turn it Live.</p>
      </div>}
      <div className="flex flex-wrap gap-2">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" onClick={() => { setMsg(null); setTab(k) }}
            className={`h-9 rounded-full px-4 text-sm font-bold ${tab === k ? 'bg-red-600 text-white' : 'border border-neutral-200 bg-white text-neutral-700'}`}>{label}</button>
        ))}
      </div>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
      {msg?.error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{msg.error}</p>}
      {msg?.ok && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{msg.ok} {msg.id && <Link to={`/admin/food/restaurants/${msg.id}`} className="font-bold underline">Open the restaurant</Link>}</p>}
      {list === undefined ? <p className="text-sm text-neutral-500">Loading…</p> : list.length === 0 ? (
        <div className={`${lcard} p-8 text-center`}>
          <p className="text-3xl">🏪</p>
          <p className="mt-2 font-bold">{tab === 'submitted' ? 'Nothing waiting' : 'None here'}</p>
          <p className="text-sm text-neutral-500">Restaurants join from the Jholzo Restaurant app. New ones show here and on Telegram.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {list.map((a) => <Application key={a.id} a={a} isOwner={isOwner} onDone={(m) => { setMsg(m); reload() }} onError={(e) => setMsg({ error: e })} />)}
        </ul>
      )}
    </div>
  )
}

function Application({ a, isOwner, onDone, onError }) {
  const [open, setOpen] = useState(a.status === 'submitted')
  const [links, setLinks] = useState({})
  const [deal, setDeal] = useState('markup')
  const [value, setValue] = useState(15)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const [st, tone] = APPLICATION_STATUS[a.status] ?? [a.status, 'bg-neutral-100']
  const papers = a.papers ?? []
  const menu = a.menu ?? []
  const canDecide = isOwner && (a.status === 'submitted' || a.status === 'rejected')

  useEffect(() => {
    if (!open) return
    let live = true
    applicationPaperLinks(papers.map((p) => p.path)).then((l) => live && setLinks(l))
    return () => { live = false }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  async function decide(approve) {
    if (!approve && !note.trim()) { onError('Write what they should fix; it shows in their app.'); return }
    setBusy(approve ? 'yes' : 'no')
    try {
      const r = await decideApplication(a.id, approve, note.trim(), deal, value)
      onDone(approve ? { ok: `${a.name} approved with ${r.dishes} dishes. Their app now opens Orders. Check the restaurant and turn it Live.`, id: r.restaurant_id }
        : { ok: 'Sent back. They see your note in the app and can send again.' })
    } catch (e) {
      onError(e.message)
    } finally {
      setBusy('')
    }
  }

  const row = (label, value) => (
    <div className="flex gap-2 py-0.5"><span className="w-32 shrink-0 text-neutral-500">{label}</span><span className="font-medium">{value || '—'}</span></div>
  )

  return (
    <li className={`${lcard} p-4`}>
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full flex-wrap items-center gap-2 text-left">
        <span className="text-lg font-black">{a.name || 'No name yet'}</span>
        <span className="text-sm text-neutral-500">· {a.owner_name || '—'} · {a.area || a.address}</span>
        <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-bold ${tone}`}>{st}</span>
      </button>
      <p className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-neutral-500">
        <Phone size={11} /> <a href={`tel:${a.phone}`} className="underline">{a.phone}</a>
        {a.whatsapp && a.whatsapp !== a.phone && <> · WhatsApp <a href={`https://wa.me/91${a.whatsapp}`} target="_blank" rel="noreferrer" className="underline">{a.whatsapp}</a></>}
        {a.submitted_at && <> · sent {fmtDateTime(a.submitted_at)}</>}
      </p>

      {open && (
        <div className="mt-3 space-y-4 text-sm">
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              {row('Address', `${a.address}${a.area ? `, ${a.area}` : ''}`)}
              {row('Map', a.lat != null ? <a href={`https://maps.google.com/?q=${a.lat},${a.lng}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-red-700 underline"><MapPin size={13} /> Open the pin</a> : 'No pin')}
              {row('Makes', (a.cuisines ?? []).join(', '))}
              {row('Food', FOOD[a.food_type ?? ''])}
              {row('Open', `${a.opens_at}–${a.closes_at}${a.closed_on ? ` · off ${a.closed_on}` : ''}`)}
              {row('Ready in', a.prep_minutes ? `${a.prep_minutes} min` : '')}
              {row('Packing', a.packing_fee != null ? rupee(a.packing_fee) : '')}
            </div>
            <div>
              {row('FSSAI', `${a.fssai_number}${a.fssai_expiry ? ` · till ${a.fssai_expiry}` : ''}`)}
              {row('GST', a.gst_number)}
              {row('UPI', a.upi_id)}
              {row('Paid', PAY[a.pay_when ?? ''])}
              {row('Agreement', a.agreed_at ? `Agreed (${a.agreement_version}) ${fmtDateTime(a.agreed_at)}` : 'Not agreed')}
            </div>
          </div>

          {(papers.length > 0 || (a.photos ?? []).length > 0) && (
            <div className="flex flex-wrap gap-2">
              {papers.map((p, i) => (
                <a key={`${p.path}${i}`} href={links[p.path] || undefined} target="_blank" rel="noreferrer"
                  className="flex h-24 w-24 flex-col items-center justify-center gap-1 overflow-hidden rounded-xl border border-neutral-200 bg-neutral-50 text-xs font-bold">
                  {links[p.path] ? <img src={links[p.path]} alt={PAPER[p.kind]} className="h-16 w-full object-cover" /> : <FileText className="text-neutral-400" />}
                  {PAPER[p.kind] ?? p.kind}
                </a>
              ))}
              {(a.photos ?? []).map((p) => <a key={p} href={foodPhotoUrl(p)} target="_blank" rel="noreferrer"><img src={foodPhotoUrl(p)} alt="Shop" className="h-24 w-24 rounded-xl object-cover" /></a>)}
            </div>
          )}

          <div>
            <p className="mb-1 font-bold">Menu · {menu.length} dishes</p>
            {menu.length === 0 ? <p className="text-neutral-500">No dishes typed; see the menu card photos.</p> : (
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-neutral-500"><th className="py-1">Dish</th><th>Section</th><th>For Jholzo</th><th>Counter</th><th>App price</th></tr></thead>
                <tbody>
                  {menu.map((d, i) => (
                    <tr key={i} className="border-t border-neutral-100">
                      <td className="py-1">{d.diet === 'veg' ? '🟢' : d.diet === 'nonveg' ? '🔴' : d.diet === 'egg' ? '🟡' : ''} {d.name}</td>
                      <td>{d.section}</td>
                      <td>{d.variants?.length ? d.variants.map((v) => `${v.label} ${rupee(v.price)}`).join(' · ') : rupee(d.price)}</td>
                      <td className="text-neutral-500">{d.counter_price ? rupee(d.counter_price) : '—'}</td>
                      <td className="font-semibold">{d.variants?.length ? d.variants.map((v) => rupee(customerPrice(v.price, deal, value))).join(' · ') : rupee(customerPrice(d.price, deal, value))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {a.note && <p className="rounded-xl bg-neutral-50 p-2"><b>Your note:</b> {a.note}</p>}

          {canDecide && (
            <div className="space-y-2 rounded-xl bg-neutral-50 p-3">
              <div className="flex flex-wrap items-end gap-3">
                <label className="block">Deal
                  <select value={deal} onChange={(e) => setDeal(e.target.value)} className={`${lfield} mt-1 h-10 w-40`}>
                    <option value="markup">Markup %</option><option value="commission">Commission %</option><option value="monthly">Monthly fee ₹</option>
                  </select>
                </label>
                <label className="block">{deal === 'monthly' ? '₹ a month' : '%'}
                  <input type="number" min="0" value={value} onChange={(e) => setValue(e.target.value)} className={`${lfield} mt-1 h-10 w-24`} />
                </label>
              </div>
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Note for them (needed to send back: what to fix)" className={`${lfield} h-10`} />
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={!!busy} onClick={() => decide(true)} className={`${lbtn} bg-emerald-600 text-white`}><Check size={16} /> {busy === 'yes' ? 'Approving…' : 'Approve and make the restaurant'}</button>
                <button type="button" disabled={!!busy} onClick={() => decide(false)} className={`${lbtnOutline} text-red-700`}><Undo2 size={16} /> {busy === 'no' ? 'Saving…' : 'Send back to fix'}</button>
              </div>
            </div>
          )}
          {a.status === 'approved' && a.restaurant_id && <Link to={`/admin/food/restaurants/${a.restaurant_id}`} className="font-bold text-red-700 underline">Open the restaurant in the Food Desk</Link>}
        </div>
      )}
    </li>
  )
}
