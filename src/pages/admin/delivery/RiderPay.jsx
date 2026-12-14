import { useState } from 'react'
import { HandCoins, Check, ChevronLeft, ChevronRight } from 'lucide-react'
import { lcard, lfield, lbtnDark, lbtnOutline } from '../../../components/ui.js'
import { useData } from '../../../lib/useData.js'
import { rupee as inr } from '../../../lib/format.js'
import { riderPayBoard, setRiderPay, markRiderPaid, PAY_TYPE } from '../../../lib/riderDesk.js'
import { NeedsUpdate } from '../food/FoodBits.jsx'

const firstOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`

// Admin → Delivery → Pay (update 124): set each rider's pay (salary, per order, or both), see today / this month /
// last month for each rider, and mark a month paid. The rider sees the same numbers in the Partner app's Money tab.
export default function RiderPay() {
  const [month, setMonth] = useState(() => firstOf(new Date()))
  const { data, refresh } = useData(() => riderPayBoard(month), [month])
  if (data === null) return <NeedsUpdate n="124" what="rider pay" />
  const riders = data?.riders ?? []
  const shift = (n) => { const d = new Date(`${month}T00:00:00`); d.setMonth(d.getMonth() + n); setMonth(firstOf(d)) }
  const isThisMonth = month === firstOf(new Date())
  const due = riders.reduce((a, r) => a + Math.max(0, (r.month?.total ?? 0) - (r.paid ?? 0)), 0)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black"><HandCoins /> Rider pay</h1>
          <p className="text-sm text-neutral-500">Set salary or per-order pay for each rider. Still to pay for {data?.label ?? ''}: <b>{inr(due)}</b></p>
        </div>
        <div className="flex items-center gap-2">
          <button className={lbtnOutline} onClick={() => shift(-1)} aria-label="Previous month"><ChevronLeft size={18} /></button>
          <span className="min-w-32 text-center font-bold">{data?.label ?? '…'}</span>
          <button className={lbtnOutline} onClick={() => shift(1)} disabled={isThisMonth} aria-label="Next month"><ChevronRight size={18} /></button>
        </div>
      </div>
      {data === undefined && <p className="text-sm text-neutral-500">Loading…</p>}
      {riders.length === 0 && data && <p className={`${lcard} p-4 text-sm text-neutral-500`}>No riders yet.</p>}
      <ul className="space-y-3">
        {riders.map((r) => <RiderRow key={r.id} r={r} month={month} isThisMonth={isThisMonth} done={refresh} />)}
      </ul>
    </div>
  )
}

function RiderRow({ r, month, isThisMonth, done }) {
  const [edit, setEdit] = useState(false)
  const [type, setType] = useState(r.pay_type)
  const [salary, setSalary] = useState(String(r.monthly_salary ?? 0))
  const [rate, setRate] = useState(String(r.per_order_rate ?? 15))
  const [payDay, setPayDay] = useState(String(r.pay_day ?? 1))
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const m = r.month ?? {}
  const left = Math.max(0, (m.total ?? 0) - (r.paid ?? 0))

  async function save() {
    setBusy(true); setMsg('')
    try { await setRiderPay(r.id, type, salary, rate, payDay); setEdit(false); done() } catch (e) { setMsg(e.message) }
    setBusy(false)
  }
  async function pay() {
    const amount = window.prompt(`Amount paid to ${r.name} for this month (₹)`, String(left || m.total || ''))
    if (!amount) return
    const note = window.prompt('Note (optional), e.g. "UPI 5 Jan"', '') ?? ''
    setBusy(true); setMsg('')
    try { await markRiderPaid(r.id, month, amount, note); done() } catch (e) { setMsg(e.message) }
    setBusy(false)
  }

  const payLine = r.pay_type === 'per_order' ? `${inr(r.per_order_rate)} per order`
    : r.pay_type === 'both' ? `${inr(r.monthly_salary)}/month + ${inr(r.per_order_rate)} per order` : `${inr(r.monthly_salary)}/month`

  return (
    <li className={`${lcard} p-4 ${r.active ? '' : 'opacity-60'}`}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-lg font-black">{r.name || 'Rider'} {!r.active && <span className="text-xs font-bold text-red-600">· blocked</span>}</p>
          <p className="text-sm text-neutral-500">{r.phone} · {PAY_TYPE[r.pay_type]} · {payLine} · paid on day {r.pay_day}</p>
        </div>
        <button className={lbtnOutline} onClick={() => setEdit(!edit)}>{edit ? 'Close' : 'Set pay'}</button>
      </div>

      {edit && (
        <div className="mt-3 grid gap-3 rounded-xl bg-neutral-50 p-3 sm:grid-cols-5">
          <label className="text-sm font-semibold sm:col-span-2">How is this rider paid?
            <select className={`${lfield} mt-1`} value={type} onChange={(e) => setType(e.target.value)}>
              {Object.entries(PAY_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className={`text-sm font-semibold ${type === 'per_order' ? 'opacity-40' : ''}`}>Salary / month (₹)
            <input className={`${lfield} mt-1`} inputMode="numeric" value={salary} disabled={type === 'per_order'} onChange={(e) => setSalary(e.target.value.replace(/[^0-9.]/g, ''))} />
          </label>
          <label className={`text-sm font-semibold ${type === 'salary' ? 'opacity-40' : ''}`}>Per order (₹)
            <input className={`${lfield} mt-1`} inputMode="numeric" value={rate} disabled={type === 'salary'} onChange={(e) => setRate(e.target.value.replace(/[^0-9.]/g, ''))} />
          </label>
          <label className="text-sm font-semibold">Pay day (1–28)
            <input className={`${lfield} mt-1`} inputMode="numeric" value={payDay} onChange={(e) => setPayDay(e.target.value.replace(/[^0-9]/g, ''))} />
          </label>
          <button className={`${lbtnDark} sm:col-span-5`} disabled={busy} onClick={save}>Save pay</button>
        </div>
      )}

      <div className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        {isThisMonth && <Box title="Today" big={`${r.today?.orders ?? 0} orders`} small={`${inr(r.today?.order_value ?? 0)} in orders${r.today?.per_order_money ? ` · earned ${inr(r.today.per_order_money)}` : ''}`} />}
        <Box title="This month" big={`${m.orders ?? 0} orders`} small={`${m.food ?? 0} food · ${m.grocery ?? 0} grocery · ${inr(m.order_value ?? 0)}`} />
        <Box title="Last month" big={`${r.last_month?.orders ?? 0} orders`} small={`Pay ${inr(r.last_month?.total ?? 0)}`} />
        <Box title="Pay for this month" big={inr(m.total ?? 0)} small={[m.salary ? `salary ${inr(m.salary)}` : '', m.per_order_money ? `per order ${inr(m.per_order_money)}` : ''].filter(Boolean).join(' + ') || '—'} strong />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        {r.paid > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 font-bold text-emerald-800"><Check size={14} /> Paid {inr(r.paid)}</span>}
        {left > 0 ? <span className="font-semibold text-amber-700">Still to pay {inr(left)}</span> : (m.total > 0 && <span className="font-semibold text-emerald-700">Fully paid</span>)}
        {(r.payouts ?? []).map((p, i) => <span key={i} className="text-xs text-neutral-500">{inr(p.amount)} on {new Date(p.paid_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}{p.note ? ` · ${p.note}` : ''}</span>)}
        <button className={`${lbtnOutline} ml-auto`} disabled={busy} onClick={pay}>Mark paid</button>
      </div>
      {msg && <p className="mt-2 text-sm font-semibold text-red-600">{msg}</p>}
    </li>
  )
}

function Box({ title, big, small, strong }) {
  return (
    <div className={`rounded-xl p-3 ${strong ? 'bg-emerald-50' : 'bg-neutral-50'}`}>
      <p className="text-xs font-bold uppercase text-neutral-500">{title}</p>
      <p className="text-lg font-black">{big}</p>
      <p className="text-xs text-neutral-500">{small}</p>
    </div>
  )
}
