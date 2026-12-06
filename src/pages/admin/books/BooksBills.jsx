import { useState } from 'react'
import { CalendarClock, Check, ExternalLink, Pencil, Plus } from 'lucide-react'
import { lbtnDark, lbtnOutline, lcard, lfield } from '../../../components/ui.js'
import { useData } from '../../../lib/useData.js'
import { rupee } from '../../../lib/format.js'
import { CYCLES, billPaid, bookBills, cycleLabel, daysLeft, deleteBill, dayText, saveBill } from '../../../lib/books.js'
import { NeedsUpdate } from '../food/FoodBits.jsx'
import { DeleteButton, Empty, Field, Msg } from './BooksBits.jsx'

const blank = () => ({ name: '', what: '', amount: '', currency: 'INR', cycle: 'yearly', last_paid: '', next_due: '', account: '', how_to_pay: '', note: '' })
const money = (b) => (b.amount == null ? '—' : b.currency === 'USD' ? `$${Number(b.amount)}` : rupee(b.amount))

function dueTone(d, cycle) {
  if (cycle === 'one_time') return { text: 'Paid once', cls: 'bg-neutral-100 text-neutral-600' }
  if (cycle === 'top_up') return { text: 'Top up when low', cls: 'bg-sky-50 text-sky-700' }
  if (d == null) return { text: 'Date not written', cls: 'bg-amber-50 text-amber-800' }
  if (d < 0) return { text: `${-d} day${d === -1 ? '' : 's'} late!`, cls: 'bg-red-600 text-white' }
  if (d === 0) return { text: 'Pay today', cls: 'bg-red-600 text-white' }
  if (d <= 7) return { text: `In ${d} day${d === 1 ? '' : 's'}`, cls: 'bg-red-50 text-red-700' }
  if (d <= 30) return { text: `In ${d} days`, cls: 'bg-amber-50 text-amber-800' }
  return { text: `In ${d} days`, cls: 'bg-emerald-50 text-emerald-700' }
}

// Admin → Hisaab → Bills (update 109): every online service Jholzo pays for, how much, and when to pay or renew.
export default function BooksBills() {
  const { data: bills, error, reload } = useData(bookBills)
  const [form, setForm] = useState(null)
  const [paying, setPaying] = useState(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  if (bills === null) return <NeedsUpdate n="109" what="bills and renewals" />

  const list = [...(bills ?? [])].filter((b) => b.active !== false).sort((a, b) => {
    const da = daysLeft(a.next_due), db = daysLeft(b.next_due)
    return (da ?? 9999) - (db ?? 9999) || (a.sort ?? 0) - (b.sort ?? 0)
  })
  const soon = list.filter((b) => { const d = daysLeft(b.next_due); return d != null && d <= 7 })
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  async function run(fn, ok) {
    setBusy(true)
    setMsg(null)
    try {
      await fn()
      setMsg({ ok })
      reload()
      return true
    } catch (e) {
      setMsg({ error: e.message })
      return false
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black"><CalendarClock size={24} /> Bills &amp; renewals</h1>
          <p className="text-sm text-neutral-600">Every online service Jholzo pays for, and the exact date to pay. After paying, tap "Paid" and also write it in Expenses.</p>
        </div>
        <button type="button" onClick={() => setForm(blank())} className={`${lbtnOutline} min-h-10 shrink-0 text-sm`}><Plus size={15} /> Add</button>
      </div>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
      <Msg msg={msg} />
      {soon.length > 0 && (
        <p className="rounded-2xl bg-red-50 p-3 text-sm font-semibold text-red-800">
          ⚠️ Pay soon: {soon.map((b) => `${b.name} (${dayText(b.next_due)})`).join(', ')}
        </p>
      )}

      {form && (
        <form className={`${lcard} space-y-3 p-4`} onSubmit={async (e) => { e.preventDefault(); if (await run(() => saveBill(form), 'Saved.')) setForm(null) }}>
          <h2 className="font-bold">{form.id ? 'Edit' : 'Add a bill'}</h2>
          <Field label="What"><input className={lfield} value={form.name} onChange={set('name')} placeholder="e.g. Supabase Pro" maxLength={80} /></Field>
          <Field label="For"><input className={lfield} value={form.what} onChange={set('what')} placeholder="What it does for Jholzo" maxLength={160} /></Field>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Amount"><input className={lfield} inputMode="decimal" value={form.amount ?? ''} onChange={set('amount')} placeholder="0" /></Field>
            <Field label="In">
              <select className={lfield} value={form.currency} onChange={set('currency')}><option value="INR">₹ Rupees</option><option value="USD">$ Dollars</option></select>
            </Field>
            <Field label="How often">
              <select className={lfield} value={form.cycle} onChange={set('cycle')}>{CYCLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Last paid"><input type="date" className={lfield} value={form.last_paid ?? ''} onChange={set('last_paid')} /></Field>
            <Field label="Next date to pay / renew"><input type="date" className={lfield} value={form.next_due ?? ''} onChange={set('next_due')} /></Field>
          </div>
          <Field label="Whose login"><input className={lfield} value={form.account} onChange={set('account')} placeholder="e.g. my Gmail" maxLength={80} /></Field>
          <Field label="Where to pay"><input className={lfield} value={form.how_to_pay} onChange={set('how_to_pay')} placeholder="Website → Billing" maxLength={160} /></Field>
          <Field label="Note"><textarea className={lfield} rows={2} value={form.note} onChange={set('note')} maxLength={400} /></Field>
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={busy} className={`${lbtnDark} min-h-10 text-sm`}>{busy ? 'Saving…' : 'Save'}</button>
            <button type="button" onClick={() => setForm(null)} className={`${lbtnOutline} min-h-10 text-sm`}>Cancel</button>
            {form.id && <span className="ml-auto"><DeleteButton onDelete={async () => { if (await run(() => deleteBill(form.id), 'Deleted.')) setForm(null) }} /></span>}
          </div>
        </form>
      )}

      {list.length ? (
        <ul className="space-y-3">
          {list.map((b) => {
            const d = daysLeft(b.next_due)
            const tone = dueTone(d, b.cycle)
            return (
              <li key={b.id} className={`${lcard} p-4`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold">{b.name}</p>
                    {b.what && <p className="text-xs text-neutral-500">{b.what}</p>}
                  </div>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${tone.cls}`}>{tone.text}</span>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-sm">
                  <div><span className="block text-[11px] uppercase tracking-wide text-neutral-500">Amount</span><b>{money(b)}</b><span className="block text-[11px] text-neutral-500">{cycleLabel(b.cycle)}</span></div>
                  <div><span className="block text-[11px] uppercase tracking-wide text-neutral-500">Next date</span><b>{b.next_due ? dayText(b.next_due) : '—'}</b></div>
                  <div><span className="block text-[11px] uppercase tracking-wide text-neutral-500">Last paid</span><b>{b.last_paid ? dayText(b.last_paid) : '—'}</b></div>
                </div>
                {(b.account || b.how_to_pay) && (
                  <p className="mt-2 text-xs text-neutral-600">{b.account && <>Login: <b>{b.account}</b></>}{b.account && b.how_to_pay ? ' · ' : ''}{b.how_to_pay && <><ExternalLink size={11} className="inline" /> {b.how_to_pay}</>}</p>
                )}
                {b.note && <p className="mt-1.5 rounded-lg bg-neutral-50 p-2 text-xs text-neutral-600">{b.note}</p>}
                {paying?.id === b.id ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <input className={`${lfield} w-32`} inputMode="decimal" placeholder={b.amount == null ? 'Amount' : String(Number(b.amount))}
                      value={paying.amount} onChange={(e) => setPaying({ ...paying, amount: e.target.value })} aria-label="Amount paid" />
                    <button type="button" disabled={busy} onClick={async () => { if (await run(() => billPaid(b, paying.amount), `${b.name}: paid today.`)) setPaying(null) }}
                      className={`${lbtnDark} min-h-10 text-sm`}><Check size={15} /> Paid today</button>
                    <button type="button" onClick={() => setPaying(null)} className={`${lbtnOutline} min-h-10 text-sm`}>Cancel</button>
                  </div>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {b.cycle !== 'one_time' && <button type="button" onClick={() => setPaying({ id: b.id, amount: '' })} className={`${lbtnOutline} min-h-9 text-sm`}><Check size={15} /> Paid</button>}
                    <button type="button" onClick={() => setForm({ ...blank(), ...b, amount: b.amount ?? '' })} className={`${lbtnOutline} min-h-9 text-sm`}><Pencil size={14} /> Edit</button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      ) : <Empty>No bills yet. Tap Add.</Empty>}
    </div>
  )
}
