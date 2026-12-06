import { useEffect, useState } from 'react'
import { Hand, UserRound } from 'lucide-react'
import { card } from '../../components/ui.js'
import { rupee } from '../../lib/format.js'
import { takeOver } from '../../lib/riderIssues.js'

// Update 108: someone else's order on the rider page. Everyone can see it (whose it is, where, what), only the one who
// has it gets the buttons. "Take over" moves it to this login after a second tap.
export default function TeamOrderCard({ kind, id, number, title, subtitle, items, total, payment, stage, riderName, onTaken }) {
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
