import { useState } from 'react'
import { Check, Search } from 'lucide-react'
import { lbtnDark, lbtnOutline, lcard, lfield } from '../../../components/ui.js'
import { useData } from '../../../lib/useData.js'
import { dateStr, rupee } from '../../../lib/format.js'
import { DIRECTIONS, bookNotes, bookPeople, dayText, deleteNote, notesByPerson, saveNote, setNoteSettled } from '../../../lib/books.js'
import { NeedsUpdate } from '../food/FoodBits.jsx'
import { DeleteButton, Empty, Field, Msg, PersonSelect } from './BooksBits.jsx'

async function load() {
  const [notes, people] = await Promise.all([bookNotes(), bookPeople()])
  if (notes === null || people === null) return null
  return { notes, people }
}

const blank = () => ({ note_date: dateStr(), person_id: '', direction: 'note', amount: '', body: '', settled: false })
const PILL = { took: 'bg-red-50 text-red-700', gave: 'bg-emerald-50 text-emerald-700' }

// Admin → Hisaab → Notes (update 097): the owner's notebook. Who took how much and from where, and anything that
// doesn't fit the balance or the expenses. A note never changes the balance, profit or expenses.
export default function BooksNotes() {
  const { data, error, reload } = useData(load)
  const [form, setForm] = useState(blank)
  const [editing, setEditing] = useState(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [q, setQ] = useState('')
  const [who, setWho] = useState('')
  const [show, setShow] = useState('all')
  if (data === null) return <NeedsUpdate n="097" what="notes in Hisaab" />

  const people = data?.people ?? []
  const notes = data?.notes ?? []
  const nameOf = (id) => people.find((p) => p.id === id)?.name ?? ''
  const open = notesByPerson(notes, people)
  const words = q.trim().toLowerCase()
  const list = notes.filter((n) => (!who || n.person_id === who)
    && (show === 'all' || (show === 'open' ? !n.settled : n.settled))
    && (!words || `${n.body} ${nameOf(n.person_id)} ${n.amount ?? ''}`.toLowerCase().includes(words)))
  const days = [...new Set(list.map((n) => n.note_date))]

  const set = (patch) => {
    setForm({ ...form, ...patch })
    setMsg(null)
  }
  async function run(fn, ok) {
    setBusy(true)
    setMsg(null)
    try {
      await fn()
      setMsg(ok ? { ok } : null)
      reload()
    } catch (err) {
      setMsg({ error: err.message })
    } finally {
      setBusy(false)
    }
  }
  const save = () => run(async () => {
    await saveNote({ ...form, id: editing ?? undefined })
    setForm(blank())
    setEditing(null)
  }, editing ? 'Saved.' : 'Note saved.')
  const edit = (n) => {
    setEditing(n.id)
    setForm({ note_date: n.note_date, person_id: n.person_id ?? '', direction: n.direction, amount: n.amount ?? '', body: n.body, settled: n.settled })
    setMsg(null)
    window.scrollTo({ top: 0 })
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Notes</h1>
        <p className="text-sm text-neutral-500">
          Who took how much and from where, and anything that doesn't fit the balance or the expenses. A note doesn't change the balance.
        </p>
      </div>

      <section className={`${lcard} space-y-3 p-4 ${editing ? 'border-2 border-amber-400' : ''}`}>
        <h2 className="font-bold">{editing ? 'Change the note' : 'Write a note'}</h2>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Date"><input type="date" className={lfield} value={form.note_date} max={dateStr()} onChange={(e) => set({ note_date: e.target.value })} /></Field>
          <Field label="Who (optional)"><PersonSelect people={people} value={form.person_id} onChange={(v) => set({ person_id: v })} placeholder="Nobody in particular" /></Field>
        </div>
        <div>
          <span className="text-sm font-semibold">Money?</span>
          <div className="mt-1 grid grid-cols-3 gap-1 rounded-xl bg-neutral-100 p-1" role="radiogroup">
            {DIRECTIONS.map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={form.direction === k} onClick={() => set({ direction: k, amount: k === 'note' ? '' : form.amount })}
                className={`h-10 rounded-lg text-sm font-semibold ${form.direction === k ? 'bg-white shadow' : 'text-neutral-600'}`}>{label}</button>
            ))}
          </div>
        </div>
        {form.direction !== 'note' && (
          <Field label="Amount ₹"><input inputMode="decimal" className={lfield} value={form.amount} onChange={(e) => set({ amount: e.target.value.replace(/[^\d.]/g, '') })} placeholder="0" /></Field>
        )}
        <Field label="Note" hint={`${form.body.length}/2000`}>
          <textarea className={`${lfield} min-h-28 py-2`} maxLength={2000} value={form.body} onChange={(e) => set({ body: e.target.value })}
            placeholder="e.g. Babu took ₹500 from the company bank account for petrol. Will give back the change." />
        </Field>
        <Msg msg={msg} />
        <div className="flex gap-2">
          <button type="button" disabled={busy || !form.body.trim()} onClick={save} className={`${lbtnDark} flex-1`}>{editing ? 'Save' : 'Save note'}</button>
          {editing && <button type="button" onClick={() => { setEditing(null); setForm(blank()); setMsg(null) }} className={lbtnOutline}>Cancel</button>}
        </div>
      </section>

      {open.length > 0 && (
        <section className={`${lcard} p-4`}>
          <h2 className="font-bold">Not settled yet</h2>
          <ul className="mt-2 divide-y divide-neutral-100">
            {open.map((r) => (
              <li key={r.person.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <button type="button" onClick={() => { setWho(r.person.id); setShow('open') }} className="font-semibold underline-offset-2 hover:underline">{r.person.name}</button>
                <span className="tabular-nums text-neutral-600">
                  {r.took > 0 && <>took <b className="text-red-700">{rupee(r.took)}</b></>}
                  {r.took > 0 && r.gave > 0 && ' · '}
                  {r.gave > 0 && <>gave <b className="text-emerald-700">{rupee(r.gave)}</b></>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap gap-2">
        <label className="relative min-w-40 flex-1">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
          <input className={`${lfield} pl-9`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search notes" />
        </label>
        <PersonSelect people={people} value={who} onChange={setWho} placeholder="Everyone" className="w-auto" />
        <select className={`${lfield} w-auto`} value={show} onChange={(e) => setShow(e.target.value)}>
          <option value="all">All</option>
          <option value="open">Not settled</option>
          <option value="settled">Settled</option>
        </select>
      </div>

      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
      {data && (list.length ? days.map((d) => (
        <section key={d} className="space-y-2">
          <h2 className="text-sm font-bold text-neutral-500">{dayText(d)}</h2>
          <ul className="space-y-2">
            {list.filter((n) => n.note_date === d).map((n) => (
              <li key={n.id} className={`${lcard} p-4 ${n.settled ? 'opacity-60' : ''}`}>
                {(n.person_id || n.direction !== 'note') && (
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    {n.person_id && <span className="font-bold">{nameOf(n.person_id) || 'Removed person'}</span>}
                    {n.direction !== 'note' && (
                      <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${PILL[n.direction]}`}>
                        {n.direction === 'took' ? 'Took' : 'Gave'} {rupee(Number(n.amount))}
                      </span>
                    )}
                    {n.settled && <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-semibold text-neutral-600">Settled</span>}
                  </div>
                )}
                <p className="whitespace-pre-wrap break-words text-sm">{n.body}</p>
                <div className="mt-2 flex flex-wrap items-center gap-4">
                  {n.direction !== 'note' && (
                    <button type="button" disabled={busy} onClick={() => run(() => setNoteSettled(n.id, !n.settled))} className="flex items-center gap-1 text-xs font-semibold text-neutral-700">
                      <Check size={14} /> {n.settled ? 'Not settled' : 'Mark settled'}
                    </button>
                  )}
                  <button type="button" onClick={() => edit(n)} className="text-xs font-semibold text-neutral-700">Change</button>
                  <DeleteButton onDelete={() => run(() => deleteNote(n.id))} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )) : <Empty>{notes.length ? 'No note matches.' : 'No notes yet. Write who took what, or anything you want to remember.'}</Empty>)}
    </div>
  )
}
