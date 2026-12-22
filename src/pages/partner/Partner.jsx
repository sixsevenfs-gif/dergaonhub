import { useState } from 'react'
import { Link } from 'react-router-dom'
import { BellRing, Check, ChevronDown, HandCoins, LogOut, RefreshCw, ShoppingBasket, Undo2, UtensilsCrossed } from 'lucide-react'
import Wordmark from '../../components/Wordmark.jsx'
import PartnerLogin from './PartnerLogin.jsx'
import TeamOrderCard from './TeamOrderCard.jsx'
import NewGroceryOrder from './NewGroceryOrder.jsx'
import PartnerOrderCard from './PartnerOrderCard.jsx'
import StockButton from './StockSheet.jsx'
import SabziRatesButton from './SabziRates.jsx'
import { stageOf } from './stage.js'
import { card } from '../../components/ui.js'
import { adminSignOut, getStore, partnerCheck, partnerOrders, partnerSession, riderDayMoney, riderGiveBack } from '../../lib/store.js'
import FoodRides from './FoodRides.jsx'
import { RestaurantSide } from '../restaurant/StockHome.jsx'
import { useData } from '../../lib/useData.js'
import { useLiveCheck } from '../../lib/useLiveCheck.js'
import { addDays, dateStr, rupee, withLateExpress } from '../../lib/format.js'
import PayRider from '../../components/PayRider.jsx'
import PayBack, { CASH_BY } from './PayBack.jsx'
import { DEMO_MODE } from '../../config.js'

// Delivery partner (rider) page: one day's orders, a shopping list for the trip,
// and per order: tick items, "On the way", "Arriving soon", "Delivered + bill".
// Only riders and the admin can open it; the database checks this again for every action.
export default function Partner() {
  const { data: session, error, reload } = useData(partnerSession)
  if (session === undefined && !error) return null
  if (!session?.role) return <PartnerLogin onDone={reload} denied={!!session?.email} />
  if (session.role === 'restaurant') return <RestaurantSide session={session} />
  return <PartnerRun session={session} />
}

const ORDER = { arriving: 0, on_the_way: 1, ready: 2, new: 3, done: 4 }

// Took an order but can't go: give it back before leaving the store, so another rider can take it.
function GiveBackOrder({ order: o, onDone }) {
  const [error, setError] = useState('')
  const back = async () => {
    if (!window.confirm(`Give order #${o.order_number} back? Every rider will see it again.`)) return
    setError('')
    try {
      await riderGiveBack(o.id)
      onDone()
    } catch (err) {
      setError(err.message)
    }
  }
  return (
    <div className="-mt-1 px-2">
      <button type="button" onClick={back} className="flex h-10 items-center gap-1.5 text-sm font-medium text-muted underline">
        <Undo2 size={15} /> Can't go? Give it back
      </button>
      {error && <p className="rounded-xl bg-red-500/10 p-2.5 text-sm text-red-700">{error}</p>}
    </div>
  )
}

// The day's money the rider gives back to the owner (update 044). Riders are paid a salary, so everything a
// customer pays belongs to the store: cash collected − paid at the shop − already given back.
function GiveBack({ money: m, date, store, onError }) {
  const due = Math.round(Number(m.to_return) * 100) / 100
  const pending = Number(m.cash_pending || 0)
  const line = (label, value) => <div className="flex justify-between gap-3 text-muted"><span>{label}</span><span className="shrink-0">{value}</span></div>
  // Paid in full but the cash is still in the rider's pocket: that is what the card is about until the admin has it.
  const cashLeft = due === 0 && pending > 0
  const settled = due === 0 && !cashLeft && (m.delivered > 0 || Number(m.returned) > 0)
  return (
    <section className={`${card} mt-3 p-4`}>
      <div className="flex items-center gap-3">
        <HandCoins size={22} className={due > 0 || cashLeft ? 'text-orange-600' : 'text-emerald-600'} />
        <span className="flex-1 font-semibold">
          {due < 0 ? 'Admin owes you' : cashLeft ? `Hand cash to admin by ${CASH_BY}` : settled ? 'All given back' : due > 0 ? 'Give back to admin' : 'Money for the admin'}
        </span>
        <span className={`text-2xl font-black ${due > 0 || cashLeft ? 'text-orange-700' : 'text-emerald-700'}`}>
          {settled ? <Check size={24} /> : rupee(cashLeft ? pending : Math.abs(due))}
        </span>
      </div>
      <div className="mt-2 space-y-1 text-sm">
        {line(`Cash from customers today (${m.delivered} delivered)`, rupee(m.cash))}
        {line('Paid at the shop today', `− ${rupee(m.shop)}`)}
        {Number(m.returned) > 0 && line('Given back today', `− ${rupee(m.returned)}`)}
        {Number(m.paid_to_rider) > 0 && line('Admin paid you today', `+ ${rupee(m.paid_to_rider)}`)}
        {Number(m.earlier) !== 0 && line(Number(m.earlier) > 0 ? 'Still to give back from earlier days' : 'Admin owed you from earlier days', Number(m.earlier) > 0 ? `+ ${rupee(m.earlier)}` : `− ${rupee(-m.earlier)}`)}
      </div>
      {pending > 0 && (
        <p className="mt-2 rounded-lg bg-orange-500/10 px-3 py-2 text-sm font-semibold text-orange-700">
          Cash {rupee(pending)}: hand it to the admin by {CASH_BY}. It shows here until the admin marks it received.
        </p>
      )}
      <p className="mt-2 text-xs text-muted">
        {due < 0
          ? 'You paid the shop for orders the customer paid by UPI or QR (that money went to the store). Ask the admin for it.'
          : due === 0 && !settled && !cashLeft
            ? 'Nothing to give back yet. After each delivery, pay that order from its card below, or everything at once here.'
            : 'Everything customers pay goes to the store, delivery and packaging charges too. Pay each order from its card below, or everything at once here.'}
      </p>
      {due > 0 && (
        <div className="mt-3">
          <PayBack amount={due} date={date} store={store} riderName={m.name} onError={onError} />
        </div>
      )}
    </section>
  )
}

// The owner on the rider page: what each rider holds right now (details in Admin → Daily summary).
function RidersMoney({ rows, date }) {
  const [error, setError] = useState('')
  return (
    <section className={`${card} mt-3 p-4`}>
      <div className="flex items-center gap-3">
        <HandCoins size={22} className="text-brand" />
        <span className="flex-1 font-semibold">Money with riders</span>
        <Link to="/admin/summary" className="text-xs font-semibold text-muted underline">Details</Link>
      </div>
      {rows.length ? (
        <ul className="mt-2 divide-y divide-line/60 text-sm">
          {rows.map((r) => {
            const due = Number(r.to_return)
            return (
              <li key={r.rider_id} className="flex justify-between py-2">
                <span><b>{r.name}</b> <span className="text-muted">· {r.delivered} delivered</span></span>
                <span className="text-right">
                  <span className={`block font-semibold ${due > 0 ? 'text-orange-700' : due < 0 ? 'text-sky-700' : 'text-emerald-700'}`}>
                    {due > 0 ? `Gives you ${rupee(due)}` : due < 0 ? `You owe ${rupee(-due)}` : 'Settled ✓'}
                  </span>
                  {Number(r.cash_pending) > 0 && <span className="block text-xs text-orange-700">{rupee(r.cash_pending)} cash coming by {CASH_BY}</span>}
                  <PayRider row={r} date={date} onError={setError} />
                </span>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-muted">No rider deliveries yet. Each rider's money to give back shows here.</p>
      )}
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
    </section>
  )
}

const TEAM_STAGE = { new: 'Waiting', ready: 'Shopping & packing', on_the_way: 'On the way', arriving: 'Arriving', done: 'Delivered' }

function PartnerRun({ session }) {
  const [date, setDate] = useState(dateStr())
  // A late Express order shows without its Express charge (update 054 takes it off when the rider leaves).
  const { data: orders, error, reload } = useData(() => partnerOrders(date).then((list) => list.map(withLateExpress)), [date])
  const { data: store } = useData(getStore)
  const { data: money, reload: reloadMoney } = useData(() => riderDayMoney(date), [date])
  const [showList, setShowList] = useState(false)
  const [moneyError, setMoneyError] = useState('')
  // Grocery | Food, like the customer app. Remembered on this phone.
  const [tab, setTabState] = useState(() => {
    try { return localStorage.getItem('partner_tab') === 'food' ? 'food' : 'grocery' } catch { return 'grocery' }
  })
  const setTab = (t) => {
    setTabState(t)
    try { localStorage.setItem('partner_tab', t) } catch { /* private mode */ }
  }
  const [pulse, setPulse] = useState(0)
  const [foodCount, setFoodCount] = useState({ fresh: 0, mine: 0 })

  // Update 100: a tiny fingerprint of every order's step (grocery and food) every 5 seconds and when the page comes
  // back to the front. When it changes (a new order, or another phone on the same account tapped "On the way" or
  // "Delivered"), the orders load again, so every phone shows the same thing within seconds.
  useLiveCheck(() => partnerCheck(date), () => {
    reload()
    reloadMoney()
    setPulse((n) => n + 1)
  }, { every: 5000, fullEvery: 2 * 60000, key: date })

  const all = (orders ?? []).filter((o) => o.status !== 'cancelled').sort((a, b) => ORDER[stageOf(a)] - ORDER[stageOf(b)])
  // A rider: only the orders assigned to them (updates 032, 033). The owner: every order.
  const rider = session.role === 'rider'
  const buying = store?.riders_buy !== false
  // A rider: their own orders, plus open ones (update 056: confirmed, nobody delivering yet), which every rider
  // sees; whoever does anything on one first (tick, On the way, Delivered) gets it. The owner: every order.
  const isOpen = (o) => o.status === 'confirmed' && !o.rider_id && !o.dispatch
  const list = rider ? all.filter((o) => o.rider_id === session.userId || o.delivered_by === session.userId || isOpen(o)) : all
  const mine = list.filter((o) => !isOpen(o))
  // Update 108: a rider also sees the team's other confirmed orders (whose it is), and can take one over.
  // Since 2026-12-22 the owner too: riders' orders sit in "Team's orders" (address, Map, time, Take over), not in the list.
  const team = all.filter((o) => o.status === 'confirmed' && o.rider_id && o.rider_id !== session.userId)
  const own = mine.filter((o) => !team.includes(o))
  const refresh = () => {
    reload()
    reloadMoney()
  }
  const left = mine.filter((o) => o.status === 'confirmed')
  const delivered = mine.filter((o) => o.status === 'completed').length
  const cash = left.filter((o) => o.payment_method === 'cash').reduce((s, o) => s + o.total, 0)
  // Cash already taken from delivered orders (what the rider should hand over).
  const inHand = mine.filter((o) => o.status === 'completed' && o.payment_method === 'cash').reduce((s, o) => s + (o.cash_collected || o.total), 0)

  // Everything still to buy for confirmed orders, added up, with what to pay the shop (update 043): the buy
  // price, or the MRP when there is none yet.
  const shopping = Object.values(
    left.flatMap((o) => o.items).reduce((all, i) => {
      const unit = i.buy_price ?? i.mrp
      const key = `${i.name_snapshot}|${unit ?? ''}`
      all[key] ??= { key, name: i.name_snapshot, quantity: 0, unit: unit == null ? null : Number(unit), atMrp: i.buy_price == null, sabzi: !!i.sabzi }
      all[key].quantity += i.quantity
      return all
    }, {}),
  ).sort((a, b) => a.name.localeCompare(b.name))
  const priced = shopping.some((s) => s.unit != null)
  const shopTotal = shopping.reduce((t, s) => t + (s.unit ?? 0) * s.quantity, 0)

  const today = dateStr()
  const days = [[today, 'Today'], [addDays(today, 1), 'Tomorrow']]

  // Grocery orders in the order of the work: new ones nobody took, to shop and pack, on the way, delivered.
  const groups = [
    ['open', 'New · nobody going yet', 'text-brand', list.filter(isOpen)],
    ['new', 'Waiting to be confirmed', 'text-amber-700', own.filter((o) => stageOf(o) === 'new')],
    ['ready', 'To shop and pack', 'text-ink', own.filter((o) => stageOf(o) === 'ready')],
    ['moving', 'On the way', 'text-sky-700', own.filter((o) => ['on_the_way', 'arriving'].includes(stageOf(o)))],
    ['done', 'Delivered', 'text-emerald-700', own.filter((o) => stageOf(o) === 'done')],
  ].filter((g) => g[3].length)
  const groceryBadge = list.filter((o) => isOpen(o) || (o.status !== 'completed')).length
  const foodBadge = foodCount.fresh + foodCount.mine

  return (
    <main className="mx-auto min-h-screen max-w-md px-4 pb-16 pt-4 font-ui">
      <header className="flex h-12 items-center justify-between">
        <Wordmark />
        <div className="flex items-center gap-1">
          <span className="rounded-md bg-brand px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-white">Partner</span>
          <button type="button" aria-label="Refresh" onClick={() => { reload(); reloadMoney(); setPulse((n) => n + 1) }} className="flex h-11 w-10 items-center justify-center text-muted active:rotate-180 active:transition-transform"><RefreshCw size={18} /></button>
          {!DEMO_MODE && (
            <button type="button" aria-label="Log out" title={session.email} onClick={adminSignOut} className="flex h-11 w-10 items-center justify-center text-muted"><LogOut size={20} /></button>
          )}
        </div>
      </header>

      {/* Grocery | Food, each with how many orders need someone. */}
      <nav className="sticky top-0 z-20 -mx-4 mt-2 bg-[var(--color-page,#f6f7f5)]/95 px-4 py-2 backdrop-blur" role="tablist">
        <div className="grid grid-cols-2 gap-1 rounded-2xl bg-mint p-1">
          {[['grocery', 'Grocery', ShoppingBasket, groceryBadge, 'bg-brand'], ['food', 'Food', UtensilsCrossed, foodBadge, 'bg-red-600']].map(([k, label, Icon, n, on]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={`relative flex h-12 items-center justify-center gap-2 rounded-xl text-[15px] font-bold transition-all ${tab === k ? `${on} text-white shadow` : 'text-ink/70'}`}>
              <Icon size={18} /> {label}
              {n > 0 && (
                <span className={`min-w-6 rounded-full px-1.5 text-center text-xs font-black leading-6 ${tab === k ? 'bg-white text-ink' : k === 'food' ? 'bg-red-600 text-white' : 'bg-brand text-white'}`}>{n}</span>
              )}
            </button>
          ))}
        </div>
      </nav>

      {/* Jholzo Food (update 064): restaurant orders to pick up and deliver now. Kept mounted so its count stays live. */}
      <div className={tab === 'food' ? '' : 'hidden'}>
        <FoodRides store={store ?? {}} pulse={pulse} onCounts={setFoodCount} standalone />
      </div>

      {tab === 'grocery' && (
        <>
          <div className="mt-2 flex rounded-full bg-mint p-1">
            {days.map(([d, label]) => (
              <button key={d} type="button" onClick={() => setDate(d)}
                className={`h-10 flex-1 rounded-full text-sm font-semibold transition-all ${date === d ? 'bg-brand text-white shadow-sm' : 'text-ink/70'}`}>
                {label}
              </button>
            ))}
          </div>

        <section className="mt-4 grid grid-cols-3 gap-2 text-center">
          {[[left.length, 'To deliver'], [delivered, 'Delivered'], cash > 0 ? [rupee(cash), 'Cash to collect'] : [rupee(inHand), 'Cash collected']].map(([n, label]) => (
            <div key={label} className={`${card} px-2 py-3`}>
              <div className="text-xl font-semibold leading-none">{n}</div>
              <div className="mt-1 text-[11px] text-muted">{label}</div>
              {label === 'Cash to collect' && inHand > 0 && <div className="mt-0.5 text-[10px] text-emerald-700">{rupee(inHand)} collected</div>}
            </div>
          ))}
        </section>

        {/* Riders buy at the shop (Settings, update 048): a rider always sees their money card (₹0 until a delivery);
            the owner sees every rider. Off (missing before 048 = on): the owner buys, no money card. */}
        {buying && Array.isArray(money) && (rider ? (
          <GiveBack
            money={money.find((r) => r.rider_id === session.userId) ?? { name: 'Rider', delivered: 0, cash: 0, shop: 0, returned: 0, earlier: 0, to_return: 0 }}
            date={date} store={store ?? {}} onError={setMoneyError}
          />
        ) : (
          <RidersMoney rows={money} date={date} />
        ))}
        {moneyError && <p className="mt-2 rounded-xl bg-red-500/10 p-3 text-sm text-red-700">{moneyError}</p>}

        {shopping.length > 0 && (
          <section className={`${card} mt-3 overflow-hidden`}>
            <button type="button" onClick={() => setShowList(!showList)} className="flex w-full items-center gap-3 p-4 text-left">
              <ShoppingBasket size={20} className="text-brand" />
              <span className="flex-1 font-semibold">Shopping list · {shopping.length} items</span>
              {priced && <span className="font-semibold">{rupee(shopTotal)}</span>}
              <ChevronDown size={20} className={`text-muted transition-transform ${showList ? 'rotate-180' : ''}`} />
            </button>
            {showList && (
              <ul className="divide-y divide-line/60 border-t border-line px-4 text-sm">
                {shopping.map((s) => (
                  <li key={s.key} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="flex-1">
                      {s.name}
                      {s.unit != null && (
                        <span className={`block text-xs font-semibold ${s.atMrp ? 'text-amber-700' : 'text-emerald-700'}`}>
                          {s.atMrp ? 'MRP ' : s.sabzi ? 'Pay sabzi supplier ' : 'Pay '}{rupee(s.unit)}{s.quantity > 1 ? ` × ${s.quantity} = ${rupee(s.unit * s.quantity)}` : ''}{s.atMrp ? ' · bargain, pay less' : ''}
                        </span>
                      )}
                    </span>
                    <b>×{s.quantity}</b>
                  </li>
                ))}
                {priced && (
                  <li className="flex justify-between py-3 text-base font-semibold"><span>{buying || !rider ? 'Total at the shop' : 'Pay the sabzi supplier'}</span><span>{rupee(shopTotal)}</span></li>
                )}
              </ul>
            )}
          </section>
        )}

        <SabziRatesButton />
        <StockButton />

        {error && <p className="mt-4 rounded-xl bg-red-500/10 p-3 text-sm text-red-700">{error.message}</p>}

          <section className="mt-4 space-y-5">
            {team.length > 0 && (
              <div className="space-y-3">
                <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-muted">Team's orders · {team.length}</h2>
                {team.map((o) => (
                  <TeamOrderCard key={o.id} kind="grocery" id={o.id} number={o.order_number}
                    stage={TEAM_STAGE[stageOf(o)] ?? ''} title={o.customer_name}
                    address={[o.address, o.area].filter(Boolean).join(', ')} lat={o.lat} lng={o.lng} placedAt={o.created_at}
                    items={(o.items ?? []).map((i) => `${i.name_snapshot} ×${i.quantity}`).join(', ')}
                    total={o.total} payment={o.payment_method === 'cash' ? 'cash' : 'UPI'} riderName={o.rider_name}
                    onTaken={() => { reload(); reloadMoney(); setPulse((n) => n + 1) }} />
                ))}
              </div>
            )}
            {groups.map(([k, title, cls, rows]) => (
              <div key={k} className="space-y-3">
                <h2 className={`flex items-center gap-2 text-sm font-bold uppercase tracking-wide ${cls}`}>
                  {k === 'open' && <BellRing size={15} />}{title} · {rows.length}
                </h2>
                {/* A rider sees a new order nobody took as one "Take this order" card, like food (since 2026-12-22). */}
                {rows.map((o) => (rider && k === 'open' ? (
                  <NewGroceryOrder key={o.id} order={o} onTaken={() => { setPulse((n) => n + 1); return Promise.all([reload(), reloadMoney()]) }} />
                ) : (
                  <div key={o.id} className="space-y-3">
                    <PartnerOrderCard
                      order={o} store={store ?? {}} isAdmin={session.role === 'admin'} userId={session.userId} auto={!!store?.whatsapp_auto}
                      date={date} balance={buying && Array.isArray(money) ? Number(money.find((r) => r.rider_id === session.userId)?.to_return ?? 0) : null}
                      riderName={money?.find?.((r) => r.rider_id === session.userId)?.name} onChanged={() => { reload(); reloadMoney(); setPulse((n) => n + 1) }}
                    />
                    {rider && o.rider_id === session.userId && o.status === 'confirmed' && !o.dispatch && <GiveBackOrder order={o} onDone={refresh} />}
                  </div>
                )))}
              </div>
            ))}
            {orders && !groups.length && !team.length && (
              <p className={`${card} p-8 text-center text-muted`}>
                {rider ? 'No grocery orders yet. A new order rings and shows up here.' : 'No orders for this day yet.'}
              </p>
            )}
          </section>
        </>
      )}

      {session.role === 'admin' && (
        <Link to="/admin" className="mt-8 block text-center text-sm text-muted underline">Back to admin</Link>
      )}
    </main>
  )
}
