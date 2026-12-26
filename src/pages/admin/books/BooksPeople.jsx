import { useState } from 'react'
import { Link } from 'react-router-dom'
import { lbtnDark, lbtnOutline, lcard, lfield } from '../../../components/ui.js'
import Toggle from '../../../components/Toggle.jsx'
import { useData } from '../../../lib/useData.js'
import { rupee } from '../../../lib/format.js'
import { ROLES, bookDeliveries, bookEntries, bookPeople, deletePerson, roleLabel, savePerson, summary } from '../../../lib/books.js'
import { NeedsUpdate } from '../food/FoodBits.jsx'
import { DeleteButton, Empty, Field, Msg } from './BooksBits.jsx'

async function load() {
  const [people, entries, deliveries] = await Promise.all([bookPeople(), bookEntries(), bookDeliveries('2000-01-01', '2999-12-31')])
  if ([people, entries, deliveries].includes(null)) return null
  return { people, entries, deliveries }
}

const blank = { name: '', role: 'partner', phone: '', note: '' }

// Admin → Hisaab → People: the partners who pay and put money in, the delivery boys, and anyone else. Each shows
// what they paid, put in and delivered (all time). Someone with lines in the book is switched off, not deleted.
export default function BooksPeople() {
  const { data, error, reload } = useData(load)
  const [form, setForm] = useState(blank)
  const [editing, setEditing] = useState(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  if (data === null) return <NeedsUpdate n="090" what="the people in Hisaab" />

  const all = summary(data?.entries ?? [], data?.deliveries ?? [], data?.people ?? [], { from: '2000-01-01', to: '2999-12-31' })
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
    await savePerson({ ...form, id: editing ?? undefined, active: editing ? data.people.find((p) => p.id === editing)?.active : true })
    setForm(blank)
    setEditing(null)
  }, editing ? 'Saved.' : `${form.name.trim()} added.`)

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">People</h1>
        <p className="text-sm text-neutral-500">Partners who pay or put money in, delivery boys, and others.</p>
      </div>

      <section className={`${lcard} space-y-3 p-4 ${editing ? 'border-2 border-amber-400' : ''}`}>
        <h2 className="font-bold">{editing ? 'Change' : 'Add a person'}</h2>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Name"><input className={lfield} maxLength={60} value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Pinku, Babu" /></Field>
          <Field label="Phone (optional)"><input inputMode="tel" className={lfield} maxLength={20} value={form.phone} onChange={(e) => set({ phone: e.target.value })} /></Field>
        </div>
        <div>
          <span className="text-sm font-semibold">Who is this?</span>
          <div className="mt-1 grid grid-cols-3 gap-1 rounded-xl bg-neutral-100 p-1" role="radiogroup">
            {ROLES.map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={form.role === k} onClick={() => set({ role: k })}
                className={`h-10 rounded-lg text-sm font-semibold ${form.role === k ? 'bg-white shadow' : 'text-neutral-600'}`}>{label}</button>
            ))}
          </div>
        </div>
        <Field label="Note (optional)"><input className={lfield} maxLength={200} value={form.note} onChange={(e) => set({ note: e.target.value })} /></Field>
        <Msg msg={msg} />
        <div className="flex gap-2">
          <button type="button" disabled={busy || !form.name.trim()} onClick={save} className={`${lbtnDark} flex-1`}>{editing ? 'Save' : 'Add'}</button>
          {editing && <button type="button" onClick={() => { setEditing(null); setForm(blank) }} className={lbtnOutline}>Cancel</button>}
        </div>
      </section>

      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
      {data && (data.people.length ? (
        <ul className="space-y-2">
          {all.byPerson.map((r) => (
            <li key={r.person.id} className={`${lcard} p-4 ${r.person.active ? '' : 'opacity-60'}`}>
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-neutral-900 font-bold text-white">{r.person.name.slice(0, 1).toUpperCase()}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-bold">{r.person.name}</p>
                  <p className="text-xs text-neutral-500">{roleLabel(r.person.role)}{r.person.phone && ` · ${r.person.phone}`}{r.person.note && ` · ${r.person.note}`}</p>
                  <p className="mt-1 text-sm">
                    {r.person.role === 'delivery'
                      ? `${r.days} day${r.days === 1 ? '' : 's'} worked · ${r.orders} order${r.orders === 1 ? '' : 's'} delivered`
                      : `Paid ${rupee(r.paid)} · Put in ${rupee(r.putIn)}${r.orders ? ` · ${r.days} day${r.days === 1 ? '' : 's'} worked · ${r.orders} delivered` : ''}`}
                  </p>
                </div>
                {!r.person.shared && <Toggle checked={r.person.active} onChange={(on) => run(() => savePerson({ ...r.person, active: on }))} label={`${r.person.name} active`} />}
              </div>
              <div className="mt-2 flex items-center gap-4">
                {/* In the manager's book the delivery boys are the riders who log in (update 152). */}
                {r.person.shared ? <span className="text-xs text-neutral-500">Counted from the Partner app</span> : <button type="button" onClick={() => { setEditing(r.person.id); setForm({ name: r.person.name, role: r.person.role, phone: r.person.phone, note: r.person.note }); setMsg(null); window.scrollTo({ top: 0 }) }}
                  className="text-xs font-semibold text-neutral-700">Change</button>}
                {r.orders > 0 && <Link to={`/admin/books/deliveries?${new URLSearchParams({ person: r.person.name, from: '2000-01-01', to: '2999-12-31' })}`} className="text-xs font-semibold text-emerald-800">Delivery details</Link>}
                {!r.person.shared && !r.person.manager && <DeleteButton onDelete={() => run(() => deletePerson(r.person.id))} />}
              </div>
            </li>
          ))}
        </ul>
      ) : <Empty>Nobody yet. Add yourself, your partners and the delivery boys.</Empty>)}
    </div>
  )
}
