import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, ChevronRight, MonitorSmartphone, Phone, UserCog } from 'lucide-react'
import { WhatsAppIcon } from '../../components/icons.jsx'
import { useData } from '../../lib/useData.js'
import { useAutoRefresh } from '../../lib/useAutoRefresh.js'
import { describeActivity, groupActivity } from '../../lib/activity.js'
import { managerActivity, managerHisaab, managerReport } from '../../lib/managerBook.js'
import { balanceBook, bookEntries, dayShort, dayText } from '../../lib/books.js'
import { addDays, dateStr, fmtClock, rupee, timeAgo } from '../../lib/format.js'
import { toWa, waLink } from '../../lib/whatsapp.js'
import BooksHome from '../admin/books/BooksHome.jsx'
import BooksDay from '../admin/books/BooksDay.jsx'
import BooksExpenses from '../admin/books/BooksExpenses.jsx'
import BooksBalance from '../admin/books/BooksBalance.jsx'
import BooksPeople from '../admin/books/BooksPeople.jsx'
import BooksNotes from '../admin/books/BooksNotes.jsx'
import BookTabs from './BookTabs.jsx'
import History from './History.jsx'
import Numbers from './Numbers.jsx'
import { ErrorNote, box, green, input, plain, small } from './bits.jsx'

const money = (n) => (Number(n) < 0 ? `−${rupee(-n)}` : rupee(n))
const sum = (list, f) => list.reduce((n, x) => n + Number(f(x) || 0), 0)
const hours = (m) => (m < 1 ? '' : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`)
const TABS = [['all', 'Overview'], ['did', 'What they did'], ['orders', 'Orders'], ['hisaab', 'Hisaab']]
// Their Hisaab: the owner's pages, with the manager's book (lib/manager.js).
const BOOK = { home: BooksHome, day: BooksDay, expenses: BooksExpenses, balance: BooksBalance, people: BooksPeople, notes: BooksNotes }
/** Food: what the customers paid, less what the restaurants get. */
const foodLeft = (d) => Number(d.food.sales) - Number(d.food.cost)
const RANGES = [[0, 'Today'], [6, '7 days'], [29, '30 days']]

// The orders of each day, with what the manager wrote in their Hisaab.
async function withBook(from, to) {
  const [h, entries] = await Promise.all([managerHisaab(from, to), bookEntries()])
  const of = (day, kind) => sum((entries ?? []).filter((e) => e.entry_date === day && e.kind === kind), (e) => e.amount)
  return { started: h.started, balance: balanceBook(entries ?? []).now ?? 0, days: h.days.map((d) => ({ ...d, written: of(d.day, 'profit'), expenses: of(d.day, 'expense') })) }
}

// The owner's Admin → Manager (updates 149, 150): how the manager is running Jholzo, everything they changed and when,
// what is left undone, and their Hisaab. The button on top opens the manager's own panel, to look or to run it.
export default function OwnerView() {
  const [params, setParams] = useSearchParams()
  const page = params.get('hisaab')
  const [other, setOther] = useState('all')
  const tab = page ? 'hisaab' : other
  const setTab = (k) => { setOther(k); setParams(k === 'hisaab' ? { hisaab: 'home' } : {}, { replace: true }) }
  const Book = BOOK[page] ?? BooksHome
  const [back, setBack] = useState(6)
  const [day, setDay] = useState('')
  const today = dateStr()
  const from = addDays(today, -back)
  const { data: rep, error, refresh } = useData(() => managerReport(from, today), [from, today])
  const { data: book, refresh: refreshBook } = useData(() => withBook(from, today).catch(() => null), [from, today])
  useAutoRefresh(() => { refresh(); refreshBook() }, 30_000)

  if (error) return <ErrorNote text={error.message} />
  if (!rep) return <div className={`${box} h-64 animate-pulse`} />
  return (
    <div className="space-y-5">
      <Who list={rep.managers} />
      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-black/[0.06] p-1 sm:grid-cols-4" role="tablist">
        {TABS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setDay('') }} className={`min-h-11 rounded-xl text-[14px] font-bold ${tab === k ? 'bg-[#fff] shadow' : 'text-neutral-600'}`}>{label}</button>)}
      </div>
      {tab === 'all' && (
        <>
          <Undone u={rep.undone} />
          <div className="flex gap-2" role="tablist" aria-label="Which days">
            {RANGES.map(([n, label]) => <button key={n} type="button" role="tab" aria-selected={back === n} onClick={() => setBack(n)} className={`min-h-11 rounded-full px-5 text-[14px] font-semibold ${back === n ? 'bg-[#14201a] text-[#fff]' : 'border border-black/10 bg-[#fff] text-neutral-700'}`}>{label}</button>)}
          </div>
          <Totals rep={rep} book={book} />
          <Days rep={rep} book={book} open={(d) => { setDay(d); setTab('did') }} />
        </>
      )}
      {tab === 'did' && <Did day={day} setDay={setDay} />}
      {tab === 'orders' && <><Numbers /><History /></>}
      {tab === 'hisaab' && <div><BookTabs at={!BOOK[page] || page === 'home' ? '' : page} hide={['deliveries', 'bills']} /><Book key={page} /></div>}
    </div>
  )
}

function Who({ list }) {
  const navigate = useNavigate()
  const open = <button type="button" onClick={() => navigate('/manage')} className={green}><MonitorSmartphone size={19} /> Open the manager's panel</button>
  if (!list.length) {
    return (
      <section className={`${box} space-y-3 p-5`}>
        <h2 className="flex items-center gap-2 text-[19px] font-bold"><UserCog size={21} /> No manager yet</h2>
        <p className="text-[15px] text-neutral-700">Add their name and number in Settings. Then everything they do shows here.</p>
        <Link to="/admintc/settings" className={plain}>Add a manager in Settings <ChevronRight size={18} /></Link>
        {open}
      </section>
    )
  }
  return (
    <section className={`${box} space-y-3 p-5`}>
      {list.map((m) => {
        const now = m.last_seen && Date.now() - new Date(m.last_seen).getTime() < 3 * 60_000
        return (
          <div key={m.id} className="flex flex-wrap items-center gap-3">
            <span className="grid size-12 shrink-0 place-items-center rounded-full bg-[#14492a] text-[20px] font-bold text-white">{m.name.slice(0, 1).toUpperCase()}</span>
            <span className="min-w-0 flex-1"><b className="block text-[19px] leading-tight">{m.name}</b>
              <span className={`text-[14px] font-semibold ${!m.active ? 'text-red-700' : now ? 'text-emerald-800' : 'text-neutral-700'}`}>{!m.active ? 'Stopped' : now ? 'In the panel now' : m.last_seen ? `Last in the panel ${timeAgo(m.last_seen)}` : m.logged_in ? 'Logged in' : 'Has not logged in yet'}</span></span>
            <a href={`tel:+91${m.phone}`} className={small}><Phone size={16} /> Call</a>
            <a href={waLink(toWa(m.phone))} target="_blank" rel="noreferrer" className={small} aria-label={`WhatsApp ${m.name}`}><WhatsAppIcon size={16} /></a>
          </div>
        )
      })}
      {open}
      <p className="text-[13px] text-neutral-700">The same panel they see. What you change there counts as you, not them.</p>
    </section>
  )
}

function Undone({ u }) {
  const n = (k, one, many) => (u[k] > 0 ? `${u[k]} ${u[k] === 1 ? one : many}` : '')
  const list = [
    [n('no_rider', 'order is waiting over 10 minutes with no rider', 'orders are waiting over 10 minutes with no rider'), '/admin/food/orders'],
    [n('late_open', 'food order is not delivered after 90 minutes', 'food orders are not delivered after 90 minutes'), '/admin/food/orders'],
    [n('help', 'help request is not answered for 3 hours', 'help requests are not answered for 3 hours'), '/admin/support'],
    [n('complaints', 'complaint is open for over a day', 'complaints are open for over a day'), '/admin/complaints'],
    [u.bills.length ? `Not paid on time: ${u.bills.join(', ')}` : '', '/admin/books/bills'],
    [u.food_closed && u.grocery_closed ? 'Jholzo is closed: food and grocery are both off' : u.food_closed ? 'Food is turned off' : u.grocery_closed ? 'Grocery is turned off' : '', '/admin'],
  ].filter(([t]) => t)
  return (
    <section className="space-y-2">
      <h2 className="px-1 text-[17px] font-bold">Not done right now</h2>
      {list.length ? (
        <ul className={`${box} divide-y divide-black/5`}>
          {list.map(([t, to]) => <li key={t}><Link to={to} className="flex min-h-14 items-center gap-3 px-4 py-2"><AlertTriangle size={19} className="shrink-0 text-[#d0211c]" /><span className="flex-1 text-[15px] font-semibold">{t}</span><ChevronRight size={18} className="shrink-0 text-neutral-400" /></Link></li>)}
        </ul>
      ) : <p className={`${box} flex items-center gap-3 p-4 text-[15px] font-semibold text-emerald-800`}><CheckCircle2 size={20} /> Nothing is waiting.</p>}
    </section>
  )
}

function Totals({ rep, book }) {
  const days = book?.days ?? []
  const both = (k) => sum(days, (d) => Number(d.food[k]) + Number(d.grocery[k]))
  const cells = [
    ['Orders came', sum(rep.days, (d) => d.came)], ['Cancelled', sum(rep.days, (d) => d.cancelled)],
    ...(book?.started ? [['Delivered', both('delivered')], ['Sales', rupee(both('sales'))], ['Left from food', money(sum(days, foodLeft))], ['Profit they wrote', rupee(sum(days, (d) => d.written))], ['Expenses', rupee(sum(days, (d) => d.expenses))], ['Balance now', money(book.balance)]] : []),
  ]
  return (
    <dl className={`${box} grid grid-cols-2 gap-px overflow-hidden bg-black/5 sm:grid-cols-4`}>
      {cells.map(([k, v]) => <div key={k} className="bg-[#fff] p-4"><dt className="text-[13px] text-neutral-700">{k}</dt><dd className="text-[22px] font-bold leading-tight tabular-nums">{v}</dd></div>)}
    </dl>
  )
}

function Days({ rep, book, open }) {
  const profit = Object.fromEntries((book?.days ?? []).map((d) => [d.day, foodLeft(d)]))
  const wrote = Object.fromEntries((book?.days ?? []).map((d) => [d.day, Number(d.written)]))
  return (
    <section className="space-y-2">
      <h2 className="px-1 text-[17px] font-bold">Day by day</h2>
      <ul className={`${box} divide-y divide-black/5`}>
        {rep.days.map((d) => {
          const bad = [d.waited > 0 && `${d.waited} waited over 10 min for a rider`, d.food_late > 0 && `${d.food_late} took over 90 min`, d.cancelled > 0 && `${d.cancelled} cancelled`].filter(Boolean)
          return (
            <li key={d.day}>
              <button type="button" onClick={() => open(d.day)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
                <span className="min-w-0 flex-1 text-[14px] text-neutral-700">
                  <b className="block text-[16px] text-[#14201a]">{dayShort(d.day)}</b>
                  <span className="block">{d.came} order{d.came === 1 ? '' : 's'} · {d.actions ? `${d.actions} thing${d.actions === 1 ? '' : 's'} done` : 'nothing done'}</span>
                  <span className={`block ${d.first_seen ? '' : 'font-semibold text-red-700'}`}>{d.first_seen ? `In the panel ${fmtClock(d.first_seen)} to ${fmtClock(d.last_seen)}${hours(Number(d.minutes)) && `, ${hours(Number(d.minutes))}`}` : 'Did not open the panel'}</span>
                  {bad.length > 0 && <span className="block font-semibold text-red-700">{bad.join(' · ')}</span>}
                </span>
                {profit[d.day] !== undefined && <span className="shrink-0 text-right text-[13px] text-neutral-700"><b className={`block text-[17px] tabular-nums ${profit[d.day] < 0 ? 'text-red-700' : 'text-emerald-800'}`}>{money(profit[d.day])}</b>left from food<br />{wrote[d.day] ? `wrote ${rupee(wrote[d.day])}` : 'profit not written'}</span>}
                <ChevronRight size={18} className="shrink-0 text-neutral-400" />
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// Everything the manager changed, with its time. One day, or all, newest first.
function Did({ day, setDay }) {
  const [state, setState] = useState({ rows: [], names: {}, more: false, loading: true, error: '' })
  const load = async (before) => {
    setState((s) => ({ ...s, loading: true, error: '' }))
    try {
      const r = await managerActivity({ day: day || null, before, limit: 60 })
      setState((s) => ({ rows: before ? [...s.rows, ...r.rows] : r.rows, names: r.names ?? {}, more: r.rows.length === 60, loading: false, error: '' }))
    } catch (e) { setState((s) => ({ ...s, loading: false, error: e.message })) }
  }
  useEffect(() => { load() }, [day])   // eslint-disable-line react-hooks/exhaustive-deps
  const items = groupActivity(state.rows, state.names)
  let last = ''
  return (
    <section className="space-y-3">
      <label className="block"><span className="text-[14px] font-semibold text-neutral-700">Day</span>
        <span className="mt-1 flex gap-2"><input type="date" max={dateStr()} value={day} onChange={(e) => setDay(e.target.value)} className={input} />{day && <button type="button" onClick={() => setDay('')} className={`${small} shrink-0 px-4`}>Every day</button>}</span></label>
      <ErrorNote text={state.error} />
      <ol className="space-y-2">
        {items.map((it) => {
          const row = it.group ? it.group[0] : it.row
          const { text, details, link } = it.group ? { text: it.text, details: [], link: it.link } : describeActivity(row, state.names)
          const d = dateStr(new Date(row.at)), head = d !== last
          last = d
          const inside = <><time className="w-[68px] shrink-0 text-[13px] text-neutral-700 tabular-nums">{fmtClock(row.at)}</time><span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold">{text}</span>{details.map((x) => <span key={x} className="block text-[13px] text-neutral-700">{x}</span>)}</span></>
          return (
            <li key={row.id}>
              {head && <h2 className="px-1 pb-1 pt-3 text-[16px] font-bold">{dayShort(d)}</h2>}
              {link ? <Link to={link} className={`${box} flex gap-3 px-4 py-3`}>{inside}</Link> : <div className={`${box} flex gap-3 px-4 py-3`}>{inside}</div>}
            </li>
          )
        })}
      </ol>
      {!state.loading && !items.length && !state.error && <p className={`${box} p-6 text-center text-[15px] text-neutral-700`}>{day ? `Nothing was done on ${dayText(day)}.` : 'Nothing yet. Everything the manager changes shows here.'}</p>}
      {state.loading && <p className="px-1 text-neutral-700">Loading…</p>}
      {state.more && !state.loading && <button type="button" onClick={() => load(state.rows.at(-1).id)} className={plain}>Show older</button>}
    </section>
  )
}
