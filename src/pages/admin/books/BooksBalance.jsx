import { useState } from 'react'
import { lbtnDark, lcard, lfield } from '../../../components/ui.js'
import { useData } from '../../../lib/useData.js'
import { dateStr, rupee } from '../../../lib/format.js'
import { TO_BALANCE, balanceBook, bookEntries, bookPeople, dayText, deleteEntry, saveEntry } from '../../../lib/books.js'
import { NeedsUpdate } from '../food/FoodBits.jsx'
import { DeleteButton, Empty, Field, Money, Msg, PersonSelect } from './BooksBits.jsx'

async function load() {
  const [people, entries] = await Promise.all([bookPeople(), bookEntries()])
  if (people === null || entries === null) return null
  return { people, entries }
}

const TABS = [
  ['balance_set', 'Set balance', 'How much the company has on a day (cash + bank). Counting starts again from here.'],
  ['money_in', 'Money in', 'Someone put money into the company.'],
  ['profit', 'Profit', 'Profit that came into the company. It adds to the balance and to the profit on Hisaab Home. A profit already written in the Day book: don\'t write it again here.'],
  ['balance_out', 'Take out', 'Money taken out of the company (not an expense).'],
]

// Admin → Hisaab → Company balance: write the balance once, then money put in adds to it and money taken out
// and expenses "paid from the company balance" come off it. Profit written here adds to it (Day book profit
// doesn't, so nothing is counted twice).
export default function BooksBalance() {
  const { data, error, reload } = useData(load)
  const [tab, setTab] = useState('balance_set')
  const [form, setForm] = useState({ entry_date: dateStr(), amount: '', note: '', person_id: '' })
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  if (data === null) return <NeedsUpdate n="090" what="the company balance" />

  const people = data?.people ?? []
  const nameOf = (id) => people.find((p) => p.id === id)?.name ?? ''
  const bal = balanceBook(data?.entries ?? [])
  const set = (patch) => {
    setForm({ ...form, ...patch })
    setMsg(null)
  }

  async function save() {
    setBusy(true)
    setMsg(null)
    try {
      await saveEntry({ kind: tab, entry_date: form.entry_date, amount: form.amount, note: form.note, person_id: form.person_id || null,
        category: tab === 'profit' ? TO_BALANCE : '',
        title: { balance_set: 'Balance written', money_in: 'Money put in', profit: 'Profit', balance_out: 'Taken out' }[tab] })
      setMsg({ ok: 'Saved.' })
      setForm({ entry_date: form.entry_date, amount: '', note: '', person_id: '' })
      reload()
    } catch (err) {
      setMsg({ error: err.message })
    } finally {
      setBusy(false)
    }
  }

  const lineText = ({ entry: e }) => {
    if (e.kind === 'balance_set') return 'Balance written'
    if (e.kind === 'money_in') return `Money put in by ${nameOf(e.person_id) || '—'}`
    if (e.kind === 'profit') return 'Profit'
    if (e.kind === 'balance_out') return `Taken out${e.person_id ? ` by ${nameOf(e.person_id)}` : ''}`
    return `Expense: ${e.title}`
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Company balance</h1>
        <p className="text-sm text-neutral-500">Write what the company has, then add or take off. Expenses paid from the company balance come off by themselves.</p>
      </div>

      <div className={`${lcard} border-sky-200 p-4`}>
        <p className="text-xs font-semibold text-neutral-500">Company balance now</p>
        <p className="mt-1 text-3xl font-bold tabular-nums">{bal.now == null ? '—' : rupee(bal.now)}</p>
        {bal.now == null && <p className="mt-1 text-xs text-neutral-500">Write the balance once below to start.</p>}
      </div>

      <section className={`${lcard} space-y-3 p-4`}>
        <div className="grid grid-cols-4 gap-1 rounded-xl bg-neutral-100 p-1" role="tablist">
          {TABS.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setMsg(null) }}
              className={`h-10 rounded-lg px-1 text-xs font-semibold sm:text-sm ${tab === k ? 'bg-white shadow' : 'text-neutral-600'}`}>{label}</button>
          ))}
        </div>
        <p className="text-xs text-neutral-500">{TABS.find(([k]) => k === tab)[2]}</p>
        <div className="grid grid-cols-2 gap-2">
          <Field label={tab === 'balance_set' ? 'Balance ₹' : 'Amount ₹'}><input inputMode="decimal" className={lfield} value={form.amount} onChange={(e) => set({ amount: e.target.value.replace(/[^\d.]/g, '') })} placeholder="0" /></Field>
          <Field label="Date"><input type="date" className={lfield} value={form.entry_date} max={dateStr()} onChange={(e) => set({ entry_date: e.target.value })} /></Field>
        </div>
        {(tab === 'money_in' || tab === 'balance_out') && (
          <Field label={tab === 'money_in' ? 'Who put it in?' : 'Who took it (optional)'}>
            <PersonSelect people={people} value={form.person_id} onChange={(id) => set({ person_id: id })} placeholder={tab === 'money_in' ? 'Pick a person' : 'Nobody in particular'} />
          </Field>
        )}
        <Field label="Note (optional)"><input className={lfield} maxLength={500} value={form.note} onChange={(e) => set({ note: e.target.value })} placeholder={tab === 'balance_set' ? 'e.g. cash 4,000 + bank 11,000' : tab === 'profit' ? 'e.g. this week\'s orders' : 'why'} /></Field>
        <Msg msg={msg} />
        <button type="button" disabled={busy || !form.amount} onClick={save} className={`${lbtnDark} w-full`}>{busy ? 'Saving…' : 'Save'}</button>
      </section>

      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
      {data && (bal.lines.length ? (
        <section className={`${lcard} overflow-hidden`}>
          <h2 className="border-b border-neutral-100 px-4 py-3 font-bold">History</h2>
          <ul className="divide-y divide-neutral-100">
            {[...bal.lines].reverse().map((l) => (
              <li key={l.entry.id} className="flex items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{lineText(l)}</p>
                  <p className="text-xs text-neutral-500">{dayText(l.entry.entry_date)}{l.entry.note && ` · ${l.entry.note}`}</p>
                  {l.entry.kind !== 'expense' && <div className="mt-1"><DeleteButton onDelete={async () => { await deleteEntry(l.entry.id); reload() }} /></div>}
                </div>
                <div className="shrink-0 text-right">
                  <p className={`font-bold ${l.entry.kind === 'balance_set' ? 'text-sky-700' : l.change < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                    {l.entry.kind === 'balance_set' ? rupee(l.entry.amount) : <Money n={l.change} sign />}
                  </p>
                  <p className="text-xs text-neutral-500">= {rupee(l.after)}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : <Empty>Nothing written yet.</Empty>)}
    </div>
  )
}
