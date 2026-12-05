import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ChevronDown, KeyRound, Phone, PhoneOff, Undo2 } from 'lucide-react'
import { cancelConfirm, cancelStart, issueState, logCall, noAnswer, notReachable } from '../../lib/riderIssues.js'

const REASONS = ['Changed mind', 'Ordered by mistake', 'Took too long', 'Wrong items ordered', 'Other']

// Update 103, on every open order (grocery and food): "Customer not answering" (10-minute wait, 3 calls, then the order
// can go back) and "Customer wants to cancel" (a code goes only to the customer; the order is cancelled with it).
// The database checks the rules and keeps a report that can't be changed.
// start: { mode, at } from the food card's "Customer said no" / "Not answering" (update 106) opens the box there.
export default function IssueBox({ kind, order, phone, onChanged, tone = 'brand', start = null }) {
  const id = order.id
  const box = useRef(null)
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState('')
  const [st, setSt] = useState(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [reason, setReason] = useState(REASONS[0])
  const [code, setCode] = useState('')
  const [, tick] = useState(0)

  const load = async () => {
    const s = await issueState(kind, id)
    setSt(s ? { ...s, loadedAt: Date.now() } : null)
    if (s?.no_answer_at && !mode) setMode('noanswer')
    if (s?.code_waiting && !mode) setMode('cancel')
  }
  useEffect(() => {
    if (!start?.mode) return
    setOpen(true)
    setMode(start.mode)
    setTimeout(() => box.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50)
  }, [start?.at, start?.mode])
  useEffect(() => {
    if (open) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useEffect(() => {
    if (!open || !st?.no_answer_at) return undefined
    const t = setInterval(() => tick((n) => n + 1), 1000)
    const r = setInterval(load, 15000)
    return () => {
      clearInterval(t)
      clearInterval(r)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, st?.no_answer_at])

  if (st === null && open) {
    return <p className="mt-3 rounded-xl bg-neutral-100 p-3 text-xs text-muted">Problem buttons need update 103 in the database.</p>
  }
  const left = st?.wait_left != null ? Math.max(0, st.wait_left - Math.floor((Date.now() - (st.loadedAt ?? Date.now())) / 1000)) : null
  const ring = tone === 'red' ? 'border-red-200' : 'border-amber-200'

  const run = async (fn, after) => {
    setBusy(true)
    setMsg('')
    try {
      const r = await fn()
      if (after) after(r)
      await load()
    } catch (e) {
      setMsg(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div ref={box} className={`mt-3 rounded-2xl border ${ring} bg-amber-50/60`}>
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm font-semibold text-amber-900">
        <AlertTriangle size={16} /> <span className="flex-1">Problem with this order?</span>
        <ChevronDown size={16} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="space-y-3 border-t border-amber-200 p-3">
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setMode('noanswer')}
              className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold ${mode === 'noanswer' ? 'bg-amber-600 text-white' : 'bg-white text-amber-900 ring-1 ring-amber-300'}`}>
              <PhoneOff size={15} /> Not answering
            </button>
            <button type="button" onClick={() => setMode('cancel')}
              className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold ${mode === 'cancel' ? 'bg-red-600 text-white' : 'bg-white text-red-700 ring-1 ring-red-300'}`}>
              <KeyRound size={15} /> Wants to cancel
            </button>
          </div>

          {mode === 'noanswer' && (
            <div className="space-y-2 text-sm">
              {!st?.no_answer_at ? (
                <>
                  <p className="text-xs text-amber-900">Customer doesn't pick up (at the door, or on the call before the restaurant has the order)? Tap below: they get a notification, the owner is told, and a 10-minute wait starts.</p>
                  <button type="button" disabled={busy} onClick={() => run(() => noAnswer(kind, id))} className="h-11 w-full rounded-xl bg-amber-600 text-sm font-bold text-white">
                    {busy ? 'Please wait…' : 'Customer not answering'}
                  </button>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2 text-center">
                    <div className="rounded-xl bg-white p-2"><div className="text-lg font-black tabular-nums">{left > 0 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : '0:00'}</div><div className="text-[11px] text-muted">wait left</div></div>
                    <div className="rounded-xl bg-white p-2"><div className={`text-lg font-black ${st.calls >= 3 ? 'text-emerald-700' : ''}`}>{st.calls} / 3</div><div className="text-[11px] text-muted">calls made</div></div>
                  </div>
                  {phone && (
                    <a href={`tel:+91${phone}`} onClick={() => { logCall(kind, id); setTimeout(load, 1500) }}
                      className="flex h-11 items-center justify-center gap-2 rounded-xl bg-white text-sm font-bold text-ink ring-1 ring-line"><Phone size={16} /> Call the customer again</a>
                  )}
                  {st.can_take_back ? (
                    <button type="button" disabled={busy} onClick={() => run(() => notReachable(kind, id), () => onChanged?.())}
                      className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-red-600 text-sm font-bold text-white"><Undo2 size={16} /> Customer not reachable · take it back</button>
                  ) : (
                    <p className="text-xs text-amber-900">"Take it back" opens after the 10 minutes and 3 calls from this page. Keep calling.</p>
                  )}
                  {st.can_take_back && !(kind === 'food' && order.status === 'placed') && (
                    <p className="text-[11px] text-muted">Stay at the customer's address with location on: taking it back works only within 1 km of their pin.</p>
                  )}
                </>
              )}
            </div>
          )}

          {mode === 'cancel' && (
            <div className="space-y-2 text-sm">
              {!st?.code_waiting ? (
                <>
                  <p className="text-xs text-red-800">The customer gets a 4-digit code on their app and WhatsApp. You won't see it: ask them for it.</p>
                  <select value={reason} onChange={(e) => setReason(e.target.value)} className="h-11 w-full rounded-xl border border-line bg-white px-3 text-sm">
                    {REASONS.map((r) => <option key={r}>{r}</option>)}
                  </select>
                  <button type="button" disabled={busy} onClick={() => run(() => cancelStart(kind, id, reason))} className="h-11 w-full rounded-xl bg-red-600 text-sm font-bold text-white">
                    {busy ? 'Sending…' : 'Send code to the customer'}
                  </button>
                </>
              ) : (
                <>
                  <p className="text-xs text-red-800">Code sent to the customer (works 10 minutes). Type the code they tell you:</p>
                  <input inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="• • • •"
                    className="h-12 w-full rounded-xl border border-line bg-white text-center text-2xl font-bold tracking-[0.4em]" />
                  <button type="button" disabled={busy || code.length !== 4} onClick={() => run(() => cancelConfirm(kind, id, code), () => { setCode(''); onChanged?.() })}
                    className="h-11 w-full rounded-xl bg-red-600 text-sm font-bold text-white disabled:opacity-40">{busy ? 'Checking…' : 'Cancel this order'}</button>
                  <button type="button" disabled={busy} onClick={() => run(() => cancelStart(kind, id, reason))} className="w-full text-xs font-semibold text-red-700 underline">Send the code again</button>
                </>
              )}
            </div>
          )}
          {msg && <p className="rounded-xl bg-red-500/10 p-2.5 text-xs font-semibold text-red-700">{msg}</p>}
        </div>
      )}
    </div>
  )
}
