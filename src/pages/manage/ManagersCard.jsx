import { useState } from 'react'
import { Trash2, UserCog } from 'lucide-react'
import { lbtnDark, lbtnOutline, lcard, lfield } from '../../components/ui.js'
import Toggle from '../../components/Toggle.jsx'
import { WhatsAppIcon } from '../../components/icons.jsx'
import { useData } from '../../lib/useData.js'
import { fmtDateTime } from '../../lib/format.js'
import { toWa, waLink } from '../../lib/whatsapp.js'
import { addManager, managersList, removeManager, setManagerActive } from '../../lib/manager.js'

// Admin → Settings → Manager (update 149), the owner only: who runs everything while the owner is away.
export default function ManagersCard() {
  const { data: list, error: loadError, reload } = useData(managersList)
  const [form, setForm] = useState({ name: '', phone: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (list === undefined && !loadError) return null
  if (list === null) return <section className={`${lcard} p-4 text-sm text-orange-800`}>Manager: run update 149 in the Supabase SQL Editor first.</section>
  const link = `${window.location.origin}/manage`
  const run = async (fn) => {
    setBusy(true)
    setError('')
    try { await fn(); await reload() } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <section className={`${lcard} space-y-3 p-4`}>
      <div>
        <h2 className="flex items-center gap-2 font-bold"><UserCog size={18} /> Manager</h2>
        <p className="text-sm text-neutral-500">
          Runs everything while you are away, on a phone: <b>{link.replace(/^https?:\/\//, '')}</b>, with their own number and an OTP.
          They can do the daily work: orders, restaurants, timings, dish and product prices, UPI ID, riders, the money pages. Locked for
          them: delivery charges, banners, notifications, the app, your login. You both can be logged in, and you can stop them here
          at any time.
        </p>
      </div>
      {(list ?? []).length > 0 && (
        <ul className="divide-y divide-neutral-100 rounded-xl border border-neutral-200">
          {list.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              <span className="min-w-0 flex-1 basis-full sm:basis-0">
                <span className="block font-semibold">{m.name}</span>
                <span className="block text-xs text-neutral-500">{m.phone} · {!m.active ? 'stopped' : m.logged_in ? `logged in ${fmtDateTime(m.logged_in_at)}` : 'not logged in yet'}</span>
              </span>
              <a href={waLink(toWa(m.phone), `Hello ${m.name}, you can run Jholzo here: ${link}\nLog in with this number (${m.phone}) and the OTP you get by SMS.`)} target="_blank" rel="noreferrer" className={`${lbtnOutline} min-h-10 px-3 text-sm`}><WhatsAppIcon size={15} /> Send link</a>
              <Toggle checked={m.active} label={`${m.name} may log in`} onChange={(on) => !busy && (on || window.confirm(`Stop ${m.name}? They are logged out at once.`)) && run(() => setManagerActive(m.id, on))} />
              <button type="button" disabled={busy} aria-label={`Remove ${m.name}`} onClick={() => window.confirm(`Remove ${m.name} as manager?`) && run(() => removeManager(m.id))} className="grid size-10 place-items-center text-neutral-500"><Trash2 size={17} /></button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => { e.preventDefault(); run(async () => { await addManager(form.name, form.phone); setForm({ name: '', phone: '' }) }) }} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <input required placeholder="Name" aria-label="Manager's name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={lfield} />
        <input required inputMode="numeric" placeholder="10-digit mobile number" aria-label="Manager's mobile number" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/\D/g, '').slice(-10) })} className={lfield} />
        <button type="submit" disabled={busy || form.phone.length !== 10} className={lbtnDark}>Add manager</button>
      </form>
      {(error || loadError) && <p className="text-sm text-red-600">{error || loadError.message}</p>}
    </section>
  )
}
