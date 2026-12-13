import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Ban, Check } from 'lucide-react'
import { lbtnOutline, lcard } from '../../components/ui.js'
import { useData } from '../../lib/useData.js'
import { useAutoRefresh } from '../../lib/useAutoRefresh.js'
import { timeAgo } from '../../lib/format.js'
import { blockAlerts, blockAlertsSeen } from '../../lib/blocks.js'

// Update 127: a customer was blocked automatically (2 orders not taken). Shown on the Admin home and on Customers
// until the owner taps Seen; Telegram gets the same message. The block itself stays until Unblock (Customers).
export default function BlockAlerts() {
  const { data: list, refresh } = useData(() => blockAlerts().catch(() => null))
  useAutoRefresh(refresh, 30_000)
  const [busy, setBusy] = useState(false)
  if (!list?.length) return null

  async function seen(ids) {
    setBusy(true)
    try {
      await blockAlertsSeen(ids)
      refresh()
    } catch {
      /* stays on screen; tap again */
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={`${lcard} overflow-hidden border-red-300`} role="alert">
      <div className="flex items-center gap-2 bg-red-600 px-4 py-2.5 text-white">
        <Ban size={18} />
        <h2 className="flex-1 font-bold">{list.length === 1 ? 'A customer was blocked' : `${list.length} customers were blocked`}</h2>
        {list.length > 1 && (
          <button type="button" disabled={busy} onClick={() => seen(list.map((a) => a.id))} className="text-sm font-semibold underline underline-offset-2">
            All seen
          </button>
        )}
      </div>
      <ul className="divide-y divide-red-100">
        {list.map((a) => (
          <li key={a.id} className="space-y-1.5 p-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Link to={`/admin/customers/${a.customer_id}`} className="font-bold underline-offset-2 hover:underline">{a.name || 'Customer'}</Link>
              <a href={`tel:+91${a.phone}`} className="text-neutral-600">{a.phone}</a>
              <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-bold text-red-700">{a.kind === 'food' ? '🍲 Food paused' : '🛒 Grocery paused'}</span>
              <span className="text-xs text-neutral-500">· {timeAgo(a.at)}</span>
            </div>
            <p className="font-semibold text-red-800">Why: {a.reason}</p>
            {a.orders?.length > 0 && (
              <ul className="space-y-0.5 text-xs text-neutral-600">
                {a.orders.map((o) => <li key={o.number}>{o.number} · {o.reason || 'Cancelled'} · {timeAgo(o.at)}</li>)}
              </ul>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              <button type="button" disabled={busy} onClick={() => seen([a.id])} className={`${lbtnOutline} min-h-9 text-sm`}>
                <Check size={15} /> Seen
              </button>
              <Link to="/admin/customers" className={`${lbtnOutline} min-h-9 text-sm`}>Unblock in Customers</Link>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
