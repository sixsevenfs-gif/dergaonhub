import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDownToLine, ArrowUpFromLine, ChevronDown, ChevronRight, NotebookPen, PencilLine, Receipt, ShoppingBasket, Trash2, TrendingUp, UtensilsCrossed } from 'lucide-react'
import { addManagerEntry, deleteManagerEntry, managerHisaab } from '../../lib/managerBook.js'
import { inPanel } from '../../lib/manager.js'
import { useData } from '../../lib/useData.js'
import { useAutoRefresh } from '../../lib/useAutoRefresh.js'
import { addDays, dateStr, fmtClock, rupee } from '../../lib/format.js'
import { dayShort, dayText } from '../../lib/books.js'
import { ErrorNote, Sheet, Title, big, box, green, input, small, toast, useRun } from './bits.jsx'

const money = (n) => (Number(n) < 0 ? `−${rupee(-n)}` : rupee(n))
const tone = (n) => (Number(n) < 0 ? 'text-red-700' : 'text-emerald-800')
// What an expense usually is: one tap instead of typing.
const USUAL = ['Petrol', 'Rider salary', 'Bags', 'Goods', 'Login SMS', 'WhatsApp', 'Server', 'Advertising']
const sum = (list, f) => list.reduce((n, x) => n + Number(f(x) || 0), 0)
export const PERIODS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', '7 days'], ['month', 'This month'], ['all', 'All']]
export function periodDays(key, start) {
  const t = dateStr()
  return key === 'today' ? [t, t] : key === 'yesterday' ? [addDays(t, -1), addDays(t, -1)] : key === 'week' ? [addDays(t, -6), t] : key === 'month' ? [`${t.slice(0, 7)}-01`, t] : [start && start > addDays(t, -365) ? start : addDays(t, -365), t]
}
const KINDS = {
  profit: ['Write the profit', 'What you earned on a day. It adds to the company balance.', 'Note (optional)', 'Profit', TrendingUp],
  expense: ['Write an expense', 'Bags, petrol, SMS, server, advertising, salary', 'What was it for?', 'Expense', Receipt],
  in: ['Put money in', 'Your own money, put into the company', 'From whom? (optional)', 'Money put in', ArrowDownToLine],
  out: ['Take money out', 'Money you take for yourself', 'What for? (optional)', 'Taken out', ArrowUpFromLine],
  balance: ['Set the balance', 'Count the cash you have and write it. Counting starts again from here.', '', 'Balance written', PencilLine],
}

// The manager's own books, from zero (updates 150, 151). The manager writes the profit, the expenses and the money put in or
// taken out; those make the balance (an expense from the own pocket does not touch it). What the orders earned is counted by itself and only shown, to help with that. The
// owner sees the same page in Admin → Manager.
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
        <p className="mt-1 text-[15px] text-neutral-700">From that day you write the profit and the expenses here.</p>
      </div>
    )
  }
  const food = data.days.map((d) => d.food), grocery = data.days.map((d) => d.grocery)
  const orderProfit = sum(food, (p) => p.profit) + sum(grocery, (p) => p.profit)
  const spent = sum(data.days, (d) => d.expenses), written = sum(data.days, (d) => d.written), own = sum(data.days, (d) => d.own)
  // Where the money went: the same name is one line.
  const went = Object.values(data.entries.filter((e) => e.kind === 'expense').reduce((m, e) => { const k = e.title.trim().toLowerCase(); m[k] ??= { name: e.title.trim(), all: 0, own: 0 }; m[k].all += Number(e.amount); if (e.own) m[k].own += Number(e.amount); return m }, {})).sort((a, b) => b.all - a.all)

  return (
    <div className="space-y-6">
      <section className={`${box} overflow-hidden`}>
        <div className="bg-[#14492a] px-4 py-5 text-white">
          <p className="text-[14px]">Company balance</p>
          <p className="text-[38px] font-bold leading-tight tabular-nums">{money(data.balance)}</p>
          <p className="text-[13px] text-white/85">{data.balance_set ? `Counted from ${rupee(data.balance_set.amount)}, written ${dayShort(dateStr(new Date(data.balance_set.at)))}` : `From ₹0 on ${dayText(data.start_day)}`}. Only what you write here changes it.</p>
        </div>
        <div className="grid grid-cols-2 gap-2 p-3">
          <button type="button" onClick={() => setWrite('profit')} className={`${green} col-span-2`}><TrendingUp size={19} /> Write the profit</button>
          {['expense', 'in', 'out', 'balance'].map((k) => { const Icon = KINDS[k][4]; return <button key={k} type="button" onClick={() => setWrite(k)} className={small}><Icon size={17} /> {{ expense: 'Expense', in: 'Money in', out: 'Take out', balance: 'Set balance' }[k]}</button> })}
        </div>
      </section>

      <details className={`${box} group`}>
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between px-4 text-[16px] font-bold">How this balance is made <ChevronDown size={18} className="group-open:rotate-180" /></summary>
        <div className="space-y-1.5 px-4 pb-4 text-[15px] tabular-nums">
          <Row a={data.balance_set ? 'Balance you wrote' : 'Start'} b={rupee(data.made.start)} />
          <Row a="+ Profit written" b={rupee(data.made.profit)} />
          <Row a="+ Money you put in" b={rupee(data.made.put_in)} />
          <Row a="− Expenses from the company" b={rupee(data.made.company)} />
          <Row a="− Money taken out" b={rupee(data.made.taken)} />
          <div className="border-t border-black/10 pt-1.5 font-bold"><Row a="Company balance" b={money(data.balance)} /></div>
          <p className="pt-1 text-[14px] text-neutral-700">Expenses from your own pocket so far: <b>{rupee(data.own_total)}</b>. They are not taken from the balance.</p>
        </div>
      </details>
      {/* In the owner's Admin → Manager the notes have a tab of their own. */}
      {inPanel() && <Link to="/admin/notes" className={`${box} flex min-h-14 items-center justify-between px-4 text-[16px] font-bold`}><span className="flex items-center gap-2"><NotebookPen size={19} /> Notes</span><ChevronRight size={18} className="text-neutral-400" /></Link>}

      <section className="space-y-3">
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]" role="tablist" aria-label="Which days">
          {PERIODS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={period === k} onClick={() => setPeriod(k)} className={`min-h-11 shrink-0 rounded-full px-4 text-[14px] font-semibold ${period === k ? 'bg-[#14201a] text-[#fff]' : 'border border-black/10 bg-[#fff] text-neutral-700'}`}>{label}</button>)}
        </div>
        <div className={`${box} p-4`}>
          <p className="text-[14px] text-neutral-700">You wrote</p>
          <dl className="grid grid-cols-2 gap-3 border-b border-black/10 pb-3">
            <div><dt className="text-[14px] font-semibold">Profit</dt><dd className="text-[26px] font-bold leading-tight tabular-nums text-emerald-800">{rupee(written)}</dd></div>
            <div><dt className="text-[14px] font-semibold">Expenses</dt><dd className="text-[26px] font-bold leading-tight tabular-nums text-red-700">{rupee(spent)}</dd></div>
          </dl>
          {spent > 0 && (
            <div className="space-y-1 border-b border-black/10 py-3 text-[15px] tabular-nums">
              <Row a="Spent from the company" b={rupee(spent - own)} />
              <Row a="Spent from your own pocket" b={rupee(own)} />
            </div>
          )}
          <p className="mt-3 text-[14px] text-neutral-700">For help: the orders earned about</p>
          <p className={`text-[26px] font-bold leading-tight tabular-nums ${tone(orderProfit)}`}>{money(orderProfit)}</p>
          <p className="text-[13px] text-neutral-700">Counted by itself, after the restaurant or goods and the rider. It is not in the balance.</p>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <Part icon={UtensilsCrossed} color="text-[#d0211c]" name="Food" list={food} />
            <Part icon={ShoppingBasket} color="text-[#1f6b3a]" name="Grocery" list={grocery} />
          </div>
        </div>
        {data.no_cost_products > 0 && sum(data.orders, (o) => o.no_cost) > 0 && (
          <Link to="/admin/products" className="flex items-center justify-between gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-[14px] text-amber-900"><span><b>Some groceries have no buying price,</b> so nothing is counted as earned on them. Write the prices in Products.</span><ChevronRight size={18} className="shrink-0" /></Link>
        )}
      </section>

      {went.length > 0 && (
        <section className="space-y-2">
          <Title>What the money went on</Title>
          <ul className={`${box} divide-y divide-black/5`}>
            {went.map((w) => <li key={w.name} className="flex items-center justify-between gap-3 px-4 py-3"><span><b className="block text-[15px]">{w.name}</b><span className="text-[13px] text-neutral-700">{w.own === 0 ? 'Company' : w.own === w.all ? 'Own pocket' : `Company ${rupee(w.all - w.own)}, own pocket ${rupee(w.own)}`}</span></span><b className="text-[16px] tabular-nums">{rupee(w.all)}</b></li>)}
          </ul>
        </section>
      )}

      {data.days.length > 1 && (
        <section className="space-y-2">
          <Title>Day by day</Title>
          <ul className={`${box} divide-y divide-black/5`}>
            {data.days.map((d) => {
              const p = Number(d.food.profit) + Number(d.grocery.profit)
              return (
                <li key={d.day} className="flex items-center justify-between gap-3 px-4 py-3">
                  <span><b className="block text-[15px]">{dayShort(d.day)}</b><span className="text-[13px] text-neutral-700">Food {d.food.delivered} · Grocery {d.grocery.delivered}{Number(d.expenses) > 0 && ` · spent ${rupee(d.expenses)}`}</span></span>
                  <span className="text-right"><b className={`block text-[16px] tabular-nums ${Number(d.written) ? 'text-emerald-800' : 'text-neutral-600'}`}>{Number(d.written) ? `Wrote ${rupee(d.written)}` : 'Not written'}</b><span className="text-[13px] text-neutral-700">orders about {money(p)}</span></span>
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
  const plus = e.kind === 'in' || e.kind === 'profit'
  return (
    <li className="px-4 py-3">
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1"><b className="block text-[15px]">{e.title || KINDS[e.kind][3]}</b><span className="text-[13px] text-neutral-700">{KINDS[e.kind][3]}{e.kind === 'expense' && (e.own ? ' from own pocket' : ' from the company')} · {dayShort(e.day)}{e.note && ` · ${e.note}`}</span></span>
        <b className={`text-[16px] tabular-nums ${e.kind === 'balance' ? '' : plus ? 'text-emerald-800' : 'text-red-700'}`}>{e.kind === 'balance' ? rupee(e.amount) : `${plus ? '+' : '−'}${rupee(e.amount)}`}</b>
        {!e.pay_id && <button type="button" disabled={busy} aria-label={`Delete ${e.title || KINDS[e.kind][3]}`} onClick={() => window.confirm('Delete this line?') && run(async () => { await deleteManagerEntry(e.id); await done(); toast('Deleted') })} className="grid size-11 place-items-center text-neutral-500"><Trash2 size={17} /></button>}
      </div>
      <ErrorNote text={error} />
    </li>
  )
}

function Write({ kind, start, onClose, done }) {
  const [title, text, ask, label] = KINDS[kind]
  const [v, setV] = useState({ amount: '', title: '', day: dateStr(), own: false })
  const { busy, error, run } = useRun()
  // Profit: what the orders of the chosen day earned, and whether that day is already written.
  const { data: that } = useData(() => (kind === 'profit' && v.day ? managerHisaab(v.day, v.day).catch(() => null) : Promise.resolve(null)), [kind, v.day])
  const d = that?.days?.[0]
  const about = d ? Math.round(Number(d.food.profit) + Number(d.grocery.profit)) : 0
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
        {kind === 'expense' && (
          <fieldset>
            <legend className="text-[14px] font-semibold text-neutral-700">Paid from</legend>
            <div className="mt-1 grid grid-cols-2 gap-2">
              {[[false, 'Company', 'Comes off the balance'], [true, 'My own pocket', 'Balance stays the same']].map(([k, a, b]) => <button key={a} type="button" aria-pressed={v.own === k} onClick={() => setV({ ...v, own: k })} className={`min-h-16 rounded-2xl border-2 px-3 text-left ${v.own === k ? 'border-[#1f6b3a] bg-[#e9f5ed]' : 'border-black/10'}`}><b className="block text-[16px]">{a}</b><span className="text-[13px] text-neutral-700">{b}</span></button>)}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">{USUAL.map((u) => <button key={u} type="button" aria-pressed={v.title === u} onClick={() => setV({ ...v, title: u })} className={`min-h-11 rounded-full px-4 text-[14px] font-semibold ${v.title === u ? 'bg-[#14201a] text-[#fff]' : 'border border-black/15'}`}>{u}</button>)}</div>
          </fieldset>
        )}
        {ask && <label className="block"><span className="text-[14px] font-semibold text-neutral-700">{ask}</span><input maxLength={120} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} className={`${input} mt-1`} /></label>}
        {kind === 'profit' && d && (
          <div className="rounded-2xl bg-emerald-50 p-4 text-[14px]">
            {Number(d.written) > 0 && <p className="mb-2 font-semibold text-red-700">{rupee(d.written)} is already written for this day. This one adds to it.</p>}
            <p>The orders of this day earned about <b>{money(about)}</b>: food {money(d.food.profit)}, grocery {money(d.grocery.profit)}.</p>
            {about > 0 && <button type="button" onClick={() => setV({ ...v, amount: String(about) })} className={`${small} mt-2 px-4`}>Use {rupee(about)}</button>}
          </div>
        )}
        {kind !== 'balance' && <label className="block"><span className="text-[14px] font-semibold text-neutral-700">Day</span><input type="date" min={start} max={dateStr()} value={v.day} onChange={(e) => setV({ ...v, day: e.target.value })} className={`${input} mt-1`} /></label>}
        <ErrorNote text={error} />
        <button type="button" disabled={busy || v.amount === '' || (kind === 'expense' && !v.title.trim()) || (kind !== 'balance' && !Number(v.amount))} onClick={save} className={green}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </Sheet>
  )
}
