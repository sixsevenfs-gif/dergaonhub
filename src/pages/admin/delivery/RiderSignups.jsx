import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bike, Check, FileText, Phone, Undo2, UserRound } from 'lucide-react'
import { lbtn, lbtnOutline, lcard, lfield } from '../../../components/ui.js'
import { useData } from '../../../lib/useData.js'
import { useRole } from '../../../lib/role.js'
import { fmtDateTime } from '../../../lib/format.js'
import { DOC_LABEL, RIDER_STATUS, decideRider, riderApplications, riderDocLinks } from '../../../lib/riderDesk.js'
import { NeedsUpdate } from '../food/FoodBits.jsx'

const TABS = [['submitted', 'Waiting'], ['rejected', 'Sent back'], ['approved', 'Approved'], ['draft', 'Still filling in'], ['all', 'All']]

// Admin → Delivery → Sign-ups (update 119): people who filled "Become a Jholzo rider" in the Partner app.
// Approving makes their login an active rider at once (their app opens Home); sending back shows the note in the app.
export default function RiderSignups({ embedded = false }) {
  const { isOwner } = useRole()
  const [tab, setTab] = useState('submitted')
  const { data: list, error, reload } = useData(() => riderApplications(tab), [tab])
  const [msg, setMsg] = useState(null)
  if (list === null) return <NeedsUpdate n="119" what="rider sign-ups from the Partner app" />

  return (
    <div className="space-y-4">
      {!embedded && <div>
        <h1 className="flex items-center gap-2 text-2xl font-black"><Bike /> Rider sign-ups</h1>
        <p className="text-sm text-neutral-500">From "Become a Jholzo rider" in the Partner app. They give their name and an SOS number (the phone is checked by OTP). Call them, check them, then approve. Approved riders can go online straight away.</p>
      </div>}
      <div className="flex flex-wrap gap-2">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" onClick={() => { setMsg(null); setTab(k) }}
            className={`h-9 rounded-full px-4 text-sm font-bold ${tab === k ? 'bg-neutral-900 text-white' : 'border border-neutral-200 bg-white text-neutral-700'}`}>{label}</button>
        ))}
      </div>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
      {msg?.error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{msg.error}</p>}
      {msg?.ok && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{msg.ok} {msg.riders && <Link to="/admin/riders" className="font-bold underline">Open Riders</Link>}</p>}
      {list === undefined ? <p className="text-sm text-neutral-500">Loading…</p> : list.length === 0 ? (
        <div className={`${lcard} p-8 text-center`}>
          <p className="text-3xl">🛵</p>
          <p className="mt-2 font-bold">{tab === 'submitted' ? 'Nothing waiting' : 'None here'}</p>
          <p className="text-sm text-neutral-500">Riders sign up from the Jholzo Partner app. New ones show here.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {list.map((a) => <Signup key={a.id} a={a} isOwner={isOwner} onDone={(m) => { setMsg(m); reload() }} onError={(e) => setMsg({ error: e })} />)}
        </ul>
      )}
    </div>
  )
}

function Signup({ a, isOwner, onDone, onError }) {
  const [open, setOpen] = useState(a.status === 'submitted')
  const [links, setLinks] = useState({})
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const [st, tone] = RIDER_STATUS[a.status] ?? [a.status, 'bg-neutral-100']
  const docs = a.docs ?? []
  const canDecide = isOwner && (a.status === 'submitted' || a.status === 'rejected')

  useEffect(() => {
    let live = true
    riderDocLinks([a.photo, ...(open ? docs.map((d) => d.path) : [])]).then((l) => live && setLinks(l))
    return () => { live = false }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  async function decide(approve) {
    if (!approve && !note.trim()) { onError('Write what they should fix; it shows in their app.'); return }
    setBusy(approve ? 'yes' : 'no')
    try {
      await decideRider(a.id, approve, note.trim())
      onDone(approve ? { ok: `${a.name || 'Rider'} approved. Their Partner app now opens Home and they can go online.`, riders: true }
        : { ok: 'Sent back. They see your note in the Partner app and can send again.' })
    } catch (e) {
      onError(e.message)
    } finally {
      setBusy('')
    }
  }

  const row = (label, value) => (
    <div className="flex gap-2 py-0.5"><span className="w-36 shrink-0 text-neutral-500">{label}</span><span className="font-medium">{value || '—'}</span></div>
  )

  return (
    <li className={`${lcard} p-4`}>
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 text-left">
        {links[a.photo] ? <img src={links[a.photo]} alt="" className="h-12 w-12 rounded-full object-cover" />
          : <span className="flex h-12 w-12 items-center justify-center rounded-full bg-neutral-100"><UserRound className="text-neutral-400" /></span>}
        <span className="min-w-0 flex-1">
          <span className="block text-lg font-black">{a.name || 'No name yet'}</span>
          <span className="flex flex-wrap items-center gap-1 text-xs text-neutral-500">
            <Phone size={11} /> {a.phone}{a.area && <> · {a.area}</>}{a.submitted_at && <> · sent {fmtDateTime(a.submitted_at)}</>}
          </span>
        </span>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${tone}`}>{st}</span>
      </button>

      {open && (
        <div className="mt-3 space-y-4 text-sm">
          <div className="flex flex-wrap gap-2">
            <a href={`tel:${a.phone}`} className={`${lbtnOutline} h-9`}><Phone size={14} /> Call {a.phone}</a>
            {a.emergency_phone && <a href={`tel:${a.emergency_phone}`} className={`${lbtnOutline} h-9`}><Phone size={14} /> Emergency contact</a>}
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              {row('Date of birth', a.dob)}
              {row('Address', [a.address, a.area].filter(Boolean).join(', '))}
              {row('Languages', (a.languages ?? []).join(', '))}
              {row('Aadhaar', a.aadhaar_last4 ? `XXXX XXXX ${a.aadhaar_last4}` : '')}
              {row('PAN', a.pan_number)}
            </div>
            <div>
              {row('Licence', a.licence_number)}
              {row('Bike number', a.bike_number)}
              {row('SOS number', a.emergency_phone ? `${a.emergency_name ? `${a.emergency_name}${a.emergency_relation ? ` (${a.emergency_relation})` : ''} · ` : ''}${a.emergency_phone}` : '')}
              {row('UPI', a.upi_id)}
              {row('Rider terms', a.agreed_at ? `Agreed (${a.terms_version}) ${fmtDateTime(a.agreed_at)}` : 'Not agreed')}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {a.photo && (
              <a href={links[a.photo] || undefined} target="_blank" rel="noreferrer" className="flex w-28 flex-col items-center gap-1 overflow-hidden rounded-xl border border-neutral-200 bg-neutral-50 pb-1 text-xs font-bold">
                {links[a.photo] ? <img src={links[a.photo]} alt="Photo" className="h-24 w-full object-cover" /> : <FileText className="my-8 text-neutral-400" />}
                Photo
              </a>
            )}
            {docs.map((d, i) => (
              <a key={`${d.path}${i}`} href={links[d.path] || undefined} target="_blank" rel="noreferrer"
                className="flex w-28 flex-col items-center gap-1 overflow-hidden rounded-xl border border-neutral-200 bg-neutral-50 pb-1 text-xs font-bold">
                {links[d.path] ? <img src={links[d.path]} alt={DOC_LABEL[d.kind] ?? d.kind} className="h-24 w-full object-cover" /> : <FileText className="my-8 text-neutral-400" />}
                {DOC_LABEL[d.kind] ?? d.kind}
              </a>
            ))}
            {docs.length === 0 && <p className="text-neutral-500">No document photos.</p>}
          </div>
          <p className="text-xs text-neutral-500">Tap a photo to open it full size. Links work for 6 hours.</p>

          {a.note && <p className="rounded-xl bg-neutral-50 p-2"><b>Your note:</b> {a.note}</p>}

          {canDecide && (
            <div className="space-y-2 rounded-xl bg-neutral-50 p-3">
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Note for the rider (needed to send back: what to fix)" className={`${lfield} h-10`} />
              <div className="flex flex-wrap gap-2">
                {a.status === 'submitted' && <button type="button" disabled={!!busy} onClick={() => decide(true)} className={`${lbtn} bg-emerald-600 text-white`}><Check size={16} /> {busy === 'yes' ? 'Approving…' : 'Approve rider'}</button>}
                <button type="button" disabled={!!busy} onClick={() => decide(false)} className={`${lbtnOutline} text-red-700`}><Undo2 size={16} /> {busy === 'no' ? 'Saving…' : 'Send back to fix'}</button>
              </div>
            </div>
          )}
        </div>
      )}
    </li>
  )
}
