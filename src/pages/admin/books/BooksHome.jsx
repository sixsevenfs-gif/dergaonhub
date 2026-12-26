import { Link } from 'react-router-dom'
import { Bike, CalendarDays, Download, Landmark, Receipt, Users } from 'lucide-react'
import { lbtnOutline, lcard } from '../../../components/ui.js'
import { useData } from '../../../lib/useData.js'
import { dateStr, rupee } from '../../../lib/format.js'
import { downloadCSV } from '../../../lib/report.js'
import { balanceBook, bookDeliveries, bookEntries, bookPeople, dayText, entriesCSV, inRange, roleLabel, summary } from '../../../lib/books.js'
import { bookPath, managerBook } from '../../../lib/manager.js'
import { NeedsUpdate } from '../food/FoodBits.jsx'
import { Empty, Stat } from './BooksBits.jsx'
import { usePeriod } from './usePeriod.jsx'

async function load() {
  const [people, entries, deliveries] = await Promise.all([bookPeople(), bookEntries(), bookDeliveries('2000-01-01', '2999-12-31')])
  if (people === null || entries === null || deliveries === null) return null
  return { people, entries, deliveries }
}

// Admin → Hisaab: for any period, the profit written, the expenses, the company balance now, who paid how much,
// what the money went on, and the delivery boys' days and orders.
export default function BooksHome() {
  const { data, error } = useData(load)
  const [range, picker] = usePeriod('month')
  if (data === null) return <NeedsUpdate n="090" what="Hisaab (profit, expenses, balance, delivery boys)" />
  if (error) return <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>
  if (!data) return <p className="text-sm text-neutral-500">Loading…</p>

  const s = summary(data.entries, data.deliveries, data.people, range)
  const bal = balanceBook(data.entries)
  const lastSet = [...data.entries].reverse().find((e) => e.kind === 'balance_set')
  const givers = s.byPerson.filter((r) => r.paid > 0 || r.putIn > 0).sort((a, b) => b.paid + b.putIn - (a.paid + a.putIn))
  const riders = s.byPerson.filter((r) => r.orders > 0 || (r.person.role === 'delivery' && r.person.active))
  const csvRows = data.entries.filter((e) => inRange(e.entry_date, range))

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Hisaab</h1>
          <p className="text-sm text-neutral-500">Profit, expenses, who paid, the company balance and the delivery boys. {managerBook() ? 'You and the owner see this.' : 'Only you see this.'}</p>
        </div>
        <button type="button" disabled={!csvRows.length} onClick={() => downloadCSV(`jholzo-hisaab-${dateStr()}.csv`, entriesCSV(csvRows, data.people))}
          className={`${lbtnOutline} min-h-10 shrink-0 text-sm`} title="Download (Excel / Google Sheets)">
          <Download size={15} /> CSV
        </button>
      </div>
      {picker}
      <p className="text-xs text-neutral-500">{range.from === '2000-01-01' ? 'Everything written so far' : range.from === range.to ? dayText(range.from) : `${dayText(range.from)} – ${dayText(range.to)}`}</p>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Stat label="Profit written" value={rupee(s.profit)} sub={`${s.profitLines} line${s.profitLines === 1 ? '' : 's'} · ${s.profitOrders} order${s.profitOrders === 1 ? '' : 's'}`} tone="border-emerald-200" />
        <Stat label="Expenses" value={rupee(s.expenses)} sub={`${s.expenseLines} line${s.expenseLines === 1 ? '' : 's'}${s.fromCompany ? ` · ${rupee(s.fromCompany)} from company` : ''}`} tone="border-red-200" />
        <div className="col-span-2 sm:col-span-1">
          <Stat label="Company balance now" value={bal.now == null ? '—' : rupee(bal.now)} sub={lastSet ? `Counted from ${dayText(lastSet.entry_date)}` : 'Write the balance once in Company balance'} tone="border-sky-200" />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <QuickLink to={bookPath('day')} icon={CalendarDays} label="Day book" sub="Profit · who delivered" />
        <QuickLink to={bookPath('expenses')} icon={Receipt} label="Add expense" sub="What, why, who paid" />
        <QuickLink to={bookPath('balance')} icon={Landmark} label="Company balance" sub="Money in / out" />
        <QuickLink to={bookPath('people')} icon={Users} label="People" sub="Partners, delivery boys" />
      </div>

      <section className={`${lcard} p-4`}>
        <h2 className="font-bold">Who paid how much</h2>
        <p className="text-xs text-neutral-500">Expenses each person paid, and money they put into the company, in this period.</p>
        {givers.length ? (
          <ul className="mt-3 divide-y divide-neutral-100">
            {givers.map((r) => (
              <li key={r.person.id} className="flex items-center gap-3 py-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-sm font-bold text-white">{r.person.name.slice(0, 1).toUpperCase()}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{r.person.name} <span className="text-xs font-normal text-neutral-500">· {roleLabel(r.person.role)}</span></p>
                  <p className="text-xs text-neutral-500">
                    {r.paid > 0 && `Paid ${rupee(r.paid)} for ${r.paidCount} expense${r.paidCount === 1 ? '' : 's'}`}
                    {r.paid > 0 && r.putIn > 0 && ' · '}
                    {r.putIn > 0 && `Put in ${rupee(r.putIn)}`}
                  </p>
                </div>
                <p className="font-bold tabular-nums">{rupee(r.paid + r.putIn)}</p>
              </li>
            ))}
          </ul>
        ) : <p className="mt-3 text-sm text-neutral-500">Nobody paid anything in this period.</p>}
      </section>

      <section className={`${lcard} p-4`}>
        <h2 className="font-bold">What the money went on</h2>
        {s.byCategory.length ? (
          <ul className="mt-3 space-y-2">
            {s.byCategory.map(([cat, amt]) => (
              <li key={cat}>
                <div className="flex justify-between text-sm"><span>{cat}</span><span className="font-semibold tabular-nums">{rupee(amt)}</span></div>
                <div className="mt-1 h-2 rounded-full bg-neutral-100"><div className="h-2 rounded-full bg-red-400" style={{ width: `${Math.max(3, (amt / s.expenses) * 100)}%` }} /></div>
              </li>
            ))}
          </ul>
        ) : <p className="mt-3 text-sm text-neutral-500">No expenses in this period.</p>}
      </section>

      <section className={`${lcard} p-4`}>
        <h2 className="flex items-center gap-2 font-bold"><Bike size={18} /> Delivery boys</h2>
        <p className="text-xs text-neutral-500">Days worked and orders delivered in this period, filled in when a rider taps Delivered.</p>
        {riders.length ? (
          <div className="mt-3 overflow-hidden rounded-xl border border-neutral-200">
            <table className="w-full text-sm">
              <thead className="bg-neutral-50 text-left text-xs text-neutral-500">
                <tr><th className="px-3 py-2">Name</th><th className="px-3 py-2 text-right">Days</th><th className="px-3 py-2 text-right">Orders</th><th className="hidden px-3 py-2 text-right sm:table-cell">Last day</th><th className="px-3 py-2"><span className="sr-only">Details</span></th></tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {riders.map((r) => (
                  <tr key={r.person.id}>
                    <td className="px-3 py-2 font-semibold">{r.person.name}{!r.person.active && <span className="ml-1 text-xs font-normal text-neutral-400">(off)</span>}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.days}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.orders}</td>
                    <td className="hidden px-3 py-2 text-right text-xs text-neutral-500 sm:table-cell">{r.lastDay ? dayText(r.lastDay) : '—'}</td>
                    <td className="px-2 py-1 text-right"><Link to={`/admin/books/deliveries?${new URLSearchParams({ person: r.person.name, from: range.from, to: range.to })}`} className="inline-flex min-h-10 items-center rounded-full px-3 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-700/30">Details</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="mt-3"><Empty>Nobody has delivered in this period.</Empty></div>}
      </section>
    </div>
  )
}

function QuickLink({ to, icon: Icon, label, sub }) {
  return (
    <Link to={to} className={`${lcard} flex flex-col gap-1 p-3 active:bg-neutral-50`}>
      <Icon size={20} className="text-neutral-700" />
      <span className="text-sm font-bold">{label}</span>
      <span className="text-xs text-neutral-500">{sub}</span>
    </Link>
  )
}
