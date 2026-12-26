import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarClock } from 'lucide-react'
import { saveStorePart } from '../../lib/store.js'
import { smsLeft } from '../../lib/manager.js'
import { billPaid, bookBills, dayText, daysLeft } from '../../lib/books.js'
import { useData } from '../../lib/useData.js'
import { rupee } from '../../lib/format.js'
import { ErrorNote, Sheet, box, green, input, plain, small, toast, useRun } from './bits.jsx'

const price = (b) => (b.amount == null ? '' : b.currency === 'USD' ? `$${Number(b.amount)}` : rupee(b.amount))
const isSms = (b) => /msg91|otp|sms/i.test(b.name)
const SOON = 5          // days before a bill's date
const SMS_DAYS = 14     // days of login SMS left

/** The bills to show today, the most urgent first: { b, when, hot, sms }. */
function dueNow(bills, sms) {
  const out = []
  for (const b of bills ?? []) {
    if (b.active === false || b.cycle === 'one_time') continue
    if (b.cycle === 'top_up') {
      // No date of its own: once a month. Login SMS also by how fast they go.
      const last = b.last_paid ? -daysLeft(b.last_paid) : null
      const monthly = last === null || last >= 30
      if (isSms(b) && sms?.left != null) {
        const days = sms.per_day > 0 ? Math.floor(sms.left / sms.per_day) : null
        if (days !== null && days <= SMS_DAYS) out.push({ b, sms, rank: days, hot: days <= 5, when: `${sms.left} left, about ${days} day${days === 1 ? '' : 's'}` })
        else if (monthly) out.push({ b, sms, rank: 50, when: `${sms.left} left. Check it this month` })
      } else if (monthly) out.push({ b, rank: 50, when: 'Check the balance this month' })
      continue
    }
    const d = daysLeft(b.next_due)
    if (d === null || d > SOON) continue
    out.push({ b, rank: d, hot: d <= 1, when: d < 0 ? `${-d} day${d === -1 ? '' : 's'} late` : d === 0 ? 'Pay today' : d === 1 ? 'Pay tomorrow' : `Pay in ${d} days (${dayText(b.next_due)})` })
  }
  return out.sort((x, y) => x.rank - y.rank)
}

// Home: every service Jholzo runs on, on the day it must be paid. The list itself is Hisaab → Bills (update 109).
export default function Bills() {
  const { data: bills, reload } = useData(() => bookBills().catch(() => null))
  const { data: sms, reload: reloadSms } = useData(smsLeft)
  const [open, setOpen] = useState(null)
  const due = dueNow(bills, sms)
  if (!due.length) return null
  const hot = due.some((x) => x.hot)
  return (
    <section className={`${box} overflow-hidden ${hot ? 'ring-2 ring-[#d0211c]' : ''}`} aria-label="Payments to make">
      <div className={`flex items-center gap-3 px-4 py-3 ${hot ? 'bg-[#d0211c] text-white' : 'bg-[#ffe9a8]'}`}>
        <CalendarClock size={22} className="shrink-0" />
        <div><p className="text-[17px] font-bold leading-tight">Payments to make</p><p className="text-[14px]">Talk to the owner once before you pay.</p></div>
      </div>
      <ul className="divide-y divide-black/5">
        {due.map((x) => (
          <li key={x.b.id} className="flex items-center gap-3 px-4 py-3">
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-bold leading-tight">{x.b.name}{price(x.b) && ` · ${price(x.b)}`}</span>
              <span className={`block text-[14px] font-semibold ${x.hot ? 'text-red-700' : 'text-amber-800'}`}>{x.when}</span>
            </span>
            <button type="button" onClick={() => setOpen(x)} className={small}>Open</button>
          </li>
        ))}
      </ul>
      {open && <BillSheet {...open} onClose={() => setOpen(null)} done={async () => { await Promise.all([reload(), reloadSms()]); setOpen(null) }} />}
    </section>
  )
}

function BillSheet({ b, when, sms, onClose, done }) {
  const topUp = b.cycle === 'top_up'
  const [amount, setAmount] = useState(b.amount == null ? '' : String(Number(b.amount)))
  const [count, setCount] = useState('')
  const { busy, error, run } = useRun()
  const save = async () => {
    // Never sent twice: each one moves the next date on.
    const ok = await run(async () => {
      await billPaid(b, amount)
      if (sms && count !== '') await saveStorePart({ otp_credits_left: Number(count) })
    }, { once: true })
    if (ok) { toast(`${b.name}: saved`); done() }
  }
  return (
    <Sheet title={b.name} text={b.what} onClose={onClose}>
      <div className="space-y-3 text-[15px]">
        <p className="rounded-2xl bg-amber-50 p-3 font-semibold text-amber-900">{price(b) && `${price(b)} · `}{when}. Talk to the owner once before you pay.</p>
        {b.how_to_pay && b.how_to_pay !== '—' && <p><b>Where:</b> {b.how_to_pay}</p>}
        {b.account && <p><b>Whose login:</b> {b.account}</p>}
        {b.note && <p className="text-neutral-700">{b.note}</p>}
        <label className="block"><span className="text-[14px] font-semibold text-neutral-700">Amount paid ({b.currency === 'USD' ? '$' : '₹'}){topUp ? ', empty if you only checked' : ''}</span>
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} className={`${input} mt-1`} /></label>
        {sms && (
          <label className="block"><span className="text-[14px] font-semibold text-neutral-700">SMS balance now (MSG91 shows it)</span>
            <input inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, ''))} placeholder={String(sms.left)} className={`${input} mt-1`} /></label>
        )}
        <ErrorNote text={error} />
        <button type="button" disabled={busy || (!topUp && amount === '')} onClick={save} className={green}>{busy ? 'Saving…' : topUp ? 'Done for this month' : 'It is paid'}</button>
        <Link to="/admin/books/bills" className={plain}>All bills and their dates</Link>
      </div>
    </Sheet>
  )
}
