import { useState } from 'react'
import { lbtnDark, lbtnOutline, lcard, lfield } from '../../../components/ui.js'
import { useData } from '../../../lib/useData.js'
import { dateStr, rupee } from '../../../lib/format.js'
import { bookEntries, bookPeople, dayText, deleteEntry, inRange, saveEntry } from '../../../lib/books.js'
import { NeedsUpdate } from '../food/FoodBits.jsx'
import { CategoryField, DeleteButton, Empty, Field, Msg, PersonSelect } from './BooksBits.jsx'
import { usePeriod } from './usePeriod.jsx'

async function load() {
  const [people, entries] = await Promise.all([bookPeople(), bookEntries()])
  if (people === null || entries === null) return null
  return { people, entries }
}

const blank = () => ({ entry_date: dateStr(), amount: '', title: '', note: '', category: '', who: '' })

// Admin → Hisaab → Expenses: every expense with what it was, why, which kind, the date and who paid (a person or
// the company balance). The list below adds up by period, person and kind.
export default function BooksExpenses() {
  const { data, error, reload } = useData(load)
  const [form, setForm] = useState(blank)
  const [editing, setEditing] = useState(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [range, picker] = usePeriod('month')
  const [who, setWho] = useState('')
  const [cat, setCat] = useState('')

  if (data === null) return <NeedsUpdate n="090" what="expenses" />
  const people = data?.people ?? []
  const nameOf = (id) => people.find((p) => p.id === id)?.name ?? '—'
  const set = (patch) => {
    setForm({ ...form, ...patch })
    setMsg(null)
  }

  async function save() {
    setBusy(true)
    setMsg(null)
    try {
      await saveEntry({
        id: editing ?? undefined, kind: 'expense', entry_date: form.entry_date, amount: form.amount, title: form.title, note: form.note,
        category: form.category, person_id: form.who === 'company' ? null : form.who, from_company: form.who === 'company',
      })
      setMsg({ ok: editing ? 'Expense changed.' : `Expense of ${rupee(form.amount)} written.` })
      setForm({ ...blank(), entry_date: form.entry_date, who: form.who })
      setEditing(null)
      reload()
    } catch (err) {
      setMsg({ error: err.message })
    } finally {
      setBusy(false)
    }
  }

  function edit(e) {
    setEditing(e.id)
    setForm({ entry_date: e.entry_date, amount: String(e.amount), title: e.title, note: e.note, category: e.category, who: e.from_company ? 'company' : e.person_id ?? '' })
    setMsg(null)
    window.scrollTo({ top: 0 })
  }

  async function remove(id) {
    try {
      await deleteEntry(id)
      reload()
    } catch (err) {
      setMsg({ error: err.message })
    }
  }

  const list = (data?.entries ?? []).filter((e) => e.kind === 'expense' && inRange(e.entry_date, range)
    && (!who || (who === 'company' ? e.from_company : e.person_id === who)) && (!cat || (e.category || 'Other') === cat)).reverse()
  const total = list.reduce((s, e) => s + Number(e.amount), 0)
  const cats = [...new Set((data?.entries ?? []).filter((e) => e.kind === 'expense').map((e) => e.category || 'Other'))].sort()

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Expenses</h1>
        <p className="text-sm text-neutral-500">What was spent, why, on which day, and who paid.</p>
      </div>

      <section className={`${lcard} space-y-3 p-4 ${editing ? 'border-2 border-amber-400' : ''}`}>
        <h2 className="font-bold">{editing ? 'Change this expense' : 'Add an expense'}</h2>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Amount ₹"><input inputMode="decimal" className={lfield} value={form.amount} onChange={(e) => set({ amount: e.target.value.replace(/[^\d.]/g, '') })} placeholder="0" /></Field>
          <Field label="Date"><input type="date" className={lfield} value={form.entry_date} max={dateStr()} onChange={(e) => set({ entry_date: e.target.value })} /></Field>
        </div>
        <Field label="What was it?"><input className={lfield} maxLength={120} value={form.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Supabase Pro, WhatsApp OTP, petrol" /></Field>
        <Field label="Why / for what (optional)"><textarea className={`${lfield} h-20 py-2`} maxLength={500} value={form.note} onChange={(e) => set({ note: e.target.value })} placeholder="e.g. database for December, 200 login messages" /></Field>
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Kind"><CategoryField value={form.category} onChange={(category) => set({ category })} /></Field>
          <Field label="Who paid?" hint={!people.length ? 'Add people in Hisaab → People.' : undefined}>
            <PersonSelect people={people} company value={form.who} onChange={(w) => set({ who: w })} placeholder="Pick who paid" />
          </Field>
        </div>
        <Msg msg={msg} />
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={save} className={`${lbtnDark} flex-1`}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Add expense'}</button>
          {editing && <button type="button" onClick={() => { setEditing(null); setForm(blank()) }} className={lbtnOutline}>Cancel</button>}
        </div>
      </section>

      {picker}
      <div className="grid grid-cols-2 gap-2">
        <PersonSelect people={people} company value={who} onChange={setWho} placeholder="Everyone" />
        <select className={lfield} value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">All kinds</option>
          {cats.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
      {!data && !error && <p className="text-sm text-neutral-500">Loading…</p>}
      {data && (list.length ? (
        <section className={`${lcard} overflow-hidden`}>
          <div className="flex items-baseline justify-between border-b border-neutral-100 px-4 py-3">
            <span className="text-sm text-neutral-500">{list.length} expense{list.length === 1 ? '' : 's'}</span>
            <span className="text-lg font-bold tabular-nums">{rupee(total)}</span>
          </div>
          <ul className="divide-y divide-neutral-100">
            {list.map((e) => (
              <li key={e.id} className="px-4 py-3">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{e.title}</p>
                    <p className="text-xs text-neutral-500">{dayText(e.entry_date)} · {e.category || 'Other'} · paid by <b className="text-neutral-700">{e.from_company ? 'Company balance' : nameOf(e.person_id)}</b></p>
                    {e.note && <p className="mt-1 text-sm text-neutral-600">{e.note}</p>}
                  </div>
                  <p className="shrink-0 font-bold tabular-nums">{rupee(e.amount)}</p>
                </div>
                <div className="mt-2 flex items-center gap-4">
                  <button type="button" onClick={() => edit(e)} className="text-xs font-semibold text-neutral-700">Change</button>
                  <DeleteButton onDelete={() => remove(e.id)} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : <Empty>No expenses here yet.</Empty>)}
    </div>
  )
}
