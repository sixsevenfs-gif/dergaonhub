import { useState } from 'react'
import { Bell } from 'lucide-react'
import { lbtnOutline, lcard } from '../../../components/ui.js'
import { whenText } from '../../../lib/schedule.js'
import { clock, dayName, pastPushes, wentAt, whyMissed } from '../../../lib/pushHistory.js'

const STEP = 20

/** What went out, day by day, the newest first: how many phones got it, how many didn't and why. */
export default function PushHistory({ list, labels }) {
  const [shown, setShown] = useState(STEP)
  const past = pastPushes(list)
  const days = []
  for (const c of past.slice(0, shown)) {
    const name = dayName(wentAt(c))
    if (days.at(-1)?.name !== name) days.push({ name, rows: [] })
    days.at(-1).rows.push(c)
  }

  return (
    <div className={`${lcard} p-4`}>
      <h3 className="flex items-center gap-2 font-bold"><Bell size={16} /> Sent before</h3>
      {!past.length && <p className="mt-2 text-sm text-neutral-500">{list ? 'Nothing sent yet.' : 'Loading…'}</p>}
      {days.map((d) => (
        <section key={d.name} className="mt-4">
          <h4 className="text-xs font-bold text-neutral-500">{d.name}</h4>
          <ul className="divide-y divide-neutral-100">
            {d.rows.map((c) => <Row key={c.id} c={c} to={labels[c.audience] ?? c.audience} />)}
          </ul>
        </section>
      ))}
      {past.length > shown && (
        <button type="button" onClick={() => setShown(shown + STEP)} className={`${lbtnOutline} mt-3 min-h-10 w-full text-sm`}>Show older</button>
      )}
    </div>
  )
}

function Row({ c, to }) {
  return (
    <li className="py-2.5 text-sm">
      <div className="flex items-start justify-between gap-2">
        <b className="min-w-0 break-words">{c.title}</b>
        <span className="shrink-0 text-xs text-neutral-500">{c.send_at && c.status !== 'cancelled' ? '⏰ ' : ''}{clock(wentAt(c))}</span>
      </div>
      <p className="line-clamp-2 text-neutral-600">{c.body}</p>
      <p className="mt-1 text-xs text-neutral-500">
        {to} · <Outcome c={c} />
      </p>
    </li>
  )
}

function Outcome({ c }) {
  if (c.status === 'queued' || c.status === 'sending') return <b className="text-sky-700">Sending now…</b>
  if (c.status === 'cancelled') return <b className="text-neutral-600">Cancelled{c.send_at ? `, it was for ${whenText(c.send_at)}` : ''}</b>
  if (c.status === 'failed') return <b className="text-red-700">Not sent{c.error ? `: ${c.error}` : ''}</b>
  const all = c.sent + c.failed
  return (
    <>
      <b className="text-emerald-700">Sent to {c.sent} of {all} phone{all === 1 ? '' : 's'}</b>
      {c.failed > 0 && <span className="block text-amber-700">{c.failed} not reached: {whyMissed(c)}</span>}
    </>
  )
}
