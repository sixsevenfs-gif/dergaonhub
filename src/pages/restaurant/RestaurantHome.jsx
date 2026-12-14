import { useEffect, useRef, useState } from 'react'
import { BellRing, Check, ChefHat, ChevronDown, Clock, LogOut, Phone, RefreshCw, Store, UtensilsCrossed, X } from 'lucide-react'
import Wordmark from '../../components/Wordmark.jsx'
import { card } from '../../components/ui.js'
import { adminSignOut } from '../../lib/store.js'
import { useData } from '../../lib/useData.js'
import { useLiveCheck } from '../../lib/useLiveCheck.js'
import { rupee } from '../../lib/format.js'
import { inPartnerApp, partnerAppTook } from '../../lib/partnerApp.js'
import {
  dishLine, minutesLeft, restaurantAccept, restaurantHome, restaurantMenu, restaurantOrders, restaurantReady,
  restaurantReject, restaurantSetDish, restaurantSetOpen, timeText,
} from '../../lib/restaurant.js'
import { DEMO_MODE } from '../../config.js'

// The restaurant's page (update 115), inside the Jholzo Partner app or any browser: its orders once the customer is
// confirmed (Accept with a ready time / Can't make it / Food ready), its dishes on / off, and Shop open / closed.
// It never shows the customer's name, phone, address or price: only dishes, the note and the restaurant's own bill.
const MINUTES = [10, 15, 20, 30, 45]
const REASONS = ['A dish is finished', 'Shop is closing', 'Too busy right now', 'Gas / power problem']
const PAY = { pickup: 'The rider pays you at pickup', daily: 'Jholzo pays you every day', weekly: 'Jholzo pays you every week' }

export default function RestaurantHome({ session }) {
  const { data: home, error: homeError, reload: reloadHome } = useData(restaurantHome)
  const { data: orders, error, reload } = useData(restaurantOrders)
  const [tab, setTab] = useState('orders')
  const refresh = () => {
    reload()
    reloadHome()
  }
  // New orders show within seconds (the Partner app also rings by itself).
  useLiveCheck(
    () => restaurantOrders().then((l) => l.map((o) => `${o.id}:${o.status}:${o.restaurant_status}:${o.rider_name}`).join('|')),
    refresh, { every: 8000, fullEvery: 2 * 60000 },
  )
  const list = orders ?? []
  const fresh = list.filter((o) => o.restaurant_status === '' && ['placed', 'confirmed'].includes(o.status))
  useBeep(fresh.length > 0 && !inPartnerApp())

  return (
    <main className="mx-auto min-h-screen max-w-md px-4 pb-16 pt-4 font-ui">
      <header className="flex h-12 items-center justify-between">
        <Wordmark />
        <div className="flex items-center gap-1">
          <span className="rounded-md bg-red-600 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-white">Restaurant</span>
          <button type="button" aria-label="Refresh" onClick={refresh} className="flex h-11 w-10 items-center justify-center text-muted active:rotate-180 active:transition-transform"><RefreshCw size={18} /></button>
          {!DEMO_MODE && (
            <button type="button" aria-label="Log out" onClick={() => window.confirm('Log out? This phone stops ringing for orders.') && adminSignOut()} className="flex h-11 w-10 items-center justify-center text-muted"><LogOut size={20} /></button>
          )}
        </div>
      </header>

      {homeError && <p className="mt-3 rounded-xl bg-red-500/10 p-3 text-sm text-red-700">{homeError.message}</p>}
      {home && <ShopCard home={home} onChange={reloadHome} />}

      <nav className="sticky top-0 z-20 -mx-4 mt-3 bg-[var(--color-page,#f6f7f5)]/95 px-4 py-2 backdrop-blur" role="tablist">
        <div className="grid grid-cols-2 gap-1 rounded-2xl bg-mint p-1">
          {[['orders', 'Orders', ChefHat, fresh.length], ['dishes', 'Dishes', UtensilsCrossed, 0]].map(([k, label, Icon, n]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={`relative flex h-12 items-center justify-center gap-2 rounded-xl text-[15px] font-bold transition-all ${tab === k ? 'bg-red-600 text-white shadow' : 'text-ink/70'}`}>
              <Icon size={18} /> {label}
              {n > 0 && <span className={`min-w-6 rounded-full px-1.5 text-center text-xs font-black leading-6 ${tab === k ? 'bg-white text-ink' : 'bg-red-600 text-white'}`}>{n}</span>}
            </button>
          ))}
        </div>
      </nav>

      {tab === 'orders'
        ? <Orders list={list} error={error} home={home} onChange={refresh} />
        : <Dishes />}
      {session?.email && !DEMO_MODE && <p className="mt-8 text-center text-xs text-muted">Logged in as restaurant · {home?.name ?? ''}</p>}
    </main>
  )
}

// A soft beep every few seconds while an order waits, for a restaurant using the page in a browser.
function useBeep(on) {
  const ctx = useRef(null)
  useEffect(() => {
    if (!on) return undefined
    const beep = () => {
      try {
        ctx.current ??= new (window.AudioContext || window.webkitAudioContext)()
        const c = ctx.current
        const o = c.createOscillator()
        const g = c.createGain()
        o.frequency.value = 880
        g.gain.setValueAtTime(0.25, c.currentTime)
        g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.6)
        o.connect(g).connect(c.destination)
        o.start()
        o.stop(c.currentTime + 0.6)
      } catch { /* no sound on this browser */ }
    }
    beep()
    const t = setInterval(beep, 4000)
    return () => clearInterval(t)
  }, [on])
}

function ShopCard({ home, onChange }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const toggle = async () => {
    const open = !home.open
    if (!open && !window.confirm('Close the shop for now? Customers won\'t see your restaurant until you open it again.')) return
    setBusy(true)
    setError('')
    try {
      await restaurantSetOpen(open)
      onChange()
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }
  const ownerPaused = !home.open && !home.closed_by_restaurant
  return (
    <section className={`${card} mt-3 p-4`}>
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-red-600/10 text-red-700"><Store size={22} /></span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-bold leading-tight">{home.name}</h1>
          <p className={`text-sm font-semibold ${home.open ? 'text-emerald-700' : 'text-red-700'}`}>
            {home.open ? 'Open · getting orders' : ownerPaused ? 'Paused by Jholzo' : 'Closed for now'}
          </p>
        </div>
        <button type="button" disabled={busy || ownerPaused} onClick={toggle} aria-pressed={home.open}
          className={`relative h-8 w-14 shrink-0 rounded-full transition-colors disabled:opacity-40 ${home.open ? 'bg-emerald-600' : 'bg-neutral-300'}`}>
          <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${home.open ? 'left-7' : 'left-1'}`} />
          <span className="sr-only">{home.open ? 'Close the shop' : 'Open the shop'}</span>
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      <div className="mt-3 grid grid-cols-2 gap-2 text-center">
        <div className="rounded-xl bg-mint/60 p-2.5">
          <p className="text-xs font-medium text-muted">Today</p>
          <p className="text-lg font-black">{rupee(home.today_money)}</p>
          <p className="text-xs text-muted">{home.today_orders} delivered</p>
        </div>
        <div className="rounded-xl bg-mint/60 p-2.5">
          <p className="text-xs font-medium text-muted">Last 7 days</p>
          <p className="text-lg font-black">{rupee(home.week_money)}</p>
          <p className="text-xs text-muted">{home.week_orders} delivered</p>
        </div>
      </div>
      {PAY[home.pay_when] && <p className="mt-2 text-center text-xs text-muted">{PAY[home.pay_when]}</p>}
    </section>
  )
}

function Orders({ list, error, home, onChange }) {
  const [showDone, setShowDone] = useState(false)
  if (error) return <p className="mt-4 rounded-xl bg-red-500/10 p-3 text-sm text-red-700">{error.message}</p>
  const open = (o) => ['placed', 'confirmed'].includes(o.status)
  const groups = [
    ['New orders', list.filter((o) => open(o) && o.restaurant_status === '')],
    ['Preparing', list.filter((o) => open(o) && o.restaurant_status === 'accepted')],
    ['Ready · rider coming', list.filter((o) => open(o) && o.restaurant_status === 'ready')],
    ['You said you can\'t make it', list.filter((o) => open(o) && o.restaurant_status === 'rejected')],
  ].filter(([, l]) => l.length)
  const done = list.filter((o) => !open(o))
  return (
    <div className="mt-2 space-y-4">
      {!groups.length && (
        <div className={`${card} p-6 text-center`}>
          <BellRing size={28} className="mx-auto text-muted" />
          <p className="mt-2 font-semibold">No orders right now</p>
          <p className="mt-1 text-sm text-muted">When a customer orders and confirms, this phone rings. Keep the Partner app logged in.</p>
        </div>
      )}
      {groups.map(([title, l]) => (
        <section key={title}>
          <h2 className="mb-2 px-1 text-sm font-bold uppercase tracking-wider text-muted">{title} · {l.length}</h2>
          <div className="space-y-3">{l.map((o) => <OrderCard key={o.id} o={o} prep={home?.prep_minutes ?? 20} onChange={onChange} />)}</div>
        </section>
      ))}
      {done.length > 0 && (
        <section>
          <button type="button" onClick={() => setShowDone((v) => !v)} className="flex h-11 w-full items-center gap-2 px-1 text-sm font-bold uppercase tracking-wider text-muted">
            Picked up and earlier · {done.length} <ChevronDown size={16} className={showDone ? 'rotate-180' : ''} />
          </button>
          {showDone && (
            <div className="space-y-2">
              {done.map((o) => (
                <div key={o.id} className={`${card} flex items-start gap-3 p-3 text-sm`}>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">#{o.no} · {timeText(o.created_at)}</p>
                    <p className="text-muted">{o.items.map(dishLine).join(', ')}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-bold">{rupee(o.bill)}</p>
                    <p className={`text-xs font-semibold ${o.status === 'cancelled' ? 'text-red-700' : 'text-emerald-700'}`}>
                      {o.status === 'cancelled' ? 'Cancelled' : o.status === 'delivered' ? 'Delivered' : 'Picked up'}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  )
}

function OrderCard({ o, prep, onChange }) {
  const [minutes, setMinutes] = useState(MINUTES.includes(prep) ? prep : 20)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [rejecting, setRejecting] = useState(false)
  const run = async (what, fn) => {
    setBusy(what)
    setError('')
    try {
      await fn()
      onChange()
    } catch (err) {
      setError(err.message)
    }
    setBusy('')
  }
  const isNew = o.restaurant_status === ''
  const extra = Number(o.bill) - Number(o.menu_total) - Number(o.packing_fee || 0)
  return (
    <article className={`${card} overflow-hidden ${isNew ? 'border-red-300 ring-2 ring-red-500/30' : ''}`}>
      <div className={`flex items-center justify-between px-4 py-2.5 ${isNew ? 'bg-red-600 text-white' : 'bg-mint/60'}`}>
        <span className="font-bold">#{o.no}</span>
        <span className="text-sm font-medium">{isNew ? 'New order · ' : ''}{timeText(o.created_at)}</span>
      </div>
      <div className="p-4">
        <ul className="space-y-1.5">
          {o.items.map((i, k) => (
            <li key={k} className="flex items-start gap-2 text-[17px] leading-snug">
              <span className={`mt-1.5 h-3 w-3 shrink-0 rounded-sm border-2 ${i.diet === 'veg' ? 'border-emerald-600' : i.diet ? 'border-red-600' : 'border-neutral-300'}`} />
              <span className="flex-1"><b className="text-xl">{i.qty} ×</b> {i.name}{i.variant ? <span className="text-muted"> ({i.variant})</span> : null}</span>
            </li>
          ))}
        </ul>
        {o.note && <p className="mt-3 rounded-xl bg-amber-100 px-3 py-2 text-sm font-semibold text-amber-900">Note: {o.note}</p>}
        <div className="mt-3 flex items-baseline justify-between border-t border-line pt-3">
          <span className="min-w-0 text-sm text-muted">
            <span className="block font-semibold text-ink">Your bill</span>
            {(Number(o.packing_fee) > 0 || extra > 0) && (
              <span className="block text-xs">menu {rupee(o.menu_total)}{Number(o.packing_fee) > 0 ? ` + packing ${rupee(o.packing_fee)}` : ''}{extra > 0 ? ' + GST' : ''}</span>
            )}
          </span>
          <span className="text-xl font-black">{rupee(o.bill)}</span>
        </div>

        {o.restaurant_status === 'accepted' && (
          <p className="mt-3 flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">
            <Clock size={16} /> Ready by {timeText(o.ready_by)} · {minutesLeft(o.ready_by)}
          </p>
        )}
        {o.restaurant_status === 'ready' && (
          <p className="mt-3 flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">
            <Check size={16} /> Food ready at {timeText(o.ready_at)} · give it to the rider
          </p>
        )}
        {o.restaurant_status === 'rejected' && (
          <p className="mt-3 rounded-xl bg-neutral-100 px-3 py-2 text-sm text-neutral-700">
            Jholzo will call the customer. Don't cook this order.{o.restaurant_note ? ` (${o.restaurant_note})` : ''}
          </p>
        )}
        {o.rider_name && (
          <div className="mt-3 flex items-center justify-between gap-2 text-sm">
            <span className="text-muted">Rider: <b className="text-ink">{o.rider_name}</b></span>
            {o.rider_phone && <a href={`tel:${o.rider_phone}`} className="flex h-10 items-center gap-1.5 rounded-xl border border-line px-3 font-semibold"><Phone size={15} /> Call</a>}
          </div>
        )}

        {isNew && !rejecting && (
          <>
            <p className="mt-4 text-sm font-semibold">Food ready in</p>
            <div className="mt-1.5 grid grid-cols-5 gap-1.5">
              {MINUTES.map((m) => (
                <button key={m} type="button" onClick={() => setMinutes(m)}
                  className={`h-11 rounded-xl text-sm font-bold ${minutes === m ? 'bg-ink text-white' : 'border border-line bg-white'}`}>{m} min</button>
              ))}
            </div>
            <button type="button" disabled={!!busy} onClick={() => run('accept', async () => { await restaurantAccept(o.id, minutes); partnerAppTook(o.id) })}
              className="mt-3 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 text-lg font-bold text-white shadow active:scale-[.99] disabled:opacity-50">
              <Check size={22} /> {busy === 'accept' ? 'Accepting...' : `Accept · ready in ${minutes} min`}
            </button>
            <button type="button" disabled={!!busy} onClick={() => setRejecting(true)} className="mt-2 flex h-11 w-full items-center justify-center gap-1.5 text-sm font-semibold text-red-700">
              <X size={16} /> Can't make it
            </button>
          </>
        )}
        {isNew && rejecting && (
          <div className="mt-4 space-y-2">
            <p className="text-sm font-semibold">Why can't you make it?</p>
            {REASONS.map((r) => (
              <button key={r} type="button" disabled={!!busy} onClick={() => run('reject', async () => { await restaurantReject(o.id, r); partnerAppTook(o.id) })}
                className="flex h-12 w-full items-center rounded-xl border border-line bg-white px-4 text-left font-medium disabled:opacity-50">{r}</button>
            ))}
            <button type="button" onClick={() => setRejecting(false)} className="h-10 w-full text-sm font-semibold text-muted">Back</button>
          </div>
        )}
        {o.restaurant_status === 'accepted' && (
          <button type="button" disabled={!!busy} onClick={() => run('ready', () => restaurantReady(o.id))}
            className="mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-brand text-lg font-bold text-white shadow active:scale-[.99] disabled:opacity-50">
            <ChefHat size={22} /> {busy === 'ready' ? 'Saving...' : 'Food ready'}
          </button>
        )}
        {error && <p className="mt-2 rounded-xl bg-red-500/10 p-2.5 text-sm text-red-700">{error}</p>}
      </div>
    </article>
  )
}

function Dishes() {
  const { data: menu, error, reload } = useData(restaurantMenu)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  if (error) return <p className="mt-4 rounded-xl bg-red-500/10 p-3 text-sm text-red-700">{error.message}</p>
  if (!menu) return null
  const flip = async (d) => {
    setBusy(d.id)
    setErr('')
    try {
      await restaurantSetDish(d.id, !d.available)
      reload()
    } catch (e) {
      setErr(e.message)
    }
    setBusy('')
  }
  const sections = [...new Set(menu.map((d) => d.section || 'Dishes'))]
  const off = menu.filter((d) => !d.available).length
  return (
    <div className="mt-2 space-y-4">
      <p className="px-1 text-sm text-muted">
        Turn off a dish when it is finished; customers can't order it until you turn it on.{off ? ` ${off} off now.` : ''} To add a dish or change a price, call Jholzo.
      </p>
      {err && <p className="rounded-xl bg-red-500/10 p-2.5 text-sm text-red-700">{err}</p>}
      {sections.map((s) => (
        <section key={s}>
          <h2 className="mb-2 px-1 text-sm font-bold uppercase tracking-wider text-muted">{s}</h2>
          <div className={`${card} divide-y divide-line`}>
            {menu.filter((d) => (d.section || 'Dishes') === s).map((d) => (
              <div key={d.id} className="flex items-center gap-3 px-4 py-3">
                <span className={`h-3 w-3 shrink-0 rounded-sm border-2 ${d.diet === 'veg' ? 'border-emerald-600' : d.diet ? 'border-red-600' : 'border-neutral-300'}`} />
                <div className="min-w-0 flex-1">
                  <p className={`font-medium leading-tight ${d.available ? '' : 'text-muted line-through'}`}>{d.name}</p>
                  <p className="text-xs text-muted">
                    {(d.variants ?? []).length ? d.variants.map((v) => `${v.label} ${rupee(v.price)}`).join(' · ') : d.price != null ? rupee(d.price) : ''}
                  </p>
                </div>
                <button type="button" disabled={busy === d.id} onClick={() => flip(d)} aria-pressed={d.available}
                  className={`h-9 min-w-24 rounded-full px-3 text-xs font-bold disabled:opacity-50 ${d.available ? 'bg-emerald-600 text-white' : 'bg-neutral-200 text-neutral-700'}`}>
                  {d.available ? 'In stock' : 'Sold out'}
                </button>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
