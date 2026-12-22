import { useEffect, useState } from 'react'
import { Clock, Hand, MapPin, Navigation, UserRound } from 'lucide-react'
import { card } from '../../components/ui.js'
import { rupee } from '../../lib/format.js'
import { takeOver } from '../../lib/riderIssues.js'
import { mapLink, placedText } from './where.js'

// Update 108: someone else's order on the rider page. Everyone can see it (whose it is, where, what), only the one who
// has it gets the buttons. "Take over" moves it to this login after a second tap.
// Since 2026-12-22: the customer's address, a Map button and the time the order came in show without taking it over.
export default function TeamOrderCard({ kind, id, number, title, subtitle, items, total, payment, stage, riderName, address, lat, lng, placedAt, onTaken }) {
  const [armed, setArmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    if (!armed) return undefined
    const t = setTimeout(() => setArmed(false), 6000)
    return () => clearTimeout(t)
  }, [armed])
  const who = riderName || 'another rider'

  async function take() {
    if (!armed) return setArmed(true)
    setArmed(false)
    setBusy(true)
    setMsg('')
    try {
      await takeOver(kind, id)
      navigator.vibrate?.(40)
      onTaken?.()
    } catch (e) {
      setMsg(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className={`${card} border-dashed p-3`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">{number}{stage ? ` · ${stage}` : ''}</p>
          <p className="truncate font-semibold">{title}</p>
          {subtitle && <p className="truncate text-xs text-ink/70">{subtitle}</p>}
        </div>
        <span className="flex shrink-0 items-center gap-1 rounded-full bg-neutral-100 px-2 py-1 text-xs font-bold text-ink/80">
          <UserRound size={13} /> {who}
        </span>
      </div>
      {placedAt && <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-ink/80"><Clock size={13} className="shrink-0" /> Order came at {placedText(placedAt)}</p>}
      {(address || mapLink(lat, lng)) && (
        <div className="mt-1.5 flex items-start gap-2">
          <p className="flex min-w-0 flex-1 items-start gap-1 text-sm text-ink/90"><MapPin size={15} className="mt-0.5 shrink-0 text-emerald-700" /> <span>{address || 'Map pin only'}</span></p>
          {mapLink(lat, lng, address) && (
            <a href={mapLink(lat, lng, address)} target="_blank" rel="noreferrer"
              className="flex h-9 shrink-0 items-center gap-1 rounded-full bg-white px-3 text-xs font-semibold shadow-sm ring-1 ring-line">
              <Navigation size={14} /> Map
            </a>
          )}
        </div>
      )}
      {items && <p className="mt-1.5 line-clamp-2 text-xs text-muted">{items}</p>}
      <p className="mt-2 rounded-lg bg-neutral-50 p-2 text-xs text-ink/80">
        <b>{who}</b> is doing this order{stage ? <> · <b>{stage}</b></> : ''}. If you are going instead, tap Take over: it becomes yours and {who} sees it.
      </p>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">{rupee(total)} <span className="text-xs font-normal text-muted">{payment}</span></span>
        <button type="button" disabled={busy} onClick={take}
          className={`flex min-h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-bold ${armed ? 'bg-red-600 text-white' : 'bg-white text-ink ring-1 ring-line'}`}>
          <Hand size={15} /> {busy ? 'Taking…' : armed ? `Tap again: take it from ${who}` : `Take over from ${who}`}
        </button>
      </div>
      {msg && <p className="mt-2 rounded-lg bg-red-500/10 p-2 text-xs text-red-700">{msg}</p>}
    </article>
  )
}
