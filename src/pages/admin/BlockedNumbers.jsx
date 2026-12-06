import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Ban, ChevronDown, ShoppingBasket, UtensilsCrossed } from 'lucide-react'
import { lbtnOutline, lcard } from '../../components/ui.js'
import { useData } from '../../lib/useData.js'
import { timeAgo } from '../../lib/format.js'
import { blockedCustomers, unblockCustomer } from '../../lib/blocks.js'

// Admin → Customers (update 107): numbers blocked after 2 cancels, grocery and food apart, and Unblock.
// "Almost": one more cancel blocks them.
export default function BlockedNumbers() {
  const { data: list, reload } = useData(blockedCustomers)
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const [showAlmost, setShowAlmost] = useState(false)
  if (list === null) return <p className={`${lcard} p-3 text-sm text-neutral-600`}>Blocking after 2 cancels needs update 107 in the database.</p>
  if (!list?.length) return null
  const blocked = list.filter((c) => c.blocked || c.grocery_blocked || c.food_blocked)
  const almost = list.filter((c) => !(c.blocked || c.grocery_blocked || c.food_blocked))

  async function unblock(c, kind) {
    setBusy(`${c.id}:${kind}`)
    setMsg('')
    try {
      await unblockCustomer(c.id, kind)
      setMsg(`${c.name || c.phone}: ${kind === 'all' ? 'everything' : kind} open again.`)
      reload()
    } catch (e) {
      setMsg(e.message)
    } finally {
      setBusy('')
    }
  }

  return (
    <section className={`${lcard} overflow-hidden border-red-200`}>
      <div className="flex items-center gap-2 bg-red-50 px-4 py-3">
        <Ban size={18} className="text-red-600" />
        <h2 className="flex-1 font-bold">Blocked numbers <span className="text-red-600">({blocked.length})</span></h2>
      </div>
      <p className="px-4 pt-3 text-xs text-neutral-600">
        2 grocery orders cancelled before the rider left (no-shows count too) pause grocery; 2 food orders cancelled before the
        restaurant had them pause food. Unblock starts the count again from 0. The team can still place orders for them.
      </p>
      {msg && <p className="mx-4 mt-3 rounded-xl bg-emerald-50 p-2.5 text-sm text-emerald-800">{msg}</p>}
      <ul className="divide-y divide-neutral-100">
        {blocked.map((c) => (
          <li key={c.id} className="space-y-2 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Link to={`/admin/customers/${c.id}`} className="font-bold underline-offset-2 hover:underline">{c.name || 'Customer'}</Link>
              <a href={`tel:+91${c.phone}`} className="text-sm text-neutral-600">{c.phone}</a>
              {c.blocked_at && <span className="text-xs text-neutral-500">· {timeAgo(c.blocked_at)}</span>}
            </div>
            <div className="flex flex-wrap gap-1.5 text-xs font-bold">
              {c.blocked && <span className="rounded-full bg-neutral-900 px-2 py-1 text-white">Blocked by you (everything)</span>}
              {c.grocery_blocked && <span className="flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-1 text-emerald-800"><ShoppingBasket size={13} /> Grocery paused · {c.cancel_count} cancelled{c.no_show_count ? `, ${c.no_show_count} no-show` : ''}</span>}
              {c.food_blocked && <span className="flex items-center gap-1 rounded-full bg-red-100 px-2 py-1 text-red-700"><UtensilsCrossed size={13} /> Food paused · {c.food_cancel_count} cancelled</span>}
            </div>
            {c.last_cancels?.length > 0 && (
              <ul className="space-y-0.5 text-xs text-neutral-600">
                {c.last_cancels.map((x) => (
                  <li key={x.number}>{x.kind === 'food' ? '🍽️' : '🛒'} {x.number} · {timeAgo(x.at)} · {x.reason || 'Cancelled'}</li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-2">
              {c.grocery_blocked && <button type="button" disabled={!!busy} onClick={() => unblock(c, 'grocery')} className={`${lbtnOutline} min-h-9 text-sm`}>Unblock grocery</button>}
              {c.food_blocked && <button type="button" disabled={!!busy} onClick={() => unblock(c, 'food')} className={`${lbtnOutline} min-h-9 text-sm`}>Unblock food</button>}
              <button type="button" disabled={!!busy} onClick={() => unblock(c, 'all')} className={`${lbtnOutline} min-h-9 text-sm font-bold text-emerald-700`}>
                {busy === `${c.id}:all` ? 'Saving…' : 'Unblock all'}
              </button>
            </div>
          </li>
        ))}
        {!blocked.length && <li className="p-4 text-sm text-neutral-500">Nobody is blocked right now.</li>}
      </ul>
      {almost.length > 0 && (
        <div className="border-t border-neutral-100">
          <button type="button" onClick={() => setShowAlmost(!showAlmost)} className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-semibold text-amber-800">
            <span className="flex-1">One more cancel blocks them ({almost.length})</span>
            <ChevronDown size={16} className={showAlmost ? 'rotate-180 transition-transform' : 'transition-transform'} />
          </button>
          {showAlmost && (
            <ul className="space-y-1 px-4 pb-3 text-sm">
              {almost.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-2">
                  <Link to={`/admin/customers/${c.id}`} className="font-semibold">{c.name || c.phone}</Link>
                  <span className="text-xs text-neutral-500">{c.phone}</span>
                  {c.cancel_count + c.no_show_count === 1 && <span className="rounded-full bg-emerald-50 px-2 text-xs text-emerald-800">1 grocery</span>}
                  {c.food_cancel_count === 1 && <span className="rounded-full bg-red-50 px-2 text-xs text-red-700">1 food</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
