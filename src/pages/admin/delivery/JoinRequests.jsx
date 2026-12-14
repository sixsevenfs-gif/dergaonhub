import { Link } from 'react-router-dom'
import { Bike, ChevronRight, Store, UserCheck } from 'lucide-react'
import { useData } from '../../../lib/useData.js'
import { riderApplicationsWaiting } from '../../../lib/riderDesk.js'
import { restaurantApplicationsWaiting } from '../../../lib/foodRequests.js'
import RiderSignups from './RiderSignups.jsx'
import FoodApplications from '../food/FoodApplications.jsx'

// Admin → Approve: one place for everyone who asked to join Jholzo. Riders sign up in the Partner app ("Become a
// Jholzo rider"), restaurants in the Jholzo Restaurant app ("Join Jholzo"). Pick one at the top, check, approve.
export default function JoinRequests({ kind = 'riders' }) {
  const { data: riders } = useData(riderApplicationsWaiting, [kind])
  const { data: restaurants } = useData(restaurantApplicationsWaiting, [kind])
  const cards = [
    ['riders', '/admin/join', 'Riders', 'Delivery partners from the Partner app', Bike, riders ?? 0, 'bg-neutral-900', 'ring-neutral-900'],
    ['restaurants', '/admin/join/restaurants', 'Restaurants', 'Shops from the Jholzo Restaurant app', Store, restaurants ?? 0, 'bg-red-600', 'ring-red-600'],
  ]
  return (
    <div className="space-y-5">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-black"><UserCheck /> Approve</h1>
        <p className="text-sm text-neutral-500">Everyone who asked to join Jholzo. Open one, call them, check them, then approve or send back with a note.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {cards.map(([k, to, title, sub, Icon, n, bg, ring]) => {
          const active = k === kind
          return (
            <Link key={k} to={to} replace
              className={`flex items-center gap-3 rounded-2xl border bg-white p-4 transition ${active ? `border-transparent ring-2 ${ring} shadow-md` : 'border-neutral-200 hover:border-neutral-300'}`}>
              <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-white ${bg}`}><Icon size={22} /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-lg font-black">{title}</span>
                <span className="block text-xs text-neutral-500">{sub}</span>
              </span>
              <span className="text-right">
                <span className={`block text-2xl font-black ${n > 0 ? 'text-amber-600' : 'text-neutral-300'}`}>{n}</span>
                <span className="text-[11px] font-semibold text-neutral-500">waiting</span>
              </span>
              {!active && <ChevronRight size={18} className="text-neutral-400" />}
            </Link>
          )
        })}
      </div>
      {kind === 'restaurants' ? <FoodApplications embedded /> : <RiderSignups embedded />}
    </div>
  )
}
