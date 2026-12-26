import { useState } from 'react'
import { KeyRound, LogIn, Smartphone } from 'lucide-react'
import Wordmark from '../../components/Wordmark.jsx'
import Field from '../../components/Field.jsx'
import { lbtnDark, lcard, lfield } from '../../components/ui.js'
import { adminSignIn, ownerOtpLogin, ownerOtpSend } from '../../lib/store.js'
import { phoneView } from '../../lib/manager.js'

// Owner: phone number + OTP (update 095; one owner login at a time). Team (executive, viewer): email + password
// created in Supabase → Authentication → Users. A manager (update 149) logs in like the owner, on /manage.
export default function AdminLogin({ onDone }) {
  const [tab, setTab] = useState('owner')
  const manage = phoneView()
  return (
    <main className="min-h-screen bg-neutral-100 px-4 pt-10 font-ui text-neutral-900">
      <div className="mx-auto max-w-sm">
        <Wordmark theme="light" />
        <div className={`${lcard} mt-6 p-5`}>
          <h1 className="text-xl font-black">{manage ? 'Jholzo Manager' : 'Jholzo Admin'}</h1>
          {!manage && <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl bg-neutral-100 p-1" role="tablist">
            {[['owner', 'Owner', Smartphone], ['team', 'Team', KeyRound]].map(([k, l, Icon]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                className={`flex h-10 items-center justify-center gap-1.5 rounded-lg text-sm font-bold ${tab === k ? 'bg-neutral-900 text-white shadow' : 'text-neutral-600'}`}>
                <Icon size={16} /> {l}
              </button>
            ))}
          </div>}
          {manage || tab === 'owner' ? <OwnerOtp onDone={onDone} manage={manage} /> : <TeamLogin onDone={onDone} />}
        </div>
      </div>
    </main>
  )
}

function OwnerOtp({ onDone, manage }) {
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async (e) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      await ownerOtpSend(phone)
      setSent(true)
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }
  const verify = async (e) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      await ownerOtpLogin(phone, code)
      onDone()
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }
  return sent ? (
    <form onSubmit={verify} className="mt-4 space-y-3">
      <p className="text-sm text-neutral-600">OTP sent to <b>+91 {phone}</b>.</p>
      <Field label="OTP"><input inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} className={`${lfield} text-center text-2xl tracking-[0.4em]`} autoFocus /></Field>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button type="submit" disabled={busy || code.length < 4} className={`${lbtnDark} h-12 w-full`}><LogIn size={18} /> {busy ? 'Checking…' : 'Log in'}</button>
      <button type="button" onClick={() => { setSent(false); setCode('') }} className="w-full text-sm font-semibold text-neutral-600 underline">Change number / send again</button>
      <p className="text-xs text-neutral-500">{manage ? 'Your number works on one phone at a time.' : 'Logging in here logs out the owner\'s login on any other phone or laptop.'}</p>
    </form>
  ) : (
    <form onSubmit={send} className="mt-4 space-y-3">
      <Field label={manage ? 'Your mobile number' : 'Owner\'s mobile number'}>
        <div className="flex items-center gap-2">
          <span className="text-neutral-500">+91</span>
          <input inputMode="numeric" autoComplete="tel-national" required value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(-10))} className={lfield} placeholder="10-digit number" />
        </div>
      </Field>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button type="submit" disabled={busy || phone.length !== 10} className={`${lbtnDark} h-12 w-full`}><Smartphone size={18} /> {busy ? 'Sending…' : 'Send OTP'}</button>
    </form>
  )
}

function TeamLogin({ onDone }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      await adminSignIn(email, password)
      onDone()
    } catch (err) {
      setError(err.message === 'Invalid login credentials' ? 'Wrong email or password.' : err.message)
    }
    setBusy(false)
  }
  return (
    <form onSubmit={submit} className="mt-4 space-y-3">
      <p className="text-sm text-neutral-500">Executive or viewer. Riders log in on /partner.</p>
      <Field label="Email"><input type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={lfield} /></Field>
      <Field label="Password"><input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={lfield} /></Field>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button type="submit" disabled={busy} className={`${lbtnDark} h-12 w-full`}><LogIn size={18} /> {busy ? 'Logging in...' : 'Log in'}</button>
    </form>
  )
}
