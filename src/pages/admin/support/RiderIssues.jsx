import { useState } from 'react'
import { Bike, MapPin } from 'lucide-react'
import { lcard } from '../../../components/ui.js'
import { useData } from '../../../lib/useData.js'
import { useAutoRefresh } from '../../../lib/useAutoRefresh.js'
import { fmtDateTime } from '../../../lib/format.js'
import { supabase as sb } from '../../../lib/supabase.js'
import { SupportHeader } from './SupportBits.jsx'

const LABEL = {
  call: ['📞', 'Called the customer'], confirm_call: ['📞', 'Called the customer to confirm'],
  customer_ok: ['👍', 'Customer said yes · order given to the restaurant'], customer_skip: ['⚠️', 'Customer not reached on 2 calls · order given anyway'],
  take_over: ['🤝', 'Took the order over'],
  at_door: ['🚪', 'At the door'], whatsapp: ['💬', 'WhatsApp to the customer'],
  no_answer: ['📵', 'Customer not answering · 10-min wait started'], cancel_code_sent: ['🔐', 'Cancel code sent to the customer'],
  cancelled_by_customer: ['❌', 'Cancelled by the customer (code confirmed)'], not_reachable: ['🚫', 'Customer not reachable · taken back'],
  rescue_started: ['🔥', 'Food Rescue started (15 min)'], rescue_taken: ['✅', 'Food Rescue taken'], rescue_expired: ['⌛', 'Food Rescue ended · rider may keep the food'],
}
// Every food order now has a confirm call and a yes (update 106): those alone are not an issue.
const ROUTINE = new Set(['call', 'confirm_call', 'customer_ok'])
const BAD = new Set(['no_answer', 'cancelled_by_customer', 'not_reachable', 'rescue_expired'])

async function report(days) {
  if (!sb) return []
  const { data, error } = await sb.rpc('admin_delivery_report', { p_days: days })
  if (error) return /Could not find|does not exist|schema cache/i.test(error.message) ? null : []
  return data ?? []
}

// Admin → Support → Rider issues (update 103): every call, wait, cancel code and Food Rescue the riders' page wrote,
// per order, with the time, the rider and where the phone was. Nobody can edit these lines.
export default function RiderIssues() {
  const [days, setDays] = useState(7)
  const [only, setOnly] = useState(true)
  const { data: list, refresh } = useData(() => report(days), [days])
  useAutoRefresh(refresh, 30_000)
  if (list === null) return <p className={`${lcard} p-4 text-sm`}>Run update 103 in the Supabase SQL Editor first.</p>
  const shown = (list ?? []).filter((g) => !only || g.events.some((e) => !ROUTINE.has(e.event)))
  return (
    <div className="space-y-4">
      <SupportHeader title="Rider issues" text="Calls, customers not answering, cancels with the customer's code and Food Rescue, written by the system with the time, the rider and the phone's location. These lines can't be changed." />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {[1, 7, 30].map((d) => (
          <button key={d} type="button" onClick={() => setDays(d)} className={`h-9 rounded-full px-3 font-semibold ${days === d ? 'bg-neutral-900 text-white' : 'bg-white ring-1 ring-neutral-200'}`}>{d === 1 ? 'Today' : `${d} days`}</button>
        ))}
        <label className="ml-auto flex items-center gap-2"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> Only problems (hide plain calls)</label>
      </div>
      {list === undefined ? <p className="text-sm text-neutral-500">Loading…</p> : !shown.length ? (
        <p className={`${lcard} p-8 text-center text-neutral-500`}>Nothing here. Every rider issue shows up here by itself.</p>
      ) : (
        <ul className="space-y-3">
          {shown.map((g) => (
            <li key={g.order_id} className={`${lcard} p-4`}>
              <p className="flex items-center gap-2 font-bold"><Bike size={16} /> {g.order_number || 'Order'} <span className="text-xs font-semibold uppercase text-neutral-500">{g.kind}</span></p>
              <ol className="mt-2 space-y-1.5 border-l-2 border-neutral-200 pl-3 text-sm">
                {g.events.map((e, i) => (
                  <li key={i} className={BAD.has(e.event) ? 'font-semibold text-red-700' : ''}>
                    <span className="mr-1">{LABEL[e.event]?.[0] ?? '•'}</span>{LABEL[e.event]?.[1] ?? e.event}
                    <span className="font-normal text-neutral-500"> · {fmtDateTime(e.at)} · {e.rider || '—'}{e.note ? ` · ${e.note}` : ''}</span>
                    {e.lat != null && (
                      <a href={`https://maps.google.com/?q=${e.lat},${e.lng}`} target="_blank" rel="noreferrer" className="ml-1 inline-flex items-center text-xs text-teal-700 underline"><MapPin size={12} /> where</a>
                    )}
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
