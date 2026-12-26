import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, Clock, Phone, Search, Utensils } from 'lucide-react'
import { store } from '../admin/food/desk/store.js'
import { closeRestaurant, openRestaurant } from '../../lib/manager.js'
import { fmtTime } from '../../lib/format.js'
import { useAutoRefresh } from '../../lib/useAutoRefresh.js'
import { DEMO_MODE } from '../../config.js'
import { ErrorNote, Sheet, Switch, box, green, input, plain, red, small, toast, useRun } from './bits.jsx'

const ready = (r) => !!r.fssai_number?.trim()
const isOn = (r) => r.status === 'live' && ready(r)
const clock = (iso) => new Date(iso).toLocaleString('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit' })
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

// Every restaurant with one big switch, its timings and its menu.
export default function Shops() {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const load = useCallback(() => store.listRestaurants().then((r) => { setRows(r); setError('') }).catch((e) => setError(e.message)), [])
  useEffect(() => { load() }, [load])
  useAutoRefresh(load, 60_000)

  const s = q.trim().toLowerCase()
  const all = (rows ?? []).filter((r) => r.status !== 'dropped' && (!s || `${r.name} ${r.phone}`.toLowerCase().includes(s))).sort((a, b) => (a.name || '').localeCompare(b.name || ''))
  const inApp = all.filter((r) => ['live', 'paused'].includes(r.status) && ready(r))
  const others = all.filter((r) => !inApp.includes(r))
  const on = inApp.filter(isOn).length

  return (
    <div className="space-y-4">
      <p className="px-1 text-[15px] text-neutral-700">{rows ? <><b>{on} on</b>, {inApp.length - on} off. Switch one off and customers can't order from it.</> : 'Loading…'}</p>
      <label className="relative block">
        <Search size={19} className="absolute left-4 top-1/2 -translate-y-1/2 text-neutral-500" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a restaurant" aria-label="Find a restaurant" className={`${input} pl-12`} />
      </label>
      <ErrorNote text={error} />
      <ul className="space-y-3">{inApp.map((r) => <Shop key={r.id} r={r} done={load} />)}</ul>
      {rows && !inApp.length && <p className={`${box} p-6 text-center text-neutral-600`}>{s ? 'No restaurant with this name.' : 'No restaurant is in the app yet.'}</p>}
      {others.length > 0 && (
        <section className="space-y-2">
          <h2 className="px-1 pt-2 text-[17px] font-bold">Not in the app yet</h2>
          <ul className={`${box} divide-y divide-black/5`}>
            {others.map((r) => (
              <li key={r.id}><Link to={`/admin/food/restaurants/${r.id}`} className="flex min-h-14 items-center justify-between gap-3 px-4 py-2">
                <span className="min-w-0"><span className="block truncate font-semibold">{r.name || 'No name yet'}</span><span className="text-[13px] text-neutral-600">{ready(r) ? 'Finish the details' : 'Needs its FSSAI number'}</span></span>
                <ChevronRight size={18} className="shrink-0 text-neutral-400" />
              </Link></li>
            ))}
          </ul>
        </section>
      )}
      <Link to="/admin/food/restaurants" className={plain}>Which one shows first in the app</Link>
    </div>
  )
}

function Shop({ r, done }) {
  const [sheet, setSheet] = useState('')      // '', 'close', 'time'
  const { busy, error, run } = useRun()
  const on = isOn(r)
  const cover = r.cover_photos?.[0] || r.cover_photo
  const phone = String(r.phone || r.whatsapp || '').replace(/\D/g, '').slice(-10)
  const name = r.name?.trim() || 'Restaurant'
  const open = () => run(async () => { await (DEMO_MODE ? store.updateRestaurant(r.id, { status: 'live', closed_until: null }) : openRestaurant(r.id)); await done(); toast(`${name} is on`) })
  const close = (how) => run(async () => {
    await (DEMO_MODE ? store.updateRestaurant(r.id, { status: 'paused' }) : closeRestaurant(r.id, how))
    await done()
    setSheet('')
    toast(how === 'hour' ? `${name} is off for 1 hour` : how === 'today' ? `${name} is off for today` : `${name} is off`)
  })
  return (
    <li className={`${box} overflow-hidden`}>
      <div className="flex items-center gap-3 p-4">
        {cover ? <img src={/^https?:/.test(cover) ? cover : store.photoUrl(cover)} alt="" loading="lazy" className={`size-16 shrink-0 rounded-2xl object-cover ${on ? '' : 'grayscale'}`} /> : <span className="grid size-16 shrink-0 place-items-center rounded-2xl bg-neutral-100 text-neutral-400"><Utensils size={22} /></span>}
        <span className="min-w-0 flex-1">
          <span className="block text-[17px] font-bold leading-tight">{name}</span>
          <span className={`block text-[14px] font-semibold ${on ? 'text-emerald-800' : 'text-red-700'}`}>{on ? 'On' : r.closed_until ? `Off until ${clock(r.closed_until)}` : 'Off'}</span>
          <span className="block text-[13px] text-neutral-600">{r.opens_at && r.closes_at ? `${fmtTime(r.opens_at)} to ${fmtTime(r.closes_at)}` : 'No timings'}{r.closed_on ? ` · off on ${r.closed_on}` : ''}</span>
        </span>
        <Switch on={on} busy={busy} label={`${name} in the app`} onChange={(v) => (v ? open() : setSheet('close'))} />
      </div>
      {error && <div className="px-4 pb-3"><ErrorNote text={error} /></div>}
      <div className="grid grid-cols-3 gap-2 px-4 pb-4">
        <Link to={`/admin/food/restaurants/${r.id}/menu`} className={small}><Utensils size={16} /> Menu</Link>
        <button type="button" onClick={() => setSheet('time')} className={small}><Clock size={16} /> Timings</button>
        {phone ? <a href={`tel:+91${phone}`} className={small}><Phone size={16} /> Call</a> : <Link to={`/admin/food/restaurants/${r.id}`} className={small}>Details</Link>}
      </div>

      {sheet === 'close' && (
        <Sheet title={`Turn off ${name}?`} text="Customers can't order from it. Orders it already has stay." onClose={() => setSheet('')}>
          <div className="space-y-2">
            <ErrorNote text={error} />
            <button type="button" disabled={busy} onClick={() => close('today')} className={red}>For today (on again tomorrow)</button>
            <button type="button" disabled={busy} onClick={() => close('hour')} className={plain}>For 1 hour</button>
            <button type="button" disabled={busy} onClick={() => close('')} className={plain}>Until I turn it on</button>
          </div>
        </Sheet>
      )}
      {sheet === 'time' && <Times r={r} name={name} onClose={() => setSheet('')} done={done} />}
    </li>
  )
}

function Times({ r, name, onClose, done }) {
  const [v, setV] = useState({ opens_at: (r.opens_at || '').slice(0, 5), closes_at: (r.closes_at || '').slice(0, 5), closed_on: r.closed_on || '' })
  const { busy, error, run } = useRun()
  return (
    <Sheet title={`${name}: timings`} text="Orders are taken only while Jholzo is open too." onClose={onClose}>
      <div className="grid grid-cols-2 gap-3">
        {[['opens_at', 'Opens at'], ['closes_at', 'Closes at']].map(([k, label]) => (
          <label key={k} className="block"><span className="text-[14px] font-semibold text-neutral-700">{label}</span>
            <input type="time" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} className={`${input} mt-1`} /></label>
        ))}
      </div>
      <label className="mt-3 block"><span className="text-[14px] font-semibold text-neutral-700">Weekly day off</span>
        <select value={v.closed_on} onChange={(e) => setV({ ...v, closed_on: e.target.value })} className={`${input} mt-1`}>
          <option value="">No day off</option>
          {DAYS.map((d) => <option key={d}>{d}</option>)}
        </select></label>
      <div className="mt-4 space-y-2"><ErrorNote text={error} />
        <button type="button" disabled={busy || !v.opens_at || !v.closes_at} className={green}
          onClick={async () => { if (await run(async () => { await store.updateRestaurant(r.id, v); await done() })) { toast('Timings saved'); onClose() } }}>{busy ? 'Saving…' : 'Save timings'}</button></div>
    </Sheet>
  )
}
