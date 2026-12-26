import { useEffect, useState } from 'react'
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeft, BellRing, ClipboardList, House, IndianRupee, LayoutGrid, Package, Store, Sun, Volume2, WifiOff } from 'lucide-react'
import { ordersCheck } from '../../lib/store.js'
import { foodNewCount } from '../../lib/foodAdmin.js'
import { openFullAdmin } from '../../lib/adminMode.js'
import { lockedPage, setPhoneView } from '../../lib/manager.js'
import { managerSeen } from '../../lib/managerBook.js'
import { setPanelRequests } from '../../lib/quickFetch.js'
import { useData } from '../../lib/useData.js'
import { useLiveCheck } from '../../lib/useLiveCheck.js'
import { useAutoRefresh } from '../../lib/useAutoRefresh.js'
import { rupee } from '../../lib/format.js'
import { DEMO_MODE } from '../../config.js'
import { ManageContext } from './context.js'
import { liveOrders } from './liveOrders.js'
import { useAwake, useRing } from './useRing.js'
import ManageHome from './Home.jsx'
import Board from './Board.jsx'
import Shops from './Shops.jsx'
import More, { PAGE_NAMES } from './More.jsx'
import Guide from './Guide.jsx'
import Products from './Products.jsx'
import BookTabs from './BookTabs.jsx'
import History from './History.jsx'
import ManageSettings from './Settings.jsx'
import Locked from './Locked.jsx'
import Toast from './Toast.jsx'

// The Admin made for a phone (update 149, jholzo.com/manage): a manager always gets it, the owner by opening /manage.
// Six buttons at the bottom; the panel's own pages for the daily work, and the other Admin pages behind More. The owner
// sees exactly what the manager sees, locks too, with a line on top that leads back to their own Admin.
const OWN = {
  '/admin': [ManageHome, ''],
  '/admin/board': [Board, 'Orders'],
  '/admin/shops': [Shops, 'Restaurants'],
  '/admin/products': [Products, 'Grocery products'],
  // Hisaab: the owner's own pages (pages/admin/books) with the manager's book (update 152).
  '/admin/hisaab': [() => <Navigate to="/admin/books" replace />, 'Hisaab'],
  '/admin/history': [History, 'Order history'],
  '/admin/notes': [() => <Navigate to="/admin/books/notes" replace />, 'Hisaab'],
  '/admin/settings': [ManageSettings, 'Settings'],
  '/admin/more': [More, 'More'],
  '/admin/guide': [Guide, 'How to run Jholzo'],
}
const TABS = [
  ['/admin', 'Home', House],
  ['/admin/board', 'Orders', ClipboardList],
  ['/admin/shops', 'Food', Store],
  ['/admin/products', 'Grocery', Package],
  ['/admin/books', 'Hisaab', IndianRupee],
  ['/admin/more', 'More', LayoutGrid],
]
const tabOf = (p) => (p === '/admin' ? '/admin'
  : p === '/admin/board' || p === '/admin/history' || /^\/admin\/(food\/)?orders\/./.test(p) ? '/admin/board'
  : p === '/admin/shops' || /^\/admin\/food\/restaurants\/./.test(p) ? '/admin/shops'
  : p.startsWith('/admin/products') ? '/admin/products' : p.startsWith('/admin/books') ? '/admin/books' : '/admin/more')

function useOnline() {
  const [on, setOn] = useState(() => navigator.onLine !== false)
  useEffect(() => {
    const see = () => setOn(navigator.onLine !== false)
    window.addEventListener('online', see)
    window.addEventListener('offline', see)
    return () => { window.removeEventListener('online', see); window.removeEventListener('offline', see) }
  }, [])
  return on
}

export default function ManageShell({ manager }) {
  openFullAdmin()   // no page is left out here (lib/adminMode.js)
  setPanelRequests(true)
  const { pathname: raw } = useLocation()
  const pathname = raw.replace(/\/+$/, '') || '/'
  const navigate = useNavigate()
  const { data: orders, error, refresh, reload } = useData(liveOrders)
  // Grocery: a tiny check first. Food: how many wait, plus the whole list every 30 seconds for the riders' steps.
  useLiveCheck(async () => `${await ordersCheck()}|${await foodNewCount()}`, refresh, { every: 10_000, fullEvery: 30_000 })
  useAutoRefresh(refresh, 60_000)
  const ring = useRing(orders)
  const awake = useAwake()
  const [tested, setTested] = useState(false)
  const waiting = (orders ?? []).filter((o) => o.group === 'todo').length
  const inBooks = pathname === '/admin/books' || pathname.startsWith('/admin/books/')
  // Nothing of what is locked for a manager (the database refuses it too).
  const [Page, title] = lockedPage(pathname) ? [Locked, 'Locked'] : OWN[pathname] ?? [null, inBooks ? 'Hisaab' : PAGE_NAMES[pathname] ?? '']
  const online = useOnline()
  const tab = tabOf(pathname)

  useEffect(() => { window.scrollTo(0, 0) }, [pathname])
  // For the owner's Admin → Manager: when the panel was open.
  useEffect(() => {
    if (!manager) return undefined
    const see = () => document.visibilityState === 'visible' && managerSeen()
    see()
    const t = setInterval(see, 60_000)
    document.addEventListener('visibilitychange', see)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', see) }
  }, [manager])
  // "Add to Home screen" opens this panel, and the browser tab says how many orders wait.
  useEffect(() => {
    const link = document.querySelector('link[rel="manifest"]')
    const was = link?.getAttribute('href')
    link?.setAttribute('href', '/manage.webmanifest')
    return () => { if (was) link.setAttribute('href', was) }
  }, [])
  useEffect(() => { document.title = waiting ? `(${waiting}) Jholzo Manager` : 'Jholzo Manager' }, [waiting])

  return (
    <ManageContext.Provider value={{ orders, error, refresh: reload }}>
      {/* touch-action: a tap counts at once, the phone does not wait for a second one. */}
      <div className="tsl min-h-screen font-ui text-[#14201a]" style={{ background: '#eef2ee', touchAction: 'manipulation' }}>
        <header className="sticky top-0 z-30 bg-[#14492a] pt-[env(safe-area-inset-top)] text-white">
          {!manager && <div className="bg-[#ffd34d] text-[#14201a]"><div className="mx-auto flex max-w-xl items-center justify-between gap-3 px-4"><span className="text-[14px] font-semibold">You are in the manager's panel</span><button type="button" onClick={() => { setPhoneView(false); navigate('/admintc/manager') }} className="min-h-11 shrink-0 text-[14px] font-bold underline underline-offset-2">Back to my Admin</button></div></div>}
          <div className="mx-auto flex h-15 max-w-xl items-center gap-2 px-3">
            {TABS.some(([to]) => to === pathname) || inBooks
              ? <h1 className="pl-1 text-[20px] font-bold">{title || PAGE_NAMES[pathname] || 'Jholzo Manager'}</h1>
              : <><button type="button" onClick={() => ((window.history.state?.idx ?? 0) > 0 ? navigate(-1) : navigate(tab))} aria-label="Back" className="grid size-11 place-items-center rounded-full active:bg-white/15"><ArrowLeft size={23} /></button>
                {title && <h1 className="min-w-0 truncate text-[19px] font-bold">{title}</h1>}</>}
            <span className="flex-1" />
            {awake.can && (
              <button type="button" onClick={() => awake.setOn(!awake.on)} aria-pressed={awake.on} aria-label={awake.on ? 'Screen stays on. Tap to let it sleep' : 'Keep the screen on'}
                className={`grid size-11 place-items-center rounded-full ${awake.on ? 'bg-[#ffd34d] text-[#14201a]' : 'bg-white/15'}`}><Sun size={20} /></button>
            )}
            <button type="button" onClick={() => { ring.test(); setTested(true); setTimeout(() => setTested(false), 1500) }} aria-label="Try the order sound" className={`grid size-11 place-items-center rounded-full ${tested ? 'bg-[#ffd34d] text-[#14201a]' : 'bg-white/15'}`}><Volume2 size={20} /></button>
          </div>
          {!online && <p role="status" className="flex items-center justify-center gap-2 bg-[#ffd34d] px-4 py-2 text-[14px] font-semibold text-[#14201a]"><WifiOff size={16} /> No internet. New orders can't come in.</p>}
          {/* Over the page, so nothing moves under a finger that is about to tap. */}
          {ring.fresh.length > 0 && (
            <div role="alert" className="absolute inset-x-0 top-full bg-[#d0211c] shadow-lg">
              <div className="mx-auto flex max-w-xl items-center gap-3 px-4 py-3">
                <BellRing size={24} className="shrink-0 animate-pulse" />
                <span className="min-w-0 flex-1"><span className="block text-[17px] font-bold leading-tight">{ring.fresh.length > 1 ? `${ring.fresh.length} new orders` : `New order ${ring.fresh[0].no}`}</span>
                  <span className="block truncate text-[14px]">{ring.fresh.at(-1).from} · {rupee(ring.fresh.at(-1).total)}{ring.blocked ? ' · tap for sound' : ''}</span></span>
                <button type="button" onClick={() => { ring.stop(); navigate('/admin/board') }} className="min-h-12 shrink-0 rounded-2xl bg-[#fff] px-5 text-[16px] font-bold text-[#a81914]">See it</button>
              </div>
            </div>
          )}
        </header>

        <main className="mx-auto max-w-xl overflow-x-clip px-4 pb-[calc(104px+env(safe-area-inset-bottom))] pt-4">
          {DEMO_MODE && pathname === '/admin' && <p className="mb-3 rounded-2xl bg-amber-100 px-4 py-2 text-[13px] text-amber-900">Example data, not real orders.</p>}
          {/* The older pages have their name on top too: once is enough. Letters under 16px in a box make an iPhone zoom in,
              and the next tap misses. */}
          <div key={pathname} className={`tsl-in ${!Page && PAGE_NAMES[pathname] && !inBooks ? '[&_h1]:hidden' : ''} ${Page ? '' : '[&_input]:text-[16px] [&_select]:text-[16px] [&_textarea]:text-[16px]'}`}>{inBooks && <BookTabs at={pathname.split('/')[3] ?? ''} />}{Page ? <Page manager={manager} /> : <Outlet />}</div>
        </main>

        <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t border-black/10 bg-[#fff] pb-[env(safe-area-inset-bottom)]">
          <div className="mx-auto grid max-w-xl grid-cols-6">
            {TABS.map(([to, label, Icon]) => {
              const on = tab === to
              return (
                <NavLink key={to} to={to} end aria-current={on ? 'page' : undefined} className={`relative flex min-h-16 flex-col items-center justify-center gap-0.5 text-[12px] font-semibold ${on ? 'text-[#1f6b3a]' : 'text-neutral-600'}`}>
                  <span className={`relative grid h-8 w-12 place-items-center rounded-full ${on ? 'bg-[#d9efe0]' : ''}`}><Icon size={22} />
                    {to === '/admin/board' && waiting > 0 && <span className="absolute -top-1 right-1 min-w-5 rounded-full bg-[#d0211c] px-1 text-center text-[12px] font-bold leading-5 text-white">{waiting}</span>}</span>
                  {label}
                </NavLink>
              )
            })}
          </div>
        </nav>
        <Toast />
      </div>
    </ManageContext.Provider>
  )
}
