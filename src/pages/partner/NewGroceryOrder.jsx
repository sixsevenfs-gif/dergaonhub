import { useState } from 'react'
import { BellRing, Clock, MapPin, Navigation } from 'lucide-react'
import { card } from '../../components/ui.js'
import { rupee } from '../../lib/format.js'
import { takeOver } from '../../lib/riderIssues.js'
import { partnerAppTook } from '../../lib/partnerApp.js'
import { mapLink, placedText } from './where.js'

// Since 2026-12-22: a new grocery order nobody has taken, like a new food order: what it is, where, and one button.
// "Take this order" makes it this rider's (partner_take_over, update 108); then the full card shows in their list.
export default function NewGroceryOrder({ order: o, onTaken }) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const count = (o.items ?? []).reduce((s, i) => s + Number(i.quantity || 0), 0)
  const address = [o.address, o.area].filter(Boolean).join(', ')
  const map = mapLink(o.lat, o.lng, address)
  const mins = o.created_at ? Math.max(0, Math.floor((Date.now() - new Date(o.created_at).getTime()) / 60000)) : null

  async function take() {
    setBusy(true)
    setMsg('')
    try {
      await takeOver('grocery', o.id)
      partnerAppTook(o.id)
      navigator.vibrate?.(40)
      await onTaken?.()
    } catch (e) {
      setMsg(/already|not found/i.test(e.message) ? `${e.message} The list is updated.` : e.message)
      onTaken?.()
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className={`${card} overflow-hidden border-2 border-brand`}>
      <div className="flex items-center justify-between gap-2 bg-brand px-4 py-2.5 text-white">
        <p className="flex items-center gap-2 text-sm font-bold"><BellRing size={16} className="animate-pulse" /> New grocery order · #{o.order_number}</p>
        {mins != null && mins < 24 * 60 && <span className="flex items-center gap-1 text-xs font-semibold"><Clock size={13} /> {mins} min</span>}
      </div>
      <div className="space-y-2 p-4">
        <p className="text-xl font-black leading-tight">{o.customer_name}{o.delivery_type === 'express' && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 align-middle text-xs font-bold text-amber-800">Express</span>}</p>
        {o.created_at && <p className="flex items-center gap-1 text-xs font-semibold text-ink/80"><Clock size={13} className="shrink-0" /> Order came at {placedText(o.created_at)}</p>}
        {(address || map) && (
          <div className="flex items-start gap-2">
            <p className="flex min-w-0 flex-1 items-start gap-1 text-sm text-ink/90"><MapPin size={15} className="mt-0.5 shrink-0 text-emerald-700" /> <span>{address || 'Map pin only'}</span></p>
            {map && (
              <a href={map} target="_blank" rel="noreferrer" className="flex h-9 shrink-0 items-center gap-1 rounded-full bg-white px-3 text-xs font-semibold shadow-sm ring-1 ring-line">
                <Navigation size={14} /> Map
              </a>
            )}
          </div>
        )}
        <p className="text-sm text-ink/80">
          {count} {count === 1 ? 'item' : 'items'} · <b>{rupee(o.total)}</b> {o.payment_method === 'cash' ? 'cash' : 'UPI'}
          {o.distance_km ? ` · ${Number(o.distance_km).toFixed(1)} km` : ''}
        </p>
        <p className="line-clamp-3 text-xs text-muted">{(o.items ?? []).map((i) => `${i.name_snapshot} ×${i.quantity}`).join(', ')}</p>
        {msg && <p className="rounded-xl bg-red-500/10 p-3 text-sm text-red-700">{msg}</p>}
        <button type="button" disabled={busy} onClick={take}
          className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-lg font-bold text-white shadow-lg active:scale-[0.98] disabled:opacity-60">
          {busy ? 'Taking…' : '✋ Take this order'}
        </button>
        <p className="text-center text-xs text-muted">The first rider to take it gets it.</p>
      </div>
    </article>
  )
}
