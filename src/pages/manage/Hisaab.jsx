import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDownToLine, ArrowUpFromLine, ChevronDown, ChevronRight, PencilLine, Receipt, ShoppingBasket, Trash2, UtensilsCrossed } from 'lucide-react'
import { addManagerEntry, deleteManagerEntry, managerHisaab } from '../../lib/managerBook.js'
import { useData } from '../../lib/useData.js'
import { useAutoRefresh } from '../../lib/useAutoRefresh.js'
import { addDays, dateStr, fmtClock, rupee } from '../../lib/format.js'
import { dayShort, dayText } from '../../lib/books.js'
import { ErrorNote, Sheet, Title, big, box, green, input, small, toast, useRun } from './bits.jsx'

const money = (n) => (Number(n) < 0 ? `−${rupee(-n)}` : rupee(n))
const tone = (n) => (Number(n) < 0 ? 'text-red-700' : 'text-emerald-800')
const sum = (list, f) => list.reduce((n, x) => n + Number(f(x) || 0), 0)
export const PERIODS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', '7 days'], ['month', 'This month'], ['all', 'All']]
export function periodDays(key, start) {
  const t = dateStr()
  return key === 'today' ? [t, t] : key === 'yesterday' ? [addDays(t, -1), addDays(t, -1)] : key === 'week' ? [addDays(t, -6), t] : key === 'month' ? [`${t.slice(0, 7)}-01`, t] : [start && start > addDays(t, -365) ? start : addDays(t, -365), t]
}
const KINDS = {
  expense: ['Write an expense', 'Bags, petrol, SMS, server, advertising, salary', 'What was it for?', 'Expense', Receipt],
  in: ['Put money in', 'Your own money, put into the company', 'From whom? (optional)', 'Money put in', ArrowDownToLine],
  out: ['Take money out', 'Money you take for yourself', 'What for? (optional)', 'Taken out', ArrowUpFromLine],
  balance: ['Set the balance', 'Count the cash you have and write it. Counting starts again from here.', '', 'Balance written', PencilLine],
}

// The manager's own books, from zero (update 150): the balance, the profit of the days and of every order, and what was
// spent. The owner sees the same page in Admin → Manager.
export default function Hisaab() {
  const [period, setPeriod] = useState('today')
  const [start, setStart] = useState(null)
  const [from, to] = periodDays(period, start)
  const { data, error, reload, refresh } = useData(async () => { const d = await managerHisaab(from, to); setStart(d.start_day); return d }, [from, to])
  useAutoRefresh(refresh, 60_000)
  const [write, setWrite] = useState('')

  if (error) return <ErrorNote text={error.message} />
  if (!data) return <div className={`${box} h-64 animate-pulse`} />
  if (!data.started) {
    return (
      <div className={`${box} p-6 text-center`}>
        <p className="text-[34px] font-bold tabular-nums">₹0</p>
        <h2 className="mt-1 text-[18px] font-bold">This Hisaab starts on {dayText(data.start_day)}</h2>
        <p className="mt-1 text-[15px] text-neutral-700">From that day every delivered order adds its profit here by itself.</p>
      </div>
    )
  }
  const food = data.days.map((d) => d.food), grocery = data.days.map((d) => d.grocery)
  const orderProfit = sum(food, (p) => p.profit) + sum(grocery, (p) => p.profit)
  const spent = sum(data.days, (d) => d.expenses)

  return (
    <div className="space-y-6">
      <section className={`${box} overflow-hidden`}>
        <div className="bg-[#14492a] px-4 py-5 text-white">
          <p className="text-[14px]">Company balance</p>
          <p className="text-[38px] font-bold leading-tight tabular-nums">{money(data.balance)}</p>
          <p className="text-[13px] text-white/85">{data.balance_set ? `Counted from ${rupee(data.balance_set.amount)}, written ${dayShort(dateStr(new Date(data.balance_set.at)))}` : `From ₹0 on ${dayText(data.start_day)}`}. Order profit adds by itself.</p>
        </div>
        <div className="grid grid-cols-2 gap-2 p-3">
          {['expense', 'in', 'out', 'balance'].map((k) => { const Icon = KINDS[k][4]; return <button key={k} type="button" onClick={() => setWrite(k)} className={small}><Icon size={17} /> {{ expense: 'Expense', in: 'Money in', out: 'Take out', balance: 'Set balance' }[k]}</button> })}
        </div>
      </section>

      <section className="space-y-3">
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]" role="tablist" aria-label="Which days">
          {PERIODS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={period === k} onClick={() => setPeriod(k)} className={`min-h-11 shrink-0 rounded-full px-4 text-[14px] font-semibold ${period === k ? 'bg-[#14201a] text-[#fff]' : 'border border-black/10 bg-[#fff] text-neutral-700'}`}>{label}</button>)}
        </div>
        <div className={`${box} p-4`}>
          <p className="text-[14px] text-neutral-700">Profit after expenses</p>
          <p className={`text-[34px] font-bold leading-tight tabular-nums ${tone(orderProfit - spent)}`}>{money(orderProfit - spent)}</p>
          <p className="text-[14px] text-neutral-700">Orders earned {money(orderProfit)}{spent > 0 && <> · expenses {rupee(spent)}</>}</p>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <Part icon={UtensilsCrossed} color="text-[#d0211c]" name="Food" list={food} />
            <Part icon={ShoppingBasket} color="text-[#1f6b3a]" name="Grocery" list={grocery} />
          </div>
        </div>
        {data.no_cost_products > 0 && sum(data.orders, (o) => o.no_cost) > 0 && (
          <Link to="/admin/products" className="flex items-center justify-between gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-[14px] text-amber-900"><span><b>Some groceries have no buying price,</b> so nothing is counted as earned on them. Write the prices in Products.</span><ChevronRight size={18} className="shrink-0" /></Link>
        )}
      </section>

      {data.days.length > 1 && (
        <section className="space-y-2">
          <Title>Day by day</Title>
          <ul className={`${box} divide-y divide-black/5`}>
            {data.days.map((d) => {
              const p = Number(d.food.profit) + Number(d.grocery.profit) - Number(d.expenses)
              return (
                <li key={d.day} className="flex items-center justify-between gap-3 px-4 py-3">
                  <span><b className="block text-[15px]">{dayShort(d.day)}</b><span className="text-[13px] text-neutral-700">Food {d.food.delivered} · Grocery {d.grocery.delivered}{Number(d.expenses) > 0 && ` · spent ${rupee(d.expenses)}`}</span></span>
                  <b className={`text-[17px] tabular-nums ${tone(p)}`}>{money(p)}</b>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {data.orders.length > 0 ? (
        <section className="space-y-2">
          <Title right={<span className="text-[14px] text-neutral-700">{data.orders.length}</span>}>Profit of each order</Title>
          <OrderList orders={data.orders} />
        </section>
      ) : period !== 'all' && <p className={`${box} p-6 text-center text-[15px] text-neutral-700`}>No delivered orders {period === 'today' ? 'yet today' : 'on these days'}.</p>}

      {data.entries.length > 0 && (
        <section className="space-y-2">
          <Title>Written by hand</Title>
          <ul className={`${box} divide-y divide-black/5`}>{data.entries.map((e) => <Entry key={e.id} e={e} done={reload} />)}</ul>
        </section>
      )}
      {write && <Write kind={write} start={data.start_day} onClose={() => setWrite('')} done={reload} />}
    </div>
  )
}

function Part({ icon: Icon, color, name, list }) {
  return (
    <div className="rounded-2xl bg-[#f4f6f4] p-3">
      <p className="flex items-center gap-1.5 text-[15px] font-bold"><Icon size={16} className={color} /> {name}</p>
      <p className={`mt-1 text-[22px] font-bold leading-tight tabular-nums ${tone(sum(list, (p) => p.profit))}`}>{money(sum(list, (p) => p.profit))}</p>
      <dl className="mt-1 text-[13px] text-neutral-700">
        <div className="flex justify-between"><dt>Orders came</dt><dd>{sum(list, (p) => p.came)}</dd></div>
        <div className="flex justify-between"><dt>Delivered</dt><dd>{sum(list, (p) => p.delivered)}</dd></div>
        <div className="flex justify-between"><dt>Cancelled</dt><dd>{sum(list, (p) => p.cancelled)}</dd></div>
        <div className="flex justify-between"><dt>Sales</dt><dd>{rupee(sum(list, (p) => p.sales))}</dd></div>
      </dl>
    </div>
  )
}

const STEP = 20
function OrderList({ orders }) {
  const [open, setOpen] = useState('')
  const [many, setMany] = useState(STEP)
  return (
    <>
      <ul className={`${box} divide-y divide-black/5`}>
        {orders.slice(0, many).map((o) => {
          const on = open === o.id, food = o.kind === 'food'
          return (
            <li key={o.id}>
              <button type="button" onClick={() => setOpen(on ? '' : o.id)} aria-expanded={on} className="flex min-h-16 w-full items-center gap-3 px-4 py-2 text-left">
                <span className="min-w-0 flex-1"><b className="block truncate text-[15px]">{o.no} · {o.place}</b><span className="block truncate text-[13px] text-neutral-700">{dayShort(o.day)}, {fmtClock(o.at)} · {o.name}</span></span>
                <b className={`shrink-0 text-[17px] tabular-nums ${tone(o.profit)}`}>{money(o.profit)}</b>
                <ChevronDown size={17} className={`shrink-0 text-neutral-500 ${on ? 'rotate-180' : ''}`} />
              </button>
              {on && (
                <div className="space-y-1 bg-[#f4f6f4] px-4 py-3 text-[14px] tabular-nums">
                  <Row a={o.status === 'cancelled' ? 'Cancelled: customer paid' : 'Customer paid'} b={rupee(o.total)} />
                  <Row a={food ? 'Restaurant gets' : 'Groceries cost you'} b={`−${rupee(o.cost)}`} />
                  {Number(o.rider) > 0 && <Row a="Rider and petrol" b={`−${rupee(o.rider)}`} />}
                  <div className="border-t border-black/10 pt-1 font-bold"><Row a={Number(o.profit) < 0 ? 'Loss' : 'You earn'} b={money(o.profit)} /></div>
                  {o.no_cost > 0 && <p className="text-[13px] text-amber-900">{o.no_cost} item{o.no_cost > 1 ? 's have' : ' has'} no buying price: counted as earning nothing.</p>}
                  <Link to={food ? `/admin/food/orders/${o.id}` : `/admin/orders/${o.id}`} className="inline-flex min-h-11 items-center gap-1 font-semibold text-[#1f6b3a]">Open the order <ChevronRight size={16} /></Link>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {orders.length > many && <button type="button" onClick={() => setMany(many + STEP * 2)} className={`${big} border border-black/10 bg-[#fff]`}>Show more ({orders.length - many})</button>}
    </>
  )
}
const Row = ({ a, b }) => <p className="flex justify-between gap-3"><span>{a}</span><span>{b}</span></p>

function Entry({ e, done }) {
  const { busy, error, run } = useRun()
  const plus = e.kind === 'in'
  return (
    <li className="px-4 py-3">
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1"><b className="block text-[15px]">{e.title || KINDS[e.kind][3]}</b><span className="text-[13px] text-neutral-700">{KINDS[e.kind][3]} · {dayShort(e.day)}{e.note && ` · ${e.note}`}</span></span>
        <b className={`text-[16px] tabular-nums ${e.kind === 'balance' ? '' : plus ? 'text-emerald-800' : 'text-red-700'}`}>{e.kind === 'balance' ? rupee(e.amount) : `${plus ? '+' : '−'}${rupee(e.amount)}`}</b>
        {!e.pay_id && <button type="button" disabled={busy} aria-label={`Delete ${e.title || KINDS[e.kind][3]}`} onClick={() => window.confirm('Delete this line?') && run(async () => { await deleteManagerEntry(e.id); await done(); toast('Deleted') })} className="grid size-11 place-items-center text-neutral-500"><Trash2 size={17} /></button>}
      </div>
      <ErrorNote text={error} />
    </li>
  )
}

function Write({ kind, start, onClose, done }) {
  const [title, text, ask, label] = KINDS[kind]
  const [v, setV] = useState({ amount: '', title: '', day: dateStr() })
  const { busy, error, run } = useRun()
  const save = async () => {
    // Not sent twice: it would count twice.
    const ok = await run(() => addManagerEntry({ kind, ...v }), { once: true })
    await done()
    if (ok) { toast(`${label}: ${rupee(v.amount)}`); onClose() }
  }
  return (
    <Sheet title={title} text={text} onClose={onClose}>
      <div className="space-y-3">
        <label className="block"><span className="text-[14px] font-semibold text-neutral-700">Amount (₹)</span><input inputMode="decimal" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value.replace(/[^0-9.]/g, '') })} className={`${input} mt-1`} /></label>
        {ask && <label className="block"><span className="text-[14px] font-semibold text-neutral-700">{ask}</span><input maxLength={120} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} className={`${input} mt-1`} /></label>}
        {kind !== 'balance' && <label className="block"><span className="text-[14px] font-semibold text-neutral-700">Day</span><input type="date" min={start} max={dateStr()} value={v.day} onChange={(e) => setV({ ...v, day: e.target.value })} className={`${input} mt-1`} /></label>}
        <ErrorNote text={error} />
        <button type="button" disabled={busy || v.amount === '' || (kind === 'expense' && !v.title.trim())} onClick={save} className={green}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </Sheet>
  )
}
