import { useState } from 'react'
import { Carrot, Clock, Search, X } from 'lucide-react'
import { card, cx, field } from '../../components/ui.js'
import { partnerSabziRates } from '../../lib/store.js'
import { useData } from '../../lib/useData.js'
import { dateStr, fmtClock, matches, rupee, timeAgo } from '../../lib/format.js'

const money = (n) => (n == null ? '—' : rupee(Math.round(n * 100) / 100))
const isToday = (iso) => !!iso && dateStr(new Date(iso)) === dateStr()

// "Sabzi rates" on the rider page (update 091): what to pay the sabzi supplier for each pack today, as the
// supplier last wrote it at jholzo.com/supplier. Orders not bought yet already use these rates.
export default function SabziRatesButton() {
  const [open, setOpen] = useState(false)
  const { data: rates } = useData(partnerSabziRates)
  if (!rates?.length) return null
  const changed = rates.filter((r) => isToday(r.updated_at)).length
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`${card} mt-3 flex w-full items-center gap-3 p-4 text-left active:bg-mint-soft`}>
        <Carrot size={20} className="text-brand" />
        <span className="flex-1">
          <span className="block font-semibold">Sabzi rates</span>
          <span className="block text-xs text-muted">What to pay the supplier{changed ? ` · ${changed} changed today` : ''}</span>
        </span>
        <span className="rounded-full bg-mint px-3 py-1.5 text-xs font-semibold text-brand">Rates</span>
      </button>
      {open && <Sheet rates={rates} onClose={() => setOpen(false)} />}
    </>
  )
}

function Sheet({ rates, onClose }) {
  const [q, setQ] = useState('')
  const shown = rates
    .filter((r) => !q.trim() || matches(r.name, q))
    .sort((a, b) => Number(isToday(b.updated_at)) - Number(isToday(a.updated_at)) || a.name.localeCompare(b.name))
  return (
    <div role="dialog" aria-label="Sabzi rates" className="fixed inset-0 z-[1100] flex flex-col bg-white font-ui">
      <div className="mx-auto flex w-full max-w-md items-center gap-2 px-4 pt-3">
        <h2 className="flex-1 text-xl font-semibold">Sabzi rates</h2>
        <button type="button" aria-label="Close" onClick={onClose} className="flex h-11 w-11 items-center justify-center rounded-full border border-line text-muted"><X size={20} /></button>
      </div>
      <div className="mx-auto w-full max-w-md px-4 pb-3">
        <p className="text-sm text-muted">Pay the sabzi supplier this much for each pack. Changed today are on top.</p>
        <div className="relative mt-2">
          <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className={`${field} pl-10`} />
        </div>
      </div>
      <ul className="mx-auto w-full max-w-md flex-1 divide-y divide-line/60 overflow-y-auto px-4 pb-8">
        {shown.map((r) => (
          <li key={r.name} className="flex items-center gap-3 py-2.5">
            <img src={r.photo} alt="" className={cx('h-12 w-12 shrink-0 rounded-xl border border-line object-cover', !r.in_stock && 'opacity-50 grayscale')} />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold leading-tight">{r.name}</span>
              <span className={cx('mt-0.5 inline-flex items-center gap-1 text-xs font-semibold', isToday(r.updated_at) ? 'text-brand' : 'text-muted')}>
                <Clock size={12} /> {r.updated_at ? (isToday(r.updated_at) ? `Changed today ${fmtClock(r.updated_at)}` : timeAgo(r.updated_at)) : 'No rate yet'}
              </span>
              {!r.in_stock && <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">Out of stock</span>}
            </span>
            <span className="shrink-0 text-right text-sm">
              {r.packs.map((k) => (
                <span key={k.size} className="block"><span className="text-muted">{k.size}</span> <b className="text-base">{money(k.cost)}</b></span>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
