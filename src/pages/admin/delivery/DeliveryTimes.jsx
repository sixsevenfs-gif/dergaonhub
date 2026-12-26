import { useState } from 'react'
import { Clock } from 'lucide-react'
import { lcard, lfield } from '../../../components/ui.js'
import { useData } from '../../../lib/useData.js'
import { useAutoRefresh } from '../../../lib/useAutoRefresh.js'
import { dateStr } from '../../../lib/format.js'
import { seesFrom } from '../../../lib/manager.js'
import { deliveryTimes } from '../../../lib/riderDesk.js'
import { NeedsUpdate } from '../food/FoodBits.jsx'

const t = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '—')
const diff = (a, b) => (a && b ? Math.round((new Date(b) - new Date(a)) / 60_000) : null)

function Late({ o }) {
  const done = o.delivered
  const late = o.late_min ?? (o.promise_at && !done ? Math.round((Date.now() - new Date(o.promise_at)) / 60_000) : null)
  if (late == null) return <span className="text-xs text-neutral-400">—</span>
  if (late > 0) return <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-black text-white">{late} min late{done ? '' : ' (still open)'}</span>
  return <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">{done ? `On time · ${-late} min early` : `${-late} min left`}</span>
}

// Admin → Delivery → Times (update 123): every order of the day with its step times, the promise ("deliver by"),
// the restaurant's ready-by and how late or early it was.
export default function DeliveryTimes() {
  const [day, setDay] = useState(dateStr())
  const { data, refresh } = useData(() => deliveryTimes(day), [day])
  useAutoRefresh(refresh, 30_000)
  if (data === null) return <NeedsUpdate n="123" what="order step times" />
  const food = data?.food ?? []
  const grocery = data?.grocery ?? []
  const all = [...food, ...grocery].filter((o) => o.delivered)
  const lateCount = all.filter((o) => (o.late_min ?? 0) > 0).length

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black"><Clock /> Delivery times</h1>
          <p className="text-sm text-neutral-500">{all.length} delivered · {lateCount} late · {all.length - lateCount} on time</p>
        </div>
        <input type="date" min={seesFrom() || undefined} value={day} onChange={(e) => setDay(e.target.value)} className={`${lfield} h-10 w-44`} />
      </div>
      {data === undefined && <p className="text-sm text-neutral-500">Loading…</p>}

      <h2 className="text-lg font-black">Food · {food.length}</h2>
      {food.length === 0 ? <p className={`${lcard} p-4 text-sm text-neutral-500`}>No food orders this day.</p> : (
        <ul className="space-y-2">
          {food.map((o) => {
            const restLate = o.ready_by && (o.ready || o.picked) ? diff(o.ready_by, o.ready || o.picked) : null
            return (
              <li key={o.id} className={`${lcard} p-3 text-sm`}>
                <div className="flex flex-wrap items-center gap-2">
                  <b>{o.no}</b> <span className="text-neutral-500">{o.restaurant} → {o.area || '—'}</span>
                  <span className="ml-auto"><Late o={o} /></span>
                </div>
                <p className="mt-1 text-xs text-neutral-500">Rider: {o.rider || '—'} · status {o.status}</p>
                <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs sm:grid-cols-4">
                  <span>Placed <b>{t(o.placed)}</b></span>
                  <span>Accepted <b>{t(o.accepted)}</b></span>
                  <span>Ready by <b>{t(o.ready_by)}</b></span>
                  <span>Ready <b>{t(o.ready)}</b>{restLate > 0 && <span className="ml-1 font-bold text-red-600">+{restLate}m</span>}</span>
                  <span>To restaurant <b>{t(o.to_restaurant)}</b></span>
                  <span>At restaurant <b>{t(o.at_restaurant)}</b></span>
                  <span>Picked <b>{t(o.picked)}</b></span>
                  <span>Arriving <b>{t(o.arriving)}</b></span>
                  <span>Deliver by <b>{t(o.promise_at)}</b></span>
                  <span>Delivered <b>{t(o.delivered)}</b></span>
                  <span>Took <b>{diff(o.placed, o.delivered) ?? '—'}{o.delivered ? ' min' : ''}</b></span>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <h2 className="text-lg font-black">Grocery · {grocery.length}</h2>
      {grocery.length === 0 ? <p className={`${lcard} p-4 text-sm text-neutral-500`}>No grocery orders this day.</p> : (
        <ul className="space-y-2">
          {grocery.map((o) => (
            <li key={o.id} className={`${lcard} p-3 text-sm`}>
              <div className="flex flex-wrap items-center gap-2">
                <b>{o.no}</b> <span className="text-neutral-500">{o.area || '—'}</span>
                <span className="ml-auto"><Late o={o} /></span>
              </div>
              <p className="mt-1 text-xs text-neutral-500">Rider: {o.rider || '—'} · status {o.status}</p>
              <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs sm:grid-cols-4">
                <span>Placed <b>{t(o.placed)}</b></span>
                <span>Confirmed <b>{t(o.confirmed)}</b></span>
                <span>On the way <b>{t(o.on_the_way)}</b></span>
                <span>Arriving <b>{t(o.arriving)}</b></span>
                <span>Deliver by <b>{t(o.promise_at)}</b></span>
                <span>Delivered <b>{t(o.delivered)}</b></span>
                <span>Took <b>{diff(o.placed, o.delivered) ?? '—'}{o.delivered ? ' min' : ''}</b></span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
