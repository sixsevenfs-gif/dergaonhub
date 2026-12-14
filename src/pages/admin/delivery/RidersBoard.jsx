import { useState } from 'react'
import { Link } from 'react-router-dom'
import { BatteryMedium, Bike, MapPin, Phone, ShieldOff, ShieldCheck } from 'lucide-react'
import { lbtnOutline, lcard } from '../../../components/ui.js'
import { useData } from '../../../lib/useData.js'
import { useAutoRefresh } from '../../../lib/useAutoRefresh.js'
import { useRole } from '../../../lib/role.js'
import { fmtDateTime } from '../../../lib/format.js'
import { blockRider, riderApplicationsWaiting, ridersBoard } from '../../../lib/riderDesk.js'
import { NeedsUpdate } from '../food/FoodBits.jsx'

const minsAgo = (iso) => (iso ? Math.round((Date.now() - new Date(iso).getTime()) / 60_000) : null)

// Admin → Delivery → Riders (update 121): every rider with online status, current orders, last location,
// battery and today's deliveries. Refreshes every 15 seconds. The owner can block or unblock.
export default function RidersBoard() {
  const { isOwner } = useRole()
  const { data: list, error, refresh } = useData(ridersBoard)
  const { data: waiting } = useData(riderApplicationsWaiting)
  useAutoRefresh(refresh, 15_000)
  const [msg, setMsg] = useState('')
  if (list === null) return <NeedsUpdate n="121" what="the riders board" />
  const rows = list ?? []
  const online = rows.filter((r) => r.active && r.online).length

  async function toggle(r) {
    const block = r.active
    const reason = block ? window.prompt(`Why block ${r.name}? The rider sees this.`) : ''
    if (block && !reason?.trim()) return
    try {
      await blockRider(r.id, block, reason?.trim() ?? '')
      setMsg(block ? `${r.name} blocked.` : `${r.name} can work again.`)
      refresh()
    } catch (e) {
      setMsg(e.message)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-black"><Bike /> Riders</h1>
        <p className="text-sm text-neutral-500">{online} online now · {rows.length} riders. Updates every 15 seconds.</p>
      </div>
      {waiting > 0 && (
        <Link to="/admin/join" className="block rounded-xl bg-amber-100 p-3 text-sm font-bold text-amber-900">
          {waiting} new rider sign-up{waiting > 1 ? 's' : ''} waiting · open Approve
        </Link>
      )}
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
      {msg && <p className="rounded-xl bg-neutral-50 p-3 text-sm">{msg}</p>}
      {list === undefined ? <p className="text-sm text-neutral-500">Loading…</p> : rows.length === 0 ? (
        <p className={`${lcard} p-6 text-center text-sm text-neutral-500`}>No riders yet. Approve one in Sign-ups.</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => {
            const fix = minsAgo(r.fix_at)
            const seen = minsAgo(r.last_seen)
            const state = !r.active ? ['Blocked', 'bg-red-100 text-red-700'] : r.online ? [(r.orders ?? []).length ? 'On order' : 'Online', 'bg-emerald-100 text-emerald-800'] : ['Offline', 'bg-neutral-100 text-neutral-600']
            return (
              <li key={r.id} className={`${lcard} p-4`}>
                <div className="flex items-center gap-3">
                  <span className={`h-3 w-3 shrink-0 rounded-full ${!r.active ? 'bg-red-500' : r.online ? 'bg-emerald-500' : 'bg-neutral-300'}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-black">{r.name}</span>
                    <span className="text-xs text-neutral-500">
                      <a href={`tel:${r.phone}`} className="underline">{r.phone}</a>
                      {r.app_version && <> · app {r.app_version}</>}
                      {seen != null && <> · seen {seen < 1 ? 'just now' : `${seen} min ago`}</>}
                    </span>
                  </span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${state[1]}`}>{state[0]}</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  <span><b>{r.delivered_today ?? 0}</b> delivered today</span>
                  {r.battery != null && <span className="inline-flex items-center gap-1"><BatteryMedium size={14} /> {Math.round(r.battery * (r.battery <= 1 ? 100 : 1))}%</span>}
                  {r.lat != null && (
                    <a href={`https://maps.google.com/?q=${r.lat},${r.lng}`} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1 underline ${fix != null && fix > 5 ? 'text-amber-700' : ''}`}>
                      <MapPin size={14} /> Location {fix != null && (fix < 1 ? 'now' : `${fix} min old`)}
                    </a>
                  )}
                  {r.joined_at && <span className="text-neutral-500">joined {fmtDateTime(r.joined_at)}</span>}
                </div>
                {(r.orders ?? []).length > 0 && (
                  <p className="mt-2 text-sm">Now: {(r.orders ?? []).map((o) => `${o.no ?? ''} (${o.kind === 'food' ? 'Food' : 'Grocery'}${o.picked ? ', picked' : ''})`).join(' · ')}</p>
                )}
                {r.blocked_reason && <p className="mt-2 text-sm text-red-700">Blocked: {r.blocked_reason}</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  <a href={`tel:${r.phone}`} className={`${lbtnOutline} h-9`}><Phone size={14} /> Call</a>
                  {isOwner && (
                    <button type="button" onClick={() => toggle(r)} className={`${lbtnOutline} h-9 ${r.active ? 'text-red-700' : 'text-emerald-700'}`}>
                      {r.active ? <><ShieldOff size={14} /> Block</> : <><ShieldCheck size={14} /> Unblock</>}
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
