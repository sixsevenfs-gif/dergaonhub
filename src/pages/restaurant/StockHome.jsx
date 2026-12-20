import { useEffect, useState } from 'react'
import { ChevronRight, LogOut, Phone, Power, Search, Store, UtensilsCrossed, X } from 'lucide-react'
import { JholzoText } from '../../components/Wordmark.jsx'
import { adminSignOut, partnerSession, restaurantOtpLogin, restaurantOtpSend } from '../../lib/store.js'
import { useData } from '../../lib/useData.js'
import { fmtTime } from '../../lib/format.js'
import { closeShop, dishPhoto, openShop, orderHours, restaurantStock, setDish, whenText } from '../../lib/restaurantStock.js'
import { DEMO_MODE } from '../../config.js'
import RestaurantHome from './RestaurantHome.jsx'

// jholzo.com/restaurant (update 141): a restaurant opens or closes its shop and says which dishes are finished, on its
// phone. There are no orders here: our rider calls the restaurant for each order.
// The look is the owner's own design (December 2026): cream page, deep green, red when closed.
const PAGE = 'mx-auto min-h-screen max-w-md px-4 pb-16 pt-5 font-ui text-[#0f2e1e]'
const CARD = 'rounded-3xl border border-[#efe3d3] bg-[#fffcf6] shadow-[0_4px_14px_rgb(90_60_20/0.08)]'
const GREY = 'text-[#5c5f58]'

export default function RestaurantPage() {
  const { data: session, error, reload } = useData(partnerSession)
  const [tryLogin, setTryLogin] = useState(() => DEMO_MODE && new URLSearchParams(window.location.search).has('login'))
  // "Add to Home screen" must open this page, not the shop. The whole page is cream, also when pulled past its end.
  useEffect(() => {
    const link = document.querySelector('link[rel="manifest"]')
    const was = link?.getAttribute('href')
    link?.setAttribute('href', '/restaurant.webmanifest')
    document.title = 'Jholzo Restaurant'
    const bg = document.body.style.background
    document.body.style.background = '#fdf3e7'
    return () => {
      if (was) link.setAttribute('href', was)
      document.body.style.background = bg
    }
  }, [])
  if (session === undefined && !error) return null
  if (tryLogin || (!DEMO_MODE && session?.role !== 'restaurant')) return <Login onDone={() => { setTryLogin(false); reload() }} problem={error?.message} />
  return <RestaurantSide session={session} />
}

/* ---------- login ---------- */

function Login({ onDone, problem }) {
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const clean = phone.replace(/\D/g, '').slice(-10)

  async function submit(e) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      if (!sent) {
        const res = await restaurantOtpSend(clean)
        if (!res?.skip) setSent(true)
        else {
          await restaurantOtpLogin(clean, '', true) // no SMS on the TEST site
          onDone()
        }
      } else {
        await restaurantOtpLogin(clean, code, false)
        onDone()
      }
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }

  const box = 'h-14 w-full rounded-2xl border border-[#e6d8c5] bg-[#fffcf6] px-4 text-lg font-semibold tracking-wide placeholder:font-normal placeholder:tracking-normal placeholder:text-[#6f7169] focus:border-[#1b5e2c] focus:outline-none'
  return (
    <main className={PAGE}>
      <JholzoText className="text-[30px]" />
      <section className="mt-4 flex items-center gap-2 overflow-hidden rounded-[28px] bg-[#21602f] py-5 pl-5 pr-3 text-white shadow-[0_10px_24px_rgb(60_40_10/0.18)]">
        <div className="min-w-0 flex-1">
          <h1 className="text-[27px] font-black leading-[1.1] max-[359px]:text-2xl">Your shop, in your hand</h1>
          <p className="mt-2 text-[15px] leading-snug text-[#fff5e6]">Open or close it, and mark dishes that are finished.</p>
        </div>
        <img src="/restaurant-art/shop-open.webp" alt="" width="460" height="384" className="w-[42%] shrink-0" />
      </section>

      <form onSubmit={submit} className={`${CARD} mt-5 space-y-4 p-5`}>
        {!sent ? (
          <>
            <div>
              <h2 className="text-xl font-black">Log in</h2>
              <p className={`mt-1 text-[15px] leading-snug ${GREY}`}>Enter the mobile number <b className="text-[#0f2e1e]">Jholzo calls you on</b>. We will send an OTP to it.</p>
            </div>
            <label className="relative block">
              <Phone size={20} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#1b5e2c]" />
              <input type="tel" inputMode="numeric" required autoComplete="tel-national" placeholder="10-digit mobile number" aria-label="Mobile number" maxLength={14}
                value={phone} onChange={(e) => setPhone(e.target.value)} className={`${box} pl-12`} />
            </label>
          </>
        ) : (
          <>
            <div>
              <h2 className="text-xl font-black">Enter the OTP</h2>
              <p className={`mt-1 text-[15px] ${GREY}`}>We sent it to <b className="tabular-nums text-[#0f2e1e]">{clean}</b>.</p>
            </div>
            <input type="text" inputMode="numeric" required autoComplete="one-time-code" placeholder="OTP" aria-label="OTP" maxLength={8} autoFocus
              value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className={`${box} text-center text-2xl tracking-[.4em]`} />
          </>
        )}
        {(error || problem) && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error || problem}</p>}
        <button type="submit" disabled={busy || clean.length !== 10 || (sent && code.length < 4)}
          className="flex h-14 w-full items-center justify-center rounded-2xl bg-[#1b5e2c] text-lg font-black text-white active:scale-[.99] disabled:opacity-45">
          {busy ? 'Please wait…' : sent ? 'Log in' : 'Send OTP'}
        </button>
        {sent && <button type="button" onClick={() => { setSent(false); setCode(''); setError('') }} className={`h-11 w-full text-[15px] font-semibold underline ${GREY}`}>Change number</button>}
      </form>
      <p className={`mt-4 text-center text-sm ${GREY}`}>You do this only once on this phone.</p>
      <CallJholzo>Need help? Call Jholzo</CallJholzo>
    </main>
  )
}

const CallJholzo = ({ children }) => (
  <a href="tel:9101505612" className={`${CARD} mt-5 flex min-h-13 items-center justify-center gap-2 px-4 py-3 text-center text-[15px] font-bold`}><Phone size={18} className="shrink-0 text-[#1b5e2c]" /> {children}</a>
)

/* ---------- the shop ---------- */

// A logged-in restaurant: this page, or the page with orders when the owner switched "Orders in the app" on.
export function RestaurantSide({ session }) {
  const { data, error, reload, refresh } = useData(restaurantStock)
  // Fresh again when they come back to the page (the timer may have opened the shop meanwhile).
  useEffect(() => {
    const again = () => document.visibilityState === 'visible' && refresh()
    document.addEventListener('visibilitychange', again)
    const t = setInterval(again, 60_000)
    return () => { document.removeEventListener('visibilitychange', again); clearInterval(t) }
  }, [refresh])
  if (data === null || data?.app_orders) return <RestaurantHome session={session} />
  if (error) {
    return (
      <main className={PAGE}>
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-center text-sm text-red-700">{error.message}</p>
        <button type="button" onClick={reload} className="mt-4 h-13 w-full rounded-2xl bg-[#1b5e2c] font-bold text-white">Try again</button>
      </main>
    )
  }
  return data ? <div className="min-h-screen bg-[#fdf3e7]"><Stock data={data} reload={reload} /></div> : null
}

const CLOSE_FOR = [
  ['hour', 'hour', 'For 1 hour', 'Reopens automatically after 1 hour.'],
  ['today', 'today', 'For today', 'Reopens automatically tomorrow.'],
  ['', 'until', 'Until I reopen', 'Stays closed until you open it.'],
]

// The small pictures of the sheets and the other shop picture, fetched as soon as the page opens, so they are there at
// once when a button is tapped, also on slow internet.
const ART = ['shop-open', 'shop-closed', 'hour', 'today', 'until', 'dish-today', 'dish-off']
const artKept = []
function loadArt() {
  if (artKept.length) return
  for (const name of ART) {
    const img = new Image()
    img.src = `/restaurant-art/${name}.webp`
    artKept.push(img)
  }
}

function Stock({ data, reload }) {
  useEffect(loadArt, [])
  const [sheet, setSheet] = useState(null)   // 'close' or a dish
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [find, setFind] = useState('')
  const [onlyOff, setOnlyOff] = useState(false)

  async function run(key, fn) {
    setSheet(null)
    setBusy(key)
    setErr('')
    try {
      await fn()
      await reload()
    } catch (e) {
      setErr(e.message)
    }
    setBusy('')
  }

  const off = data.menu.filter((d) => !d.available).length
  const q = find.trim().toLowerCase()
  const shown = data.menu.filter((d) => (!q || `${d.name} ${d.section}`.toLowerCase().includes(q)) && (!(onlyOff && off) || !d.available))
  const sections = [...new Set(shown.map((d) => d.section || 'Dishes'))]

  return (
    <main className={PAGE}>
      <header className="flex h-11 items-center justify-between">
        <JholzoText className="text-[30px]" />
        {!DEMO_MODE && (
          <button type="button" aria-label="Log out" onClick={() => window.confirm('Log out from this phone? You will need an OTP to log in again.') && adminSignOut()} className={`flex h-11 w-11 items-center justify-center ${GREY}`}><LogOut size={20} /></button>
        )}
      </header>

      <ShopCard data={data} busy={busy} onClose={() => setSheet('close')} onOpen={() => run('shop', openShop)} />
      {err && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">{err}</p>}

      <h2 className="mt-7 text-[28px] font-black leading-tight">Dishes</h2>
      <p className={`text-[15px] ${GREY}`}>Tap a dish to change its availability.</p>
      <div className="sticky top-0 z-10 -mx-4 bg-[#fdf3e7] px-4 py-2.5">
        <label className="relative block">
          <Search size={20} className={`absolute left-4 top-1/2 -translate-y-1/2 ${GREY}`} />
          <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a dish" aria-label="Find a dish"
            className="h-13 w-full rounded-2xl border border-[#efe3d3] bg-[#fffcf6] pl-12 pr-3 text-base shadow-[0_2px_8px_rgb(90_60_20/0.06)] placeholder:text-[#6f7169] focus:border-[#1b5e2c] focus:outline-none" />
        </label>
        {off > 0 && (
          <div className="mt-2.5 grid grid-cols-2 gap-1 rounded-[20px] border border-[#efe3d3] bg-[#fffcf6] p-1 shadow-[0_2px_8px_rgb(90_60_20/0.06)]">
            {[[false, `All ${data.menu.length}`], [true, `Finished ${off}`]].map(([k, l]) => (
              <button key={String(k)} type="button" aria-pressed={onlyOff === k} onClick={() => setOnlyOff(k)} className={`h-11 rounded-2xl text-base font-bold ${onlyOff === k ? 'bg-[#1b5e2c] text-white' : ''}`}>{l}</button>
            ))}
          </div>
        )}
      </div>

      <div className="mt-1 space-y-5">
        {sections.map((s) => (
          <section key={s}>
            <h3 className="mb-2 text-lg font-black">{s}</h3>
            <ul className={`${CARD} divide-y divide-[#efe3d3] px-2`}>
              {shown.filter((d) => (d.section || 'Dishes') === s).map((d) => (
                <li key={d.id}>
                  <button type="button" disabled={!!busy} onClick={() => (d.available ? setSheet(d) : run(d.id, () => setDish(d.id, true)))}
                    aria-label={`${d.name}, ${d.available ? 'in stock, tap when finished' : 'finished, tap to put in stock'}`}
                    className="flex w-full items-center gap-3 py-2.5 text-left active:opacity-70 max-[359px]:gap-2">
                    <DishPhoto dish={d} className="h-[58px] w-[78px] rounded-2xl max-[359px]:h-12 max-[359px]:w-12" />
                    <span className={`h-3.5 w-3.5 shrink-0 rounded border-[2.5px] ${d.diet === 'veg' ? 'border-[#0f8a4b]' : d.diet ? 'border-[#dc1f1f]' : 'border-neutral-400'}`} />
                    <span className="min-w-0 flex-1">
                      <span className={`block text-base font-bold leading-tight [overflow-wrap:anywhere] ${d.available ? '' : GREY}`}>{d.name}</span>
                      {(!d.available || d.days) && (
                        <span className={`mt-0.5 block text-[13px] leading-snug ${GREY}`}>{!d.available ? (d.again_at ? `Back ${whenText(d.again_at)}` : 'Off until you tap') : d.days}</span>
                      )}
                    </span>
                    <span className={`shrink-0 rounded-full px-3 py-2 text-[13px] font-bold ${d.available ? 'bg-[#c9f2d8] text-[#0b5a30]' : 'bg-[#d91414] text-white'}`}>{busy === d.id ? 'Saving…' : d.available ? 'In stock' : 'Finished'}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {!shown.length && <p className={`${CARD} p-5 text-center text-[15px] ${GREY}`}>{data.menu.length ? 'No dish with this name.' : 'Your menu is not added yet. Call Jholzo.'}</p>}
      </div>

      <CallJholzo>New dish or price change? Call Jholzo</CallJholzo>

      {sheet === 'close' && (
        <Sheet title="Taking a break?" text="Choose how long to close your shop." onClose={() => setSheet(null)}>
          {CLOSE_FOR.map(([how, art, l, hint]) => <Choice key={art} art={art} label={l} hint={hint} onClick={() => run('shop', () => closeShop(how))} />)}
        </Sheet>
      )}
      {sheet && sheet !== 'close' && (
        <Sheet title={sheet.name} text="How long is it unavailable?" photo={<DishPhoto dish={sheet} className="h-[68px] w-[68px] rounded-2xl" />} onClose={() => setSheet(null)}>
          <Choice art="dish-today" label="Finished for today" hint="Back automatically tomorrow morning." onClick={() => run(sheet.id, () => setDish(sheet.id, false, true))} />
          <Choice art="dish-off" label="Until I mark it available" hint="Stays unavailable until you turn it on." onClick={() => run(sheet.id, () => setDish(sheet.id, false, false))} />
        </Sheet>
      )}
    </main>
  )
}

function ShopCard({ data, busy, onClose, onOpen }) {
  const ownerPaused = !data.open && !data.closed_by_restaurant
  const hours = orderHours(data)
  return (
    <section className={`mt-3 rounded-[28px] p-5 text-white shadow-[0_10px_24px_rgb(60_40_10/0.18)] ${data.open ? 'bg-[#21602f]' : 'bg-[#a81b19]'}`}>
      <p className="flex items-center gap-2 text-base font-bold text-[#fff5e6]"><Store size={20} className="shrink-0" /> <span className="truncate">{data.name}</span></p>
      <div className="mt-2 flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <h1 className="text-[29px] font-black leading-[1.08] max-[359px]:text-2xl">{data.open ? 'Your shop is open!' : 'Your shop is closed'}</h1>
          {data.open && <p className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-[#b5e8bd] px-3 py-1 text-sm font-black text-[#14532d]"><span className="h-2.5 w-2.5 rounded-full bg-[#1f9d3f]" /> OPEN</p>}
          <p className="mt-2 text-[15px] leading-snug text-[#fff5e6]">
            {data.open
              ? <>{hours ? `Accepting orders from ${fmtTime(hours[0])} to ${fmtTime(hours[1])}.` : 'Accepting orders.'}{data.closed_on ? ` Closed on ${data.closed_on}.` : ''}</>
              : ownerPaused ? 'Jholzo has paused your restaurant. Please call us.'
                : data.closed_until ? <>Reopens automatically <b>{whenText(data.closed_until)}</b>.</> : 'Customers see "Closed today" until you open it.'}
          </p>
        </div>
        <img src={`/restaurant-art/shop-${data.open ? 'open' : 'closed'}.webp`} alt="" width="460" height="384" className="w-[38%] shrink-0" />
      </div>
      {!ownerPaused && (
        <button type="button" disabled={!!busy} onClick={data.open ? onClose : onOpen}
          className={`mt-4 flex h-[60px] w-full items-center justify-center gap-2.5 rounded-[22px] bg-[#fff5e6] text-xl font-black active:scale-[.99] disabled:opacity-70 ${data.open ? 'text-[#b80000]' : 'text-[#0b6b1f]'}`}>
          <Power size={24} strokeWidth={2.6} /> {busy === 'shop' ? 'Saving…' : data.open ? 'Close shop' : 'Open shop now'}
        </button>
      )}
      {!data.open && !ownerPaused && <button type="button" disabled={!!busy} onClick={onClose} className="mt-2 h-11 w-full text-base font-bold text-[#fff5e6] underline underline-offset-4">{data.closed_until ? 'Change reopening time' : 'Set a reopening time'}</button>}
    </section>
  )
}

// The real photo customers see; a plain plate when the dish has none or it can't load.
function DishPhoto({ dish, className }) {
  const [bad, setBad] = useState(false)
  const src = dishPhoto(dish.photo)
  if (!src || bad) return <span className={`flex shrink-0 items-center justify-center bg-[#f3e8d8] text-[#a08b6d] ${className}`}><UtensilsCrossed size={22} /></span>
  return <img src={src} alt="" loading="lazy" decoding="async" onError={() => setBad(true)} className={`shrink-0 bg-[#f3e8d8] object-cover ${dish.available ? '' : 'opacity-60 grayscale'} ${className}`} />
}

function Choice({ art, label, hint, onClick }) {
  return (
    <button type="button" onClick={onClick} className={`${CARD} flex w-full items-center gap-3.5 p-3.5 text-left active:bg-[#f6ecdd]`}>
      <img src={`/restaurant-art/${art}.webp`} alt="" width="176" height="164" className="h-[54px] w-[58px] shrink-0 rounded-2xl" />
      <span className="min-w-0 flex-1"><span className="block text-lg font-black leading-tight">{label}</span><span className={`mt-0.5 block text-sm leading-snug ${GREY}`}>{hint}</span></span>
      <ChevronRight size={22} strokeWidth={2.6} className="shrink-0 text-[#14532d]" />
    </button>
  )
}

function Sheet({ title, text, photo, onClose, children }) {
  useEffect(() => {
    const key = (e) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', key)
    const was = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = was }
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} className="max-h-[92vh] w-full max-w-md space-y-3 overflow-y-auto rounded-t-[32px] bg-[#fdf3e7] p-5 pb-8 text-[#0f2e1e]">
        <div className="flex items-center gap-3 pb-1">
          {photo}
          <div className="min-w-0 flex-1">
            <h2 className="text-2xl font-black leading-tight text-[#12452a]">{title}</h2>
            <p className={`text-[15px] ${GREY}`}>{text}</p>
          </div>
          <button type="button" aria-label="Cancel" onClick={onClose} className="flex h-12 w-12 shrink-0 items-center justify-center self-start rounded-full bg-[#e6ecd8]"><X size={22} strokeWidth={2.6} /></button>
        </div>
        {children}
      </div>
    </div>
  )
}
