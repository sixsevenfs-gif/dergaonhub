import { useState } from 'react'
import { foodSales } from '../../lib/foodAdmin.js'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import StatusBadge from '../../components/StatusBadge.jsx'
import Toggle from '../../components/Toggle.jsx'
import { lcard } from '../../components/ui.js'
import { adminListComplaints, adminListOrders, adminStats, getStore, ordersCheck, setPaused } from '../../lib/store.js'
import PaymentCheck from './PaymentCheck.jsx'
import DayReport from './DayReport.jsx'
import { RefundsCard } from './Refunds.jsx'
import BlockAlerts from './BlockAlerts.jsx'
import { RainSwitch } from './app/AppStatusExtras.jsx'
import { useData } from '../../lib/useData.js'
import { useLiveCheck } from '../../lib/useLiveCheck.js'
import { useRole } from '../../lib/role.js'
import { BOOKS_ON } from '../../config.js'
import { bookBills, daysLeft, dayText } from '../../lib/books.js'
import { hiddenHere, isFullAdmin } from '../../lib/adminMode.js'
import { dateStr, fmtClock, itemsText, rupee, timeAgo } from '../../lib/format.js'

function Stat({ label, value, to, hot }) {
  return (
    <Link to={to} className={`${lcard} block p-4 ${hot ? 'border-2 border-neutral-900 shadow-[0_0_0_3px_#E8FF3A]' : ''}`}>
      <div className="text-sm text-neutral-500">{label}</div>
      <div className="mt-1 text-2xl font-black">{value}</div>
    </Link>
  )
}

// Grocery, Food or both added together: the numbers on the home page (remembered on this computer).
const VIEW_KEY = 'jholzo-admin-home-view'
const VIEWS = [['grocery', 'Grocery'], ['food', 'Food'], ['both', 'Both']]
const readView = () => {
  try { return localStorage.getItem(VIEW_KEY) || 'both' } catch { return 'both' }
}

export default function AdminHome() {
  const [view, setViewState] = useState(readView)
  const setView = (v) => {
    setViewState(v)
    try { localStorage.setItem(VIEW_KEY, v) } catch { /* only a convenience */ }
  }
  const today = dateStr()
  const { data: food, refresh: refreshFood } = useData(() => foodSales(today, today).catch(() => null), [today])
  const { data: stats, refresh: refreshStats } = useData(adminStats)
  const { data: complaints = [], refresh: refreshComplaints } = useData(() => adminListComplaints({ status: 'open' }))
  const { data: allOrders = [], refresh: refreshOrders } = useData(() => adminListOrders())
  // Live: a new or changed order reloads the numbers at once (checked every 15 s); complaints every minute.
  useLiveCheck(ordersCheck, () => {
    refreshStats()
    refreshComplaints()
    refreshOrders()
    refreshFood()
  }, { fullEvery: 60_000 })
  const { data: store } = useData(getStore)
  const { isOwner } = useRole()
  const limited = !isFullAdmin()
  // New: not on the way yet (cash orders are confirmed by themselves, update 037).
  const newOrders = allOrders.filter((o) => (o.status === 'placed' || o.status === 'confirmed') && !o.dispatch)
  // "Pay now by UPI" orders waiting for you to check the bank app.
  // Just marked paid stays here until you close it, so you can send the WhatsApp confirmation.
  const [justPaid, setJustPaid] = useState([])
  // UPI payments are checked by the owner only (bank app); the executive doesn't get this list.
  const toCheck = !isOwner ? [] : allOrders.filter(
    (o) => o.payment_method === 'upi_now' && o.status !== 'cancelled' && (['awaiting', 'verifying', 'failed'].includes(o.payment_status) || justPaid.includes(o.id)),
  )
  if (!stats) return null

  return (
    <div className="space-y-5">
      {isOwner && (
        <section className={`${lcard} flex items-center justify-between gap-3 p-4`}>
          <span>
            <span className="block font-bold">{stats.paused ? 'Store is paused' : 'Store is open'}</span>
            <span className="text-sm text-neutral-500">Pause for rain, holidays or rush days. Customers can't order while paused.</span>
          </span>
          <Toggle checked={!stats.paused} onChange={(open) => setPaused(!open)} label="Store open" />
        </section>
      )}

      {/* A customer was blocked automatically (update 127): until the owner taps Seen. */}
      <BlockAlerts />

      {/* The rain notice, one tap (update 071): it used to be only at the bottom of App → App status. */}
      {isOwner && <RainSwitch />}
      {isOwner && BOOKS_ON && !hiddenHere('/admin/books') && <BillsDue />}

      {isOwner && (stats.otpOff || (stats.otpLeft != null && stats.otpLeft <= stats.otpAlertAt)) && (
        <Link to="/admin/settings" className={`${lcard} flex items-center justify-between gap-3 border-red-200 bg-red-50 p-4 text-sm text-red-800`}>
          <span>
            {stats.otpOff
              ? <><b>OTP is off</b>: SMS could not be sent, customers are ordering without OTP. Recharge the SMS account (MSG91), then turn OTP on.</>
              : <><b>Only {stats.otpLeft} OTPs left.</b> Recharge the SMS account (MSG91), then update the count in Settings.</>}
          </span>
          <ChevronRight size={18} className="shrink-0" />
        </Link>
      )}

      <div className="flex rounded-2xl bg-neutral-200/70 p-1" role="tablist" aria-label="Show numbers for">
        {VIEWS.map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)}
            className={`h-10 flex-1 rounded-xl text-sm font-bold transition ${view === k ? (k === 'food' ? 'bg-red-600 text-white shadow' : 'bg-neutral-900 text-white shadow') : 'text-neutral-600'}`}>
            {l}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(() => {
          // Food today: waiting (new, preparing, on the way), delivered, sales of delivered orders.
          const f = { open: Number(food?.open) || 0, delivered: Number(food?.delivered) || 0, sales: Number(food?.sales) || 0 }
          const pick = (g, fd) => (view === 'grocery' ? g : view === 'food' ? fd : g + fd)
          const newCount = pick(stats.newOrders, f.open)
          return (
            <>
              <Stat label={view === 'food' ? 'Food orders waiting' : 'New orders'} value={newCount} to={view === 'food' ? '/admin/food/orders' : '/admin/orders'} hot={newCount > 0} />
              <Stat label={view === 'food' ? 'Delivered today' : "Today's deliveries"} value={pick(stats.todayOrders, f.delivered)} to={view === 'food' ? '/admin/food/orders' : '/admin/delivery'} />
              {!limited && <Stat label="Today's value" value={rupee(pick(Number(stats.todayValue) || 0, f.sales))} to={view === 'food' ? '/admin/food' : '/admin/summary'} />}
              <Stat label="Open complaints" value={stats.openComplaints} to="/admin/complaints" hot={stats.openComplaints > 0} />
            </>
          )
        })()}
      </div>

      {toCheck.length > 0 && (
        <section>
          <h2 className="text-lg font-bold">Payments to check ({toCheck.length})</h2>
          <p className="text-sm text-neutral-500">Open your bank or UPI app, find the amount, then tap. Customers see "verifying" until you do (we tell them under 10 minutes).</p>
          <div className="mt-2 space-y-2">
            {toCheck.map((o) => (
              <div key={o.id} className={`${lcard} space-y-2 p-4`}>
                <Link to={`/admin/orders/${o.id}`} className="flex items-center gap-2 font-bold">
                  #{o.order_number} <span className="font-normal text-neutral-500">{o.customer_name} · {fmtClock(o.created_at)}</span>
                </Link>
                <PaymentCheck order={o} store={store} onPaid={(id) => setJustPaid((list) => [...list, id])} />
                {justPaid.includes(o.id) && (
                  <button type="button" onClick={() => setJustPaid((list) => list.filter((x) => x !== o.id))} className="text-xs font-semibold text-neutral-500 underline">
                    Done, hide this
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Paid by UPI, then cancelled or made cheaper (update 072). The owner only. */}
      {isOwner && <RefundsCard />}

      {view === 'food' ? (
        <Link to="/admin/food/orders" className={`${lcard} flex items-center gap-3 p-4`}>
          <span className="flex-1 font-bold">Food orders today: {Number(food?.orders) || 0} <span className="font-normal text-neutral-500">· {Number(food?.open) || 0} waiting</span></span>
          <ChevronRight size={18} className="text-neutral-400" />
        </Link>
      ) : (
      <section>
        <h2 className="text-lg font-bold">New orders: call once before packing, then On the way</h2>
        <div className="mt-2 space-y-2">
          {newOrders.map((o) => (
            <Link key={o.id} to={`/admin/orders/${o.id}`} className={`${lcard} flex items-center gap-3 p-4`}>
              <span className="flex-1">
                <span className="flex items-center gap-2 font-bold">#{o.order_number} <StatusBadge status={o.status} /></span>
                <span className="text-sm text-neutral-500">{o.customer_name} · {itemsText(o.item_count)} · {fmtClock(o.created_at)}</span>
              </span>
              <span className="font-bold">{rupee(o.total)}</span>
              <ChevronRight size={18} className="text-neutral-400" />
            </Link>
          ))}
          {!newOrders.length && <p className={`${lcard} p-4 text-neutral-500`}>No new grocery orders.</p>}
          {view === 'both' && Number(food?.open) > 0 && (
            <Link to="/admin/food/orders" className={`${lcard} flex items-center gap-3 border-red-200 p-4`}>
              <span className="flex-1 font-bold text-red-700">Food orders waiting: {Number(food.open)}</span>
              <ChevronRight size={18} className="text-neutral-400" />
            </Link>
          )}
        </div>
      </section>
      )}

      <DayReport view={view} noLaunch={limited} />

      {complaints.length > 0 && (
        <section>
          <h2 className="text-lg font-bold">Open complaints</h2>
          <div className="mt-2 space-y-2">
            {complaints.slice(0, 3).map((k) => (
              <Link key={k.id} to="/admin/complaints" className={`${lcard} block p-4`}>
                <span className="block font-semibold">#{k.order_number} · {k.type}</span>
                <span className="text-sm text-neutral-500">{k.customer_name} · {timeAgo(k.created_at)}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {stats.outOfStock > 0 && (
        <Link to="/admin/products" className={`${lcard} flex items-center justify-between p-4 text-sm`}>
          <span><b>{stats.outOfStock}</b> products are out of stock</span>
          <ChevronRight size={18} />
        </Link>
      )}
    </div>
  )
}

// Update 109: a bill to pay or renew within 7 days (Hisaab → Bills).
function BillsDue() {
  const { data: bills } = useData(bookBills)
  const due = (bills ?? []).filter((b) => b.active !== false && b.next_due && daysLeft(b.next_due) <= 7)
  if (!due.length) return null
  return (
    <Link to="/admin/books/bills" className={`${lcard} flex items-center justify-between gap-3 border-amber-200 bg-amber-50 p-4 text-sm text-amber-900`}>
      <span><b>Pay soon:</b> {due.map((b) => `${b.name} · ${daysLeft(b.next_due) < 0 ? 'late' : dayText(b.next_due)}`).join(', ')}</span>
      <span className="shrink-0 font-semibold">Open →</span>
    </Link>
  )
}
