import { useState } from 'react'
import { ShieldCheck, Smartphone } from 'lucide-react'
import { lbtnDark, lbtnOutline, lcard, lfield } from '../../components/ui.js'
import { useData } from '../../lib/useData.js'
import { fmtDateTime } from '../../lib/format.js'
import { ownerLoginStatus, ownerPhoneOtp, ownerSetPhone } from '../../lib/store.js'

// Admin → Settings → Owner login (update 095): switch the owner's Admin login to phone + OTP, or change the number.
// One owner login at a time: a new OTP login logs out the others.
export default function OwnerLoginCard() {
  const { data: st, reload } = useData(ownerLoginStatus)
  const [open, setOpen] = useState(false)
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  if (st === undefined) return null
  if (st === null) {
    return <section className={`${lcard} p-4 text-sm text-orange-800`}>Owner login by OTP: run update 095 in the Supabase SQL Editor first.</section>
  }
  const send = async () => {
    setErr('')
    setBusy(true)
    try {
      await ownerPhoneOtp(phone)
      setSent(true)
    } catch (e) {
      setErr(e.message)
    }
    setBusy(false)
  }
  const verify = async () => {
    setErr('')
    setBusy(true)
    try {
      await ownerSetPhone(phone, code)
      setMsg(`Done. From now on the owner logs in with +91 ${phone} and an OTP. Email + password no longer opens the owner's Admin.`)
      setOpen(false)
      setSent(false)
      setCode('')
      reload()
    } catch (e) {
      setErr(e.message)
    }
    setBusy(false)
  }
  return (
    <section className={`${lcard} space-y-3 p-4`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-bold"><ShieldCheck size={18} /> Owner login</h2>
          <p className="text-sm text-neutral-500">
            {st.otp
              ? <>Phone number ending <b>{st.phone_end}</b> + OTP. Only one owner login works at a time: logging in somewhere else logs out this one.{st.since ? ` Last login ${fmtDateTime(st.since)}.` : ''}</>
              : <>Now: email + password. Switch to your phone number + OTP: then only one owner login works at a time, and a new login logs out the others.</>}
          </p>
        </div>
        {!open && <button type="button" onClick={() => { setOpen(true); setMsg('') }} className={`${lbtnOutline} shrink-0 min-h-9 px-3 text-sm`}><Smartphone size={15} /> {st.otp ? 'Change number' : 'Use phone + OTP'}</button>}
      </div>
      {open && (
        <div className="space-y-2 rounded-xl bg-neutral-50 p-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="block">
              <span className="text-xs font-semibold text-neutral-600">Your mobile number</span>
              <input inputMode="numeric" value={phone} disabled={sent} onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(-10))} placeholder="10-digit number" className={`${lfield} mt-1 w-44`} />
            </label>
            {!sent && <button type="button" disabled={busy || phone.length !== 10} onClick={send} className={lbtnDark}>{busy ? 'Sending…' : 'Send OTP'}</button>}
            {sent && (
              <>
                <label className="block">
                  <span className="text-xs font-semibold text-neutral-600">OTP</span>
                  <input inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} className={`${lfield} mt-1 w-28 text-center tracking-[0.3em]`} />
                </label>
                <button type="button" disabled={busy || code.length < 4} onClick={verify} className={lbtnDark}>{busy ? 'Checking…' : 'Verify & switch'}</button>
              </>
            )}
            <button type="button" onClick={() => { setOpen(false); setSent(false); setCode(''); setErr('') }} className="min-h-11 px-2 text-sm text-neutral-500 underline">Cancel</button>
          </div>
          <p className="text-xs text-neutral-500">
            If you ever can't get the SMS: Supabase → SQL Editor → <code>update public.owner_login set phone = null;</code> brings back the email login.
          </p>
        </div>
      )}
      {msg && <p className="text-sm font-semibold text-green-700">{msg}</p>}
      {err && <p className="text-sm text-red-600">{err}</p>}
    </section>
  )
}
