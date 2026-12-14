import { useState } from 'react'
import { Bike, LogIn, ShieldCheck, Store } from 'lucide-react'
import Wordmark from '../../components/Wordmark.jsx'
import { btnAccent, field } from '../../components/ui.js'
import { partnerSignIn, restaurantOtpLogin, restaurantOtpSend } from '../../lib/store.js'

// Partner login, two kinds:
//  · Rider: email + password made by the admin (Supabase → Authentication → Users, then Admin → Settings →
//    Delivery partners). The admin login works here too.
//  · Restaurant (update 115): its phone number + OTP. The owner adds the number first (Admin → Food →
//    Restaurants → a restaurant → Restaurant app).
export default function PartnerLogin({ onDone, denied }) {
  const [kind, setKindState] = useState(() => {
    try { return localStorage.getItem('partner_login') === 'restaurant' ? 'restaurant' : 'rider' } catch { return 'rider' }
  })
  const setKind = (k) => {
    setKindState(k)
    try { localStorage.setItem('partner_login', k) } catch { /* private mode */ }
  }
  return (
    <main className="mx-auto min-h-screen max-w-sm px-4 pt-8 font-ui">
      <Wordmark />
      <div className="mt-8 grid grid-cols-2 gap-1 rounded-2xl bg-mint p-1" role="tablist">
        {[['rider', 'Delivery partner', Bike], ['restaurant', 'Restaurant', Store]].map(([k, label, Icon]) => (
          <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)}
            className={`flex h-11 items-center justify-center gap-2 rounded-xl text-sm font-bold transition-all ${kind === k ? 'bg-brand text-white shadow' : 'text-ink/70'}`}>
            <Icon size={16} /> {label}
          </button>
        ))}
      </div>
      {kind === 'rider' ? <RiderLogin onDone={onDone} denied={denied} /> : <RestaurantLogin onDone={onDone} />}
    </main>
  )
}

function RiderLogin({ onDone, denied }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState(denied ? 'This login is not a delivery partner.' : '')
  const [busy, setBusy] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      await partnerSignIn(email, password)
      onDone()
    } catch (err) {
      setError(err.message === 'Invalid login credentials' ? 'Wrong email or password.' : err.message)
    }
    setBusy(false)
  }

  return (
    <form onSubmit={submit} className="mt-8 space-y-3">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-brand/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-brand">
        <ShieldCheck size={14} /> Delivery partners
      </span>
      <h1 className="text-2xl font-semibold leading-tight">Log in to start your run</h1>
      <p className="pb-2 text-sm text-muted">Only riders added by Jholzo can open this page.</p>
      <input type="email" required autoComplete="username" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
      <input type="password" required autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} className={field} />
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={busy} className={`${btnAccent} h-12`}><LogIn size={18} /> {busy ? 'Logging in...' : 'Log in'}</button>
    </form>
  )
}

function RestaurantLogin({ onDone }) {
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const clean = phone.replace(/\D/g, '').slice(-10)

  const login = async (skip) => {
    await restaurantOtpLogin(clean, code, skip)
    onDone()
  }
  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      if (!sent) {
        const res = await restaurantOtpSend(clean)
        if (res?.skip) await login(true) // no SMS on the TEST site
        else setSent(true)
      } else {
        await login(false)
      }
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }

  return (
    <form onSubmit={submit} className="mt-8 space-y-3">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-red-700">
        <Store size={14} /> Restaurants
      </span>
      <h1 className="text-2xl font-semibold leading-tight">Log in to get Jholzo orders</h1>
      <p className="pb-2 text-sm text-muted">Use the mobile number you gave Jholzo. We send an OTP to it.</p>
      <input type="tel" inputMode="numeric" required autoComplete="tel-national" placeholder="10-digit mobile number" maxLength={14}
        value={phone} disabled={sent} onChange={(e) => setPhone(e.target.value)} className={field} />
      {sent && (
        <>
          <input type="text" inputMode="numeric" required autoComplete="one-time-code" placeholder="OTP" maxLength={8} autoFocus
            value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className={`${field} text-center text-xl tracking-[.4em]`} />
          <button type="button" onClick={() => { setSent(false); setCode(''); setError('') }} className="text-sm font-medium text-muted underline">
            Change number
          </button>
        </>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={busy || clean.length !== 10 || (sent && code.length < 4)} className={`${btnAccent} h-12`}>
        <LogIn size={18} /> {busy ? 'Please wait...' : sent ? 'Log in' : 'Send OTP'}
      </button>
    </form>
  )
}
