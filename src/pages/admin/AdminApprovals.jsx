import { useState } from 'react'
import { Check, ClipboardCheck, X } from 'lucide-react'
import { lbtnDanger, lbtnDark, lcard } from '../../components/ui.js'
import { useData } from '../../lib/useData.js'
import { fmtDateTime } from '../../lib/format.js'
import { adminListOrders, listProducts } from '../../lib/store.js'
import { approveChange, changeLabel, changeRequests, rejectChange } from '../../lib/approvals.js'

const STATUS = {
  pending: ['Waiting', 'bg-amber-100 text-amber-800'],
  approved: ['Approved ✓', 'bg-green-100 text-green-800'],
  rejected: ['Rejected', 'bg-neutral-200 text-neutral-700'],
  failed: ['Could not apply', 'bg-red-100 text-red-700'],
}

// Admin → Approvals (update 094): what a Viewer login asked to change. Approve does it now with your login.
export default function AdminApprovals() {
  const { data: list, reload } = useData(changeRequests)
  const { data: products = [] } = useData(() => listProducts({ includeHidden: true }))
  const { data: orders = [] } = useData(() => adminListOrders({}).catch(() => []))
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const productName = (id) => (products ?? []).find((p) => p.id === id)
  const run = async (c, approve) => {
    setErr('')
    setBusy(c.id)
    try {
      if (approve) await approveChange(c)
      else await rejectChange(c)
    } catch (e) {
      setErr(`${changeLabel(c.fn)}: ${e.message}`)
    }
    setBusy('')
    reload()
  }
  const pending = (list ?? []).filter((c) => c.status === 'pending')
  const done = (list ?? []).filter((c) => c.status !== 'pending')
  const item = (c) => {
    const p = ['updateProduct', 'setProductAvailable'].includes(c.fn) ? productName(c.args?.[0]) : null
    const o = ['confirmOrder', 'cancelOrder', 'assignRider'].includes(c.fn) ? (orders ?? []).find((x) => x.id === c.args?.[0]) : null
    return (
      <li key={c.id} className={`${lcard} p-3`}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold">{c.label || changeLabel(c.fn)}</span>
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS[c.status]?.[1]}`}>{STATUS[c.status]?.[0]}</span>
        </div>
        {o && <p className="mt-0.5 text-sm text-neutral-600">#{o.order_number} · {o.customer_name} · {o.status}</p>}
        {p && <p className="mt-0.5 text-sm text-neutral-600">{p.name} {p.size} · now ₹{p.price}{p.available ? '' : ' · out of stock'}</p>}
        <p className="mt-0.5 text-xs text-neutral-500">{c.by_name} · {fmtDateTime(c.at)}{c.note ? ` · ${c.note}` : ''}</p>
        {c.status === 'pending' && (
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={!!busy} onClick={() => run(c, true)} className={`${lbtnDark} min-h-9 px-3 text-sm`}><Check size={15} /> {busy === c.id ? 'Doing it…' : 'Approve'}</button>
            <button type="button" disabled={!!busy} onClick={() => run(c, false)} className={`${lbtnDanger} min-h-9 px-3 text-sm`}><X size={15} /> Reject</button>
          </div>
        )}
      </li>
    )
  }
  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-black"><ClipboardCheck size={24} /> Approvals</h1>
        <p className="text-sm text-neutral-500">
          Changes made by a Viewer login (Settings → Team). Nothing has changed yet: <b>Approve</b> does it now with your login,
          <b> Reject</b> leaves everything as it is. Only you see this page.
        </p>
      </div>
      {err && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{err}</p>}
      {list && !pending.length && <p className={`${lcard} p-6 text-center text-neutral-500`}>Nothing waiting.</p>}
      <ul className="space-y-2">{pending.map(item)}</ul>
      {done.length > 0 && (
        <>
          <h2 className="pt-2 text-sm font-bold text-neutral-500">Done</h2>
          <ul className="space-y-2">{done.slice(0, 30).map(item)}</ul>
        </>
      )}
    </div>
  )
}
