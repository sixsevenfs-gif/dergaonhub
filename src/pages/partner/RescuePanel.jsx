import { useEffect, useState } from 'react'
import { Flame } from 'lucide-react'
import { rupee } from '../../lib/format.js'
import { partnerRescues } from '../../lib/riderIssues.js'

// Food Rescue on the rider page (update 103): a cancelled food order that was already made is offered to customers
// near the rider for 15 minutes. The rider sees the timer and how far it has gone; when someone takes it, the new order
// shows in their trips; when nobody does, they may keep the food.
export default function RescuePanel({ pulse = 0 }) {
  const [list, setList] = useState([])
  const [loadedAt, setLoadedAt] = useState(Date.now())
  const [, tick] = useState(0)
  useEffect(() => {
    let off = false
    partnerRescues().then((l) => {
      if (!off) {
        setList(l)
        setLoadedAt(Date.now())
      }
    })
    return () => { off = true }
  }, [pulse])
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000)
    const r = setInterval(() => partnerRescues().then((l) => { setList(l); setLoadedAt(Date.now()) }), 20000)
    return () => {
      clearInterval(t)
      clearInterval(r)
    }
  }, [])
  const shown = list.filter((x) => x.status === 'open' || Date.now() - loadedAt < 3 * 3600_000)
  if (!shown.length) return null
  return (
    <section className="mt-4 space-y-2">
      {shown.slice(0, 4).map((x) => {
        const left = Math.max(0, x.seconds_left - Math.floor((Date.now() - loadedAt) / 1000))
        const open = x.status === 'open' && left > 0
        return (
          <div key={x.id} className={`overflow-hidden rounded-2xl border-2 ${open ? 'border-orange-500 bg-orange-50' : x.status === 'taken' ? 'border-emerald-500 bg-emerald-50' : 'border-neutral-300 bg-white'}`}>
            <div className="flex items-center gap-2 px-3 py-2.5">
              <Flame size={18} className={open ? 'text-orange-600' : 'text-muted'} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold">Food Rescue · {x.order_number} · {x.restaurant}</p>
                <p className="truncate text-xs text-muted">{x.items.map((i) => `${i.name}${i.qty > 1 ? ` ×${i.qty}` : ''}`).join(', ')}</p>
              </div>
              {open && <span className="rounded-full bg-orange-600 px-2.5 py-1 text-sm font-black tabular-nums text-white">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>}
            </div>
            <p className={`border-t px-3 py-2 text-xs font-semibold ${open ? 'border-orange-200 text-orange-900' : x.status === 'taken' ? 'border-emerald-200 text-emerald-800' : 'border-neutral-200 text-ink'}`}>
              {open
                ? `Offered at ${rupee(x.price)} (was ${rupee(x.was_price)}) to ${x.told} customer${x.told === 1 ? '' : 's'} within ${x.km} km. Keep the food with you; wait here.`
                : x.status === 'taken'
                  ? `Taken! New order ${x.taken_order} is in your trips: deliver it and collect ${rupee(x.price)}.`
                  : 'Nobody took it in 15 minutes. You can keep the food 🙂'}
            </p>
          </div>
        )
      })}
    </section>
  )
}
