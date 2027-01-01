import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, ChevronRight, Clock, CloudRain, ShoppingBasket, UtensilsCrossed } from 'lucide-react'
import { adminListOrders, adminStats, getStore, saveStorePart, setPaused } from '../../lib/store.js'
import { rainNotice, saveRain } from '../../lib/appAdmin.js'
import { supportCounts } from '../../lib/support.js'
import { foodIsOn, setFoodOn } from '../../lib/manager.js'
import { useData } from '../../lib/useData.js'
import { useAutoRefresh } from '../../lib/useAutoRefresh.js'
import { dateStr, fmtTime } from '../../lib/format.js'
import PaymentCheck from '../admin/PaymentCheck.jsx'
import { RefundsCard } from '../admin/Refunds.jsx'
import Bills from './Bills.jsx'
import Numbers from './Numbers.jsx'
import { useManage } from './context.js'
import { isLate } from './liveOrders.js'
import { LateChip, useNow } from './Late.jsx'
import { ErrorNote, Sheet, Switch, Title, box, green, input, plain, red, toast, useRun } from './bits.jsx'

// The first page of the phone panel: is the shop open, what needs doing now, and today's numbers.
export default function ManageHome() {
  const { orders } = useManage()
  const today = dateStr()
  const { data: store, refresh: refreshStore } = useData(getStore)
  const { data: stats, refresh: refreshStats } = useData(adminStats)
  const { data: help, refresh: refreshHelp } = useData(supportCounts)
  // Unpaid "Pay now" orders wait for someone to look in the bank app.
  const { data: recent = [], refresh: refreshRecent } = useData(() => adminListOrders({ since: today }), [today])
  useAutoRefresh(() => { refreshStore(); refreshStats(); refreshHelp(); refreshRecent() }, 60_000)

  const now = useNow()
  const late = (orders ?? []).filter((o) => isLate(o, now)).length
  const alone = (orders ?? []).filter((o) => o.alone).length
  const toCheck = recent.filter((o) => o.payment_method === 'upi_now' && o.status !== 'cancelled' && ['awaiting', 'verifying', 'failed'].includes(o.payment_status))

  const todo = [
    late > 0 && ['#now', `${late} order${late > 1 ? 's are' : ' is'} late`, true],
    alone > 0 && ['/admin/board', `${alone} order${alone > 1 ? 's have' : ' has'} no rider yet`, true],
    toCheck.length > 0 && ['#pay', `${toCheck.length} UPI payment${toCheck.length > 1 ? 's' : ''} to check below`, true],
    help?.open > 0 && ['/admin/support', `${help.open} customer${help.open > 1 ? 's need' : ' needs'} help`, true],
    stats?.openComplaints > 0 && ['/admin/complaints', `${stats.openComplaints} open complaint${stats.openComplaints > 1 ? 's' : ''}`, true],
    stats?.otpOff && ['/admin/settings', 'Login SMS has stopped: recharge MSG91', true],
    stats?.outOfStock > 0 && ['/admin/products', stats.outOfStock === 1 ? '1 grocery item is out of stock' : `${stats.outOfStock} grocery items are out of stock`, false],
  ].filter(Boolean)

  return (
    <div className="space-y-6">
      <Bills />
      <ShopSwitches store={store} done={() => { refreshStore(); refreshStats() }} />

      <section className="space-y-2">
        <Title>Do this now</Title>
        {todo.length ? (
          <ul className={`${box} divide-y divide-black/5`}>
            {todo.map(([to, text, hot]) => {
              const inside = <><span className="flex min-w-0 items-center gap-3"><AlertTriangle size={19} className={`shrink-0 ${hot ? 'text-[#d0211c]' : 'text-amber-600'}`} /><span className="text-[16px] font-semibold">{text}</span></span><ChevronRight size={19} className="shrink-0 text-neutral-400" /></>
              const cls = 'flex min-h-14 items-center justify-between gap-3 px-4 py-2'
              return <li key={to}>{to.startsWith('#') ? <a href={to} className={cls}>{inside}</a> : <Link to={to} className={cls}>{inside}</Link>}</li>
            })}
          </ul>
        ) : (
          <p className={`${box} flex items-center gap-3 p-4 text-[16px] font-semibold text-emerald-800`}><CheckCircle2 size={20} /> Nothing is waiting for you.</p>
        )}
      </section>

      <Ongoing orders={orders} now={now} />

      {toCheck.length > 0 && (
        <section id="pay" className="space-y-2 scroll-mt-24">
          <Title>UPI payments to check</Title>
          <p className="px-1 text-[14px] text-neutral-600">Open your bank or UPI app. Tap paid only when you see the money there.</p>
          {toCheck.map((o) => (
            <div key={o.id} className={`${box} space-y-2 p-4`}>
              <Link to={`/admin/orders/${o.id}`} className="block font-bold">#{o.order_number} · {o.customer_name}</Link>
              <PaymentCheck order={o} store={store} onPaid={refreshRecent} />
            </div>
          ))}
        </section>
      )}
      <RefundsCard />

      <section className="space-y-3">
        <Title right={<Link to="/admin/history" className="min-h-11 content-center text-[14px] font-semibold text-[#1f6b3a]">Order history</Link>}>Orders</Title>
        <Numbers />
        <div className="grid grid-cols-2 gap-2">
          <Link to="/admin/summary" className={plain}>Cash and riders</Link>
          <Link to="/admin/food/payouts" className={plain}>Pay restaurants</Link>
        </div>
      </section>
    </div>
  )
}

/* ---------- orders that are not delivered yet ---------- */

// The order that is most late first, then the one that must go next.
function Ongoing({ orders, now }) {
  const list = (orders ?? []).filter((o) => o.group === 'todo' || o.group === 'running')
    .sort((a, b) => (a.promiseAt ?? '9').localeCompare(b.promiseAt ?? '9') || a.at.localeCompare(b.at))
  return (
    <section id="now" className="scroll-mt-24 space-y-2">
      <Title right={<Link to="/admin/board" className="min-h-11 content-center text-[14px] font-semibold text-[#1f6b3a]">All orders</Link>}>Ongoing orders{list.length > 0 && ` · ${list.length}`}</Title>
      {!orders ? <div className={`${box} h-20 animate-pulse`} /> : !list.length ? <p className={`${box} p-4 text-[16px] text-neutral-700`}>No order is open right now.</p> : (
        <ul className={`${box} divide-y divide-black/5`}>
          {list.map((o) => {
            const Icon = o.kind === 'food' ? UtensilsCrossed : ShoppingBasket
            return (
              <li key={o.key}>
                <Link to={o.page} className="flex items-start gap-3 px-4 py-3">
                  <span className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl text-white ${o.kind === 'food' ? 'bg-[#d0211c]' : 'bg-[#1f6b3a]'}`}><Icon size={16} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2"><b className="truncate text-[16px]">{o.no}</b><LateChip o={o} now={now} /></span>
                    <span className="mt-0.5 block text-[14px] text-neutral-700">{o.from} → {o.name}</span>
                    <span className={`block text-[14px] font-semibold ${o.alone ? 'text-red-700' : 'text-[#14201a]'}`}>{o.stage}</span>
                    {o.riderName && <span className="block text-[14px] text-neutral-600">Rider: {o.riderName}</span>}
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/* ---------- open or closed ---------- */

function ShopSwitches({ store, done }) {
  const { data: foodOn, reload: reloadFood } = useData(foodIsOn)
  const { data: rain, reload: reloadRain } = useData(rainNotice)
  const [ask, setAsk] = useState('')      // '', 'grocery', 'food', 'time'
  const { busy, error, run } = useRun()
  if (!store) return <div className={`${box} h-64 animate-pulse`} />
  const groceryOn = !store.paused
  const grocery = (on) => run(async () => { await setPaused(!on); await done(); setAsk(''); toast(on ? 'Grocery is open' : 'Grocery is closed') })
  const food = (on) => run(async () => { await setFoodOn(on); await reloadFood(); setAsk(''); toast(on ? 'Food is open' : 'Food is closed') })
  const both = groceryOn && foodOn !== false
  const none = !groceryOn && foodOn === false

  return (
    <section className={`${box} overflow-hidden`}>
      <div className={`px-4 pb-4 pt-5 text-white ${none ? 'bg-[#a81914]' : both ? 'bg-[#1f6b3a]' : 'bg-[#9a5b00]'}`}>
        <p className="text-[26px] font-bold leading-tight">{none ? 'Jholzo is closed' : both ? 'Jholzo is open' : groceryOn ? 'Food is closed' : 'Grocery is closed'}</p>
        <button type="button" onClick={() => setAsk('time')} className="mt-2 flex min-h-11 items-center gap-2 rounded-full bg-white/20 px-4 text-[15px] font-semibold">
          <Clock size={17} /> {fmtTime(store.open_time)} to {fmtTime(store.close_time)} · Change
        </button>
      </div>
      <ul className="divide-y divide-black/5">
        <Line icon={ShoppingBasket} color="text-[#1f6b3a]" title="Grocery orders" text={groceryOn ? 'Customers can order' : 'Nobody can order'} on={groceryOn} busy={busy} onChange={(on) => (on ? grocery(true) : setAsk('grocery'))} />
        <Line icon={UtensilsCrossed} color="text-[#d0211c]" title="Food orders" text={foodOn === false ? 'Every restaurant is closed' : 'Customers can order'} on={foodOn !== false} busy={busy || foodOn === undefined} onChange={(on) => (on ? food(true) : setAsk('food'))} />
        {rain && <Line icon={CloudRain} color="text-sky-700" title="Heavy rain message" text={rain.rain_on ? 'Customers see “orders may take longer”' : 'Turn on when rain slows delivery'} on={rain.rain_on} busy={busy}
          onChange={(on) => run(async () => { await saveRain({ ...rain, rain_on: on }); await reloadRain(); toast(on ? 'Rain message is on' : 'Rain message is off') })} />}
      </ul>
      {error && <div className="p-3"><ErrorNote text={error} /></div>}

      {(ask === 'grocery' || ask === 'food') && (
        <Sheet title={ask === 'grocery' ? 'Close grocery?' : 'Close all food?'} onClose={() => setAsk('')}
          text={ask === 'grocery' ? 'No new grocery orders until you turn it on again. Orders you already have stay.' : 'Every restaurant closes until you turn food on again. For one restaurant only, use Restaurants.'}>
          <div className="space-y-2">
            <ErrorNote text={error} />
            <button type="button" disabled={busy} onClick={() => (ask === 'grocery' ? grocery(false) : food(false))} className={red}>{busy ? 'Closing…' : ask === 'grocery' ? 'Close grocery' : 'Close all food'}</button>
            <button type="button" onClick={() => setAsk('')} className={plain}>Stay open</button>
          </div>
        </Sheet>
      )}
      {ask === 'time' && <Timings onClose={() => setAsk('')} done={done} />}
    </section>
  )
}

function Line({ icon: Icon, color, title, text, on, onChange, busy }) {
  return (
    <li className="flex min-h-[72px] items-center gap-3 px-4 py-3">
      <Icon size={22} className={`shrink-0 ${color}`} />
      <span className="min-w-0 flex-1"><span className="block text-[17px] font-bold leading-tight">{title}</span><span className="text-[14px] text-neutral-600">{text}</span></span>
      <Switch on={on} onChange={onChange} label={title} busy={busy} />
    </li>
  )
}

const TIMES = [['open_time', 'Opens at'], ['close_time', 'Closes at']]
const MORE_TIMES = [['cutoff_time', 'Last grocery order for today'], ['slot_start', 'Grocery delivery starts'], ['slot_end', 'Grocery delivery ends']]

function Timings({ onClose, done }) {
  const { data: store } = useData(getStore)
  const [v, setV] = useState({})
  const { busy, error, run, setError } = useRun()
  const val = (k) => String(v[k] ?? store?.[k] ?? '').slice(0, 5)
  const save = async () => {
    if (!(val('open_time') < val('close_time'))) return setError('The closing time must be after the opening time.')
    if (val('slot_start') >= val('slot_end')) return setError('Delivery must end after it starts.')
    const ok = await run(async () => { await saveStorePart(v); await done() })
    if (ok) { toast('Timings saved'); onClose() }
  }
  const row = ([k, label]) => (
    <label key={k} className="block">
      <span className="text-[14px] font-semibold text-neutral-700">{label}</span>
      <input type="time" value={val(k)} onChange={(e) => setV({ ...v, [k]: e.target.value })} className={`${input} mt-1`} />
    </label>
  )
  return (
    <Sheet title="Jholzo timings" text="Every day. Restaurants can only take orders inside these hours." onClose={onClose}>
      <div className="grid grid-cols-2 gap-3">{TIMES.map(row)}</div>
      <details className="mt-3 rounded-2xl bg-neutral-100 px-4 py-1">
        <summary className="min-h-11 cursor-pointer content-center text-[15px] font-semibold">More grocery timings</summary>
        <div className="space-y-3 pb-3">{MORE_TIMES.map(row)}</div>
      </details>
      <div className="mt-4 space-y-2"><ErrorNote text={error} />
        <button type="button" disabled={busy || !store || !Object.keys(v).length} onClick={save} className={green}>{busy ? 'Saving…' : 'Save timings'}</button></div>
    </Sheet>
  )
}
