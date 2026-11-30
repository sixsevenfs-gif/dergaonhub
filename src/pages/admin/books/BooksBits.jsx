import { useState } from 'react'
import { lbtn, lbtnOutline, lcard, lfield } from '../../../components/ui.js'
import { rupee } from '../../../lib/format.js'
import { CATEGORIES, roleLabel } from '../../../lib/books.js'

// Small shared parts of the Hisaab pages (Admin → Hisaab).

export function Stat({ label, value, sub, tone = '' }) {
  return (
    <div className={`${lcard} p-4 ${tone}`}>
      <p className="text-xs font-semibold text-neutral-500">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-neutral-500">{sub}</p>}
    </div>
  )
}

export const Money = ({ n, sign = false }) => (
  <span className="tabular-nums">{sign && n > 0 ? '+' : sign && n < 0 ? '−' : ''}{rupee(Math.abs(n))}</span>
)

/** A select of people (all, or one role), with an optional "Company balance" choice first. */
export function PersonSelect({ people, value, onChange, role, company = false, placeholder = 'Pick a person', className = '' }) {
  const list = people.filter((p) => (p.active || p.id === value) && (!role || p.role === role))
  return (
    <select className={`${lfield} ${className}`} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {company && <option value="company">Company balance</option>}
      {list.map((p) => <option key={p.id} value={p.id}>{p.name}{role ? '' : ` · ${roleLabel(p.role)}`}</option>)}
    </select>
  )
}

export function CategoryField({ value, onChange }) {
  return (
    <>
      <input className={lfield} list="book-categories" value={value} onChange={(e) => onChange(e.target.value)} placeholder="Pick or type, e.g. Database / Supabase" maxLength={40} />
      <datalist id="book-categories">{CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
    </>
  )
}

export function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="text-sm font-semibold">{label}</span>
      <div className="mt-1">{children}</div>
      {hint && <span className="mt-1 block text-xs text-neutral-500">{hint}</span>}
    </label>
  )
}

export function Msg({ msg }) {
  if (!msg) return null
  return <p className={`rounded-xl p-3 text-sm ${msg.error ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-800'}`}>{msg.error ?? msg.ok}</p>
}

/** "Delete?" then "Yes, delete" / "No", in place. */
export function DeleteButton({ onDelete, label = 'Delete' }) {
  const [ask, setAsk] = useState(false)
  if (!ask) return <button type="button" onClick={() => setAsk(true)} className="text-xs font-semibold text-red-600">{label}</button>
  return (
    <span className="flex items-center gap-2 text-xs">
      <button type="button" onClick={() => { setAsk(false); onDelete() }} className={`${lbtn} min-h-8 bg-red-600 px-2 text-xs text-white`}>Yes, delete</button>
      <button type="button" onClick={() => setAsk(false)} className={`${lbtnOutline} min-h-8 px-2 text-xs`}>No</button>
    </span>
  )
}

export function Empty({ children }) {
  return <p className="rounded-2xl border border-dashed border-neutral-300 bg-white p-5 text-center text-sm text-neutral-500">{children}</p>
}
