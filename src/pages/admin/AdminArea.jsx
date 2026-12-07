import { useEffect, useState } from 'react'
import { pendingChangeCount, setViewerMode } from '../../lib/approvals.js'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowLeft, BarChart3, Carrot, ClipboardCheck, Bike, BookOpen, CalendarDays, Landmark, Receipt, ClipboardList, Ellipsis, HandCoins, Headset, History, House, Inbox, ListChecks, LogIn, LogOut, MessageSquareText, MessageSquareWarning, NotebookPen, Package, ScanBarcode,
  Settings, ShoppingBasket, Sparkles, ShoppingCart, SlidersHorizontal, Smartphone, TicketPercent, Store, Trash2, TrendingUp, Truck, Users, UtensilsCrossed, WalletMinimal, X, CalendarClock} from 'lucide-react'
import Wordmark from '../../components/Wordmark.jsx'
import AdminLogin from './AdminLogin.jsx'
import { adminSession, adminSignOut, adminStats, ordersCheck } from '../../lib/store.js'
import { foodNewCount } from '../../lib/foodAdmin.js'
import { supportCounts } from '../../lib/support.js'
import { useData } from '../../lib/useData.js'
import { useLiveCheck } from '../../lib/useLiveCheck.js'
import { RoleContext, VIEWER_PAGES, useRole, viewerMayOpen } from '../../lib/role.js'
import { BOOKS_ON, DEMO_MODE } from '../../config.js'
import { APP_NAV } from './appNav.js'
import { hiddenHere, isFullAdmin } from '../../lib/adminMode.js'

// The dashboard has four parts, switched at the top: Grocery (the shop), Food (restaurants), Support (every
// customer problem: help requests from the apps and the website's complaints) and App (app users,
// notifications, banners, app updates, the activity log, settings). Each part has its own pages in the menu.
const SECTIONS = [
  ['grocery', 'Grocery', ShoppingBasket, '/admin'],
  ['food', 'Food', UtensilsCrossed, '/admin/food'],
  ['support', 'Support', Headset, '/admin/support'],
  ['app', 'App', Smartphone, '/admin/app'],
  ...(BOOKS_ON ? [['books', 'Hisaab', BookOpen, '/admin/books']] : []),
]

const NAV = {
  grocery: [
    ['/admin', 'Home', null, House],
    ['/admin/orders', 'Orders', 'newOrders', ClipboardList],
    ['/admin/delivery', 'Delivery sheet', null, Truck],
    ['/admin/summary', 'Daily summary', null, BarChart3],
    ['/admin/products', 'Products', 'outOfStock', Package],
    ['/admin/deal', '₹1 deal', null, Sparkles],
    ['/admin/top-items', 'Top items', null, TrendingUp],
    ['/admin/customers', 'Customers', null, Users],
    ['/admin/carts', 'Carts', null, ShoppingCart],
    ['/admin/money', 'Jholzo Money', null, WalletMinimal],
    ['/admin/logins', 'Logins', null, LogIn],
    ['/admin/waitlist', 'Waitlist', 'waitlist', ListChecks],
    ['/admin/survey', 'Wholesale prices', null, ScanBarcode],
    ['/admin/sabzi', 'Sabzi supplier', null, Carrot],
    ['/admin/approvals', 'Approvals', 'approvals', ClipboardCheck],
    ['/admin/delete-orders', 'Delete orders', null, Trash2],
  ],
  food: [
    ['/admin/food', 'Food home', null, UtensilsCrossed],
    ['/admin/food/orders', 'Food orders', 'newFood', ClipboardList],
    ['/admin/food/restaurants', 'Restaurants', null, Store],
    ['/admin/food/payouts', 'Payouts', null, HandCoins],
    ['/admin/food/coupons', 'Coupons', null, TicketPercent],
    ['/admin/food/settings', 'Food settings', null, SlidersHorizontal],
    ['/admin/food/delete-orders', 'Delete orders', null, Trash2],
  ],
  support: [
    ['/admin/support', 'Inbox', 'supportOpen', Inbox],
    ['/admin/complaints', 'Website complaints', 'openComplaints', MessageSquareWarning],
    ['/admin/support-replies', 'Quick replies', null, MessageSquareText],
    ['/admin/support-report', 'Report', null, BarChart3],
    ['/admin/rider-issues', 'Rider issues', null, Bike],
  ],
  books: [
    ['/admin/books', 'Home', null, BookOpen],
    ['/admin/books/day', 'Day book', null, CalendarDays],
    ['/admin/books/expenses', 'Expenses', null, Receipt],
    ['/admin/books/balance', 'Balance', null, Landmark],
    ['/admin/books/people', 'People', null, Users],
    ['/admin/books/notes', 'Notes', null, NotebookPen],
    ['/admin/books/deliveries', 'Deliveries', null, Bike],
    ['/admin/books/bills', 'Bills', null, CalendarClock],
  ],
  app: [
    ...APP_NAV,
    ['/admin/activity', 'Activity log', null, History],
    ['/admin/settings', 'Settings', null, Settings],
  ],
}
// Phone: these sit in the bottom bar of each part, the rest open from "More".
const BOTTOM = {
  grocery: ['/admin', '/admin/orders', '/admin/delivery', '/admin/products'],
  food: ['/admin/food', '/admin/food/orders', '/admin/food/restaurants', '/admin/food/payouts'],
  support: ['/admin/support', '/admin/complaints', '/admin/support-replies', '/admin/support-report'],
  app: NAV.app.slice(0, 4).map(([to]) => to),
  books: ['/admin/books', '/admin/books/day', '/admin/books/expenses', '/admin/books/balance'],
}
// Settings hold the UPI and bank details, fees and the team; delete wipes orders; payouts and food fees are
// money; the App part sends to every customer. The owner only.
const OWNER_ONLY = ['/admin/settings', '/admin/deal', '/admin/activity', '/admin/delete-orders', '/admin/food/delete-orders', '/admin/survey', '/admin/sabzi', '/admin/approvals', '/admin/food/payouts', '/admin/food/settings', '/admin/support-report', ...APP_NAV.map(([to]) => to), ...NAV.books.map(([to]) => to)]

function sectionOf(pathname) {
  if (pathname.startsWith('/admin/food')) return 'food'
  if (pathname.startsWith('/admin/books')) return 'books'
  if (pathname.startsWith('/admin/support') || pathname === '/admin/complaints') return 'support'
  if (pathname.startsWith('/admin/app') || pathname.startsWith('/admin/settings') || pathname.startsWith('/admin/activity')) return 'app'
  return 'grocery'
}

// The owner's dashboard, and the executive's (order desk, update 032) without the owner-only pages and
// buttons. With the database only these logins open it (demo mode skips the login; try ?as=executive).
export default function AdminArea() {
  const { data: session, error, reload } = useData(adminSession)
  if (session === undefined && !error) return null
  if (!session?.role) return <AdminLogin onDone={reload} />
  // A Viewer's changes go to the owner for approval (update 094).
  setViewerMode(session.role === 'viewer')
  return (
    <>
      <StillOwner role={session.role} onGone={reload} />
    <RoleContext.Provider value={session.role}>
      <AdminShell email={session.email} role={session.role} />
    </RoleContext.Provider>
    </>
  )
}

// One owner login at a time (update 095): when the owner logs in on another phone or laptop, this one stops being
// the owner; checked every 30 seconds and when the tab comes back, then the login page shows.
function StillOwner({ role, onGone }) {
  useEffect(() => {
    if (role !== 'owner' || DEMO_MODE) return undefined
    const check = async () => {
      if (document.visibilityState !== 'visible') return
      const s = await adminSession().catch(() => null)
      if (s && s.role !== 'owner') {
        window.alert('You were logged out: the owner logged in on another phone or laptop.')
        onGone()
      }
    }
    const t = setInterval(check, 30_000)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', check)
    }
  }, [role, onGone])
  return null
}

// An owner-only page opened by the executive (old link, typed address).
export function OwnerOnly({ children }) {
  const { isOwner, isViewer } = useRole()
  const { pathname } = useLocation()
  if (isOwner || (isViewer && viewerMayOpen(pathname))) return children
  return <p className="rounded-2xl border border-neutral-200 bg-white p-6 text-center text-neutral-600">Only the owner can open this page.</p>
}

function AdminShell({ email, role }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { data: stats, refresh: refreshStats } = useData(adminStats)
  // The badges (new orders, open complaints) follow new orders without a page reload.
  useLiveCheck(ordersCheck, refreshStats, { fullEvery: 60_000 })
  const { data: newFood, refresh: refreshFood } = useData(foodNewCount)
  const { data: support, refresh: refreshSupport } = useData(supportCounts)
  // New food orders and help requests show on the switch from any page; checked every 20 seconds while the
  // tab is open.
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      refreshFood()
      refreshSupport()
    }, 20_000)
    return () => clearInterval(t)
  }, [refreshFood, refreshSupport])
  const { data: approvals, refresh: refreshApprovals } = useData(() => (role === 'owner' ? pendingChangeCount() : Promise.resolve(0)), [role])
  useEffect(() => {
    if (role !== 'owner') return undefined
    const t = setInterval(() => document.visibilityState === 'visible' && refreshApprovals(), 30_000)
    return () => clearInterval(t)
  }, [role, refreshApprovals])
  const counts = { ...stats, newFood: newFood ?? 0, supportOpen: support?.open ?? 0, approvals: approvals ?? 0 }
  const allowed = ([to]) => !hiddenHere(to) && (role === 'owner' || (role === 'viewer' ? VIEWER_PAGES.includes(to) : !OWNER_ONLY.includes(to)))
  const sections = SECTIONS.filter(([key]) => NAV[key].some(allowed))
  const section = sectionOf(pathname)
  const nav = NAV[section].filter(allowed)
  const sectionCount = { grocery: counts.newOrders ?? 0, food: counts.newFood, support: counts.supportOpen + (counts.openComplaints ?? 0), app: 0, books: 0 }

  return (
    <div className="min-h-screen bg-neutral-100 font-ui text-neutral-900">
      <header className="sticky top-0 z-10 border-b border-neutral-200 bg-white print:hidden">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-2 px-4">
          <Wordmark theme="light" />
          <span className="rounded bg-neutral-900 px-2 py-0.5 text-xs font-bold uppercase text-white">{role === 'executive' ? 'Executive' : 'Admin'}</span>
          {isFullAdmin() && <span className="rounded bg-violet-700 px-2 py-0.5 text-xs font-bold uppercase text-white">Full</span>}
          {stats?.paused && <span className="rounded bg-red-100 px-2 py-0.5 text-xs font-bold text-red-700">Store paused</span>}
          {role === 'owner' && (
            <Link to="/partner" className="ml-auto flex h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-neutral-700">
              <Bike size={16} /> <span className="hidden sm:inline">Rider page</span>
            </Link>
          )}
          {!DEMO_MODE && (
            <button type="button" onClick={adminSignOut} title={email} className={`${role === 'owner' ? '' : 'ml-auto'} hidden h-9 items-center gap-1.5 rounded-lg px-2 text-sm text-neutral-600 sm:flex`}>
              <LogOut size={16} /> Log out
            </button>
          )}
        </div>
        {sections.length > 1 && (
          <div className="mx-auto max-w-3xl px-4 pb-2">
            <div className="flex rounded-2xl bg-neutral-100 p-1" role="tablist" aria-label="Dashboard part">
              {sections.map(([key, label, Icon, home]) => {
                const active = key === section
                const n = sectionCount[key]
                return (
                  <button key={key} type="button" role="tab" aria-selected={active} onClick={() => navigate(hiddenHere(home) || home === '/admin/app' ? NAV[key].filter(allowed)[0][0] : home)}
                    className={`relative flex h-10 flex-1 items-center justify-center rounded-xl font-bold transition ${sections.length > 4 ? 'gap-1 text-[13px] sm:gap-1.5 sm:text-sm' : 'gap-1.5 text-sm'} ${active ? (key === 'food' ? 'bg-red-600 text-white shadow' : 'bg-neutral-900 text-white shadow') : 'text-neutral-600'}`}>
                    <Icon size={16} className={sections.length > 3 ? 'hidden min-[400px]:block' : ''} /> {label}
                    {!active && n > 0 && <span className={`rounded-full px-1.5 text-xs font-bold ${key === 'food' ? 'bg-red-600 text-white' : 'bg-accent text-ink'}`}>{n}</span>}
                  </button>
                )
              })}
            </div>
          </div>
        )}
        <nav className="mx-auto hidden max-w-3xl gap-1 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:flex">
          {nav.map(([to, label, countKey]) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/admin' || to === '/admin/food' || to === '/admin/app' || to === '/admin/books'}
              className={({ isActive }) => `flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-semibold ${isActive ? 'bg-neutral-900 text-white' : 'text-neutral-600'}`}
            >
              {label}
              {countKey && counts?.[countKey] > 0 && (
                <span className={`rounded-full px-1.5 text-xs font-bold ${countKey === 'newFood' ? 'bg-red-600 text-white' : 'bg-accent text-ink'}`}>{counts[countKey]}</span>
              )}
            </NavLink>
          ))}
        </nav>
      </header>
      {DEMO_MODE && (
        <p className="bg-amber-100 px-4 py-2 text-center text-xs text-amber-900 print:hidden">
          Demo mode: admin opens without a login for now. Once the database is connected, only your admin login will work.
        </p>
      )}
      {/* The App Control Center is wider: its pages show a phone next to the settings (not Settings, the log). */}
      <main className={`mx-auto ${section === 'app' && !['/admin/settings', '/admin/activity'].includes(pathname) ? 'max-w-6xl' : 'max-w-3xl'} px-4 pb-28 pt-4 sm:pb-16`}>
        <BackButton home={SECTIONS.find(([key]) => key === section)[3]} />
        {hiddenHere(pathname)
          ? <p className="rounded-2xl border border-neutral-200 bg-white p-6 text-center text-neutral-600">This page is not here.</p>
          : role === 'viewer' && !viewerMayOpen(pathname)
          ? <p className="rounded-2xl border border-neutral-200 bg-white p-6 text-center text-neutral-600">This page is not on this login.</p>
          : <Outlet />}
      </main>
      <PhoneNav nav={nav} bottomPaths={BOTTOM[section]} stats={counts} email={email} />
      <Toast />
    </div>
  )
}

// "Back" at the top of every admin page: the page you were on before in this tab, like the phone's back (also
// after a refresh), or this part's home when this page was opened first (a new tab, a typed or shared link).
function BackButton({ home }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  // React Router numbers the pages opened in this tab; above 0, a page of this site is behind this one.
  const canGoBack = (window.history.state?.idx ?? 0) > 0
  if (!canGoBack && pathname === home) return null
  return (
    <button type="button" onClick={() => (canGoBack ? navigate(-1) : navigate(home))}
      className="mb-3 inline-flex h-9 items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-3 text-sm font-semibold text-neutral-700 shadow-sm active:scale-95 print:hidden">
      <ArrowLeft size={16} /> Back
    </button>
  )
}

const Badge = ({ n, red }) => (n > 0 ? <span className={`absolute -right-2 -top-1 min-w-4 rounded-full px-1 text-[10px] font-bold leading-4 ${red ? 'bg-red-600 text-white' : 'bg-accent text-ink'}`}>{n}</span> : null)

const SHORT = { 'Delivery sheet': 'Delivery', 'Food home': 'Home', 'Food orders': 'Orders', 'Food settings': 'Settings', 'Website complaints': 'Website', 'Quick replies': 'Replies' }

// Phone menu: a bottom bar like an app, with the other pages of this part in a "More" sheet.
function PhoneNav({ nav, bottomPaths, stats, email }) {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  // Any page change closes the sheet.
  useEffect(() => setOpen(false), [pathname])
  const bottom = nav.filter(([to]) => bottomPaths.includes(to))
  const more = nav.filter(([to]) => !bottomPaths.includes(to))
  const moreActive = more.some(([to]) => (to === '/admin/app' || to === '/admin/books' ? pathname === to : pathname.startsWith(to)))
  const moreCount = more.reduce((n, [, , key]) => n + (key ? stats?.[key] ?? 0 : 0), 0)
  const item = 'relative flex flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-semibold'
  return (
    <>
      <nav className="fixed inset-x-0 bottom-0 z-20 flex border-t border-neutral-200 bg-white pb-[env(safe-area-inset-bottom)] sm:hidden print:hidden">
        {bottom.map(([to, label, key, Icon]) => (
          <NavLink key={to} to={to} end={to === '/admin' || to === '/admin/food' || to === '/admin/app' || to === '/admin/books'} onClick={() => setOpen(false)} className={({ isActive }) => `${item} ${isActive ? 'text-neutral-900' : 'text-neutral-500'}`}>
            {({ isActive }) => (
              <>
                <span className={`relative flex h-7 w-12 items-center justify-center rounded-full ${isActive ? 'bg-accent' : ''}`}>
                  <Icon size={20} />
                  <Badge n={key ? stats?.[key] : 0} red={key === 'newFood'} />
                </span>
                {SHORT[label] ?? label}
              </>
            )}
          </NavLink>
        ))}
        {(more.length > 0 || !DEMO_MODE) && (
          <button type="button" onClick={() => setOpen(!open)} className={`${item} ${moreActive || open ? 'text-neutral-900' : 'text-neutral-500'}`}>
            <span className={`relative flex h-7 w-12 items-center justify-center rounded-full ${moreActive ? 'bg-accent' : ''}`}>
              {open ? <X size={20} /> : <Ellipsis size={20} />}
              <Badge n={moreCount} />
            </span>
            More
          </button>
        )}
      </nav>

      {open && (
        <div className="fixed inset-0 z-10 sm:hidden" onClick={() => setOpen(false)}>
          <div className="absolute inset-0 bg-black/30" />
          <div className="absolute inset-x-0 bottom-[calc(60px+env(safe-area-inset-bottom))] rounded-t-3xl bg-white p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="grid grid-cols-3 gap-2">
              {more.map(([to, label, key, Icon]) => (
                <NavLink key={to} to={to} onClick={() => setOpen(false)} className={({ isActive }) => `relative flex flex-col items-center gap-1.5 rounded-2xl p-3 text-center text-xs font-semibold ${isActive ? 'bg-neutral-900 text-white' : 'bg-neutral-100 text-neutral-700'}`}>
                  <span className="relative"><Icon size={22} /><Badge n={key ? stats?.[key] : 0} red={key === 'newFood'} /></span>
                  {label}
                </NavLink>
              ))}
              {!DEMO_MODE && (
                <button type="button" onClick={adminSignOut} title={email} className="flex flex-col items-center gap-1.5 rounded-2xl bg-neutral-100 p-3 text-xs font-semibold text-red-600">
                  <LogOut size={22} /> Log out
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}

// A short message at the bottom ("Sent to the owner for approval ✓"), from any page (lib/approvals.js).
function Toast() {
  const [text, setText] = useState('')
  useEffect(() => {
    let t
    const on = (e) => {
      setText(e.detail)
      clearTimeout(t)
      t = setTimeout(() => setText(''), 3000)
    }
    window.addEventListener('jz-toast', on)
    return () => {
      window.removeEventListener('jz-toast', on)
      clearTimeout(t)
    }
  }, [])
  if (!text) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4 sm:bottom-8" role="status">
      <span className="rounded-full bg-neutral-900 px-4 py-2.5 text-sm font-semibold text-white shadow-lg">{text}</span>
    </div>
  )
}
