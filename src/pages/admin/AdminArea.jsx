import { useEffect, useState } from 'react'
import { pendingChangeCount, setViewerMode } from '../../lib/approvals.js'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowLeft, BarChart3, Carrot, ClipboardCheck, Bike, BookOpen, CalendarDays, Landmark, Receipt, ClipboardList, HandCoins, Headset, History, House, Inbox, ListChecks, LogIn, LogOut, MessageSquareText, MessageSquareWarning, NotebookPen, Package, ScanBarcode,
  Settings, ShoppingBasket, Sparkles, ShoppingCart, SlidersHorizontal, Smartphone, TicketPercent, Store, Trash2, TrendingUp, Truck, UserCheck, UserCog, Users, UtensilsCrossed, WalletMinimal, X, CalendarClock, Bell, Plus, Volume2, VolumeX } from 'lucide-react'
import AdminLogin from './AdminLogin.jsx'
import { adminSession, adminSignOut, adminStats, ordersCheck } from '../../lib/store.js'
import { foodNewCount } from '../../lib/foodAdmin.js'
import { foodRequestsWaiting, restaurantApplicationsWaiting } from '../../lib/foodRequests.js'
import { supportCounts } from '../../lib/support.js'
import { riderApplicationsWaiting } from '../../lib/riderDesk.js'
import { adminShopWaiting } from '../../lib/shops.js'
import { useData } from '../../lib/useData.js'
import { useLiveCheck } from '../../lib/useLiveCheck.js'
import { RoleContext, VIEWER_PAGES, useRole, viewerMayOpen } from '../../lib/role.js'
import { playClick, saveSoundOn, soundOn, useClickSounds } from './adminSound.js'
import { BOOKS_ON, DEMO_MODE } from '../../config.js'
import { APP_NAV } from './appNav.js'
import { hiddenHere, isFullAdmin } from '../../lib/adminMode.js'
import { phoneView, setManagerLogin } from '../../lib/manager.js'
import ManageShell from '../manage/ManageShell.jsx'

// The dashboard has four parts, switched at the top: Grocery (the shop), Food (restaurants), Support (every
// customer problem: help requests from the apps and the website's complaints) and App (app users,
// notifications, banners, app updates, the activity log, settings). Each part has its own pages in the menu.
const SECTIONS = [
  ['grocery', 'Grocery', ShoppingBasket, '/admin'],
  ['food', 'Food', UtensilsCrossed, '/admin/food'],
  ['join', 'Approve', UserCheck, '/admin/join'],
  ['support', 'Support', Headset, '/admin/support'],
  ['delivery', 'Delivery', Bike, '/admin/riders'],
  ['app', 'App', Smartphone, '/admin/app'],
  ['manager', 'Manager', UserCog, '/admin/manager'],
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
    ['/admin/shop/ranjit', 'Ranjit Store', 'shopWaiting', Store],
    ['/admin/approvals', 'Approvals', 'approvals', ClipboardCheck],
    ['/admin/delete-orders', 'Delete orders', null, Trash2],
  ],
  food: [
    ['/admin/food', 'Food home', null, UtensilsCrossed],
    ['/admin/food/orders', 'Food orders', 'newFood', ClipboardList],
    ['/admin/food/restaurants', 'Restaurants', null, Store],
    ['/admin/food/requests', 'Dish requests', 'foodRequests', Inbox],
    ['/admin/food/applications', 'New restaurants', 'foodApps', Store],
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
  // Riders (updates 119–123): sign-ups from the Partner app, who is online, each day's delivery times.
  // Approve (one place for everyone who asked to join): riders from the Partner app, restaurants from the Restaurant app.
  join: [
    ['/admin/join', 'Riders', 'riderApps', Bike],
    ['/admin/join/restaurants', 'Restaurants', 'foodApps', Store],
  ],
  delivery: [
    ['/admin/riders', 'Riders', null, Bike],
    ['/admin/riders/log', 'Who delivered', null, ClipboardList],
    ['/admin/riders/times', 'Delivery times', null, CalendarClock],
    ['/admin/riders/pay', 'Pay', null, HandCoins],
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
  // Who runs Jholzo while the owner is away (update 150).
  manager: [['/admin/manager', 'Manager', null, UserCog]],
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
  join: ['/admin/join', '/admin/join/restaurants'],
  delivery: ['/admin/riders', '/admin/riders/log', '/admin/riders/times', '/admin/riders/pay'],
  app: NAV.app.slice(0, 4).map(([to]) => to),
  books: ['/admin/books', '/admin/books/day', '/admin/books/expenses', '/admin/books/balance'],
}
// Settings hold the UPI and bank details, fees and the team; delete wipes orders; payouts and food fees are
// money; the App part sends to every customer. The owner only.
const OWNER_ONLY = ['/admin/manager', '/admin/settings', '/admin/deal', '/admin/activity', '/admin/delete-orders', '/admin/food/delete-orders', '/admin/survey', '/admin/sabzi', '/admin/shop/ranjit', '/admin/approvals', '/admin/food/payouts', '/admin/food/settings', '/admin/support-report', '/admin/join', '/admin/join/restaurants', '/admin/riders/pay', '/admin/riders/log', ...APP_NAV.map(([to]) => to), ...NAV.books.map(([to]) => to)]

function sectionOf(pathname) {
  if (pathname.startsWith('/admin/food')) return 'food'
  if (pathname.startsWith('/admin/books')) return 'books'
  if (pathname === '/admin/manager') return 'manager'
  if (pathname.startsWith('/admin/riders')) return 'delivery'
  if (pathname.startsWith('/admin/join')) return 'join'
  if (pathname.startsWith('/admin/support') || pathname === '/admin/complaints' || pathname === '/admin/rider-issues') return 'support'
  if (pathname === '/admin/app' || pathname.startsWith('/admin/app/') || pathname.startsWith('/admin/settings') || pathname.startsWith('/admin/activity')) return 'app'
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
  // Update 149: a manager may do what the owner may, in the phone panel. The owner gets that panel from /manage.
  setManagerLogin(session.manager, session.from)
  const phone = session.role === 'owner' && (session.manager || phoneView())
  return (
    <>
      <StillOwner role={session.role} manager={session.manager} onGone={reload} />
    <RoleContext.Provider value={session.role}>
      {phone ? <ManageShell manager={!!session.manager} /> : <AdminShell email={session.email} role={session.role} />}
    </RoleContext.Provider>
    </>
  )
}

// One owner login at a time (update 095): when the owner logs in on another phone or laptop, this one stops being
// the owner; checked every 30 seconds and when the tab comes back, then the login page shows.
function StillOwner({ role, manager, onGone }) {
  useEffect(() => {
    if (role !== 'owner' || DEMO_MODE) return undefined
    const check = async () => {
      if (document.visibilityState !== 'visible') return
      const s = await adminSession().catch(() => null)
      if (s && s.role !== 'owner') {
        window.alert(manager ? 'You were logged out. Log in again with your number, or call the owner.' : 'You were logged out: the owner logged in on another phone or laptop.')
        onGone()
      }
    }
    const t = setInterval(check, 30_000)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', check)
    }
  }, [role, manager, onGone])
  return null
}

// An owner-only page opened by the executive (old link, typed address).
export function OwnerOnly({ children }) {
  const { isOwner, isViewer } = useRole()
  const { pathname } = useLocation()
  if (isOwner || (isViewer && viewerMayOpen(pathname))) return children
  return <p className="rounded-2xl border border-neutral-200 bg-white p-6 text-center text-neutral-600">Only the owner can open this page.</p>
}

// Pages whose menu link is lit only on that exact address (their sub-pages have their own links).
const EXACT = ['/admin', '/admin/riders', '/admin/join', '/admin/food', '/admin/app', '/admin/books']
const TITLE = { Home: null, 'Food home': 'Food', Inbox: 'Support' }

// The icon of the menu page this address belongs to (shown in a coloured tile next to the title).
function iconOf(pathname, section) {
  let best = null
  for (const item of NAV[section]) {
    const to = item[0]
    if ((pathname === to || pathname.startsWith(`${to}/`)) && (!best || to.length > best[0].length)) best = item
  }
  return best?.[3] ?? SECTIONS.find(([key]) => key === section)?.[2] ?? House
}

// Each part's colour (Food red, the rest Jholzo green) and the picture on its home banner (from the website).
const TONE = { food: 'red' }
const ART = {
  grocery: ['/download/why-grocery.jpg', 'Orders, products and the day’s deliveries.'],
  food: ['/download/why-food.jpg', 'Restaurants, food orders and payouts.'],
  join: ['/download/why-fast.jpg', 'Riders and restaurants who asked to join.'],
  support: ['/app-banners/share-and-earn.jpg', 'Every customer problem in one inbox.'],
  delivery: ['/download/why-fast.jpg', 'Who is online, delivery times and pay.'],
  app: ['/app-banners/fresh-groceries.jpg', 'Banners, notifications and app updates.'],
  books: ['/download/why-pay.jpg', 'Money in, money out, every day.'],
}

// The big title in the top bar: the menu page this address belongs to (an order page is under "Orders").
function titleOf(pathname, section) {
  let best = null
  for (const [to, label] of NAV[section]) {
    if ((pathname === to || pathname.startsWith(`${to}/`)) && (!best || to.length > best[0].length)) best = [to, label]
  }
  const sectionLabel = SECTIONS.find(([key]) => key === section)?.[1] ?? 'Admin'
  if (!best) return sectionLabel
  return TITLE[best[1]] === null ? sectionLabel : TITLE[best[1]] ?? best[1]
}

// The Admin's look (2026-12-14, like the owner's "Tessel" video): a frosted grey background, a floating glass top bar
// with the page name in big letters, the pages of this part in a dark rail on the left (a row under the top bar on
// phones), the parts in a dark dock at the bottom, and a soft tick on every press (adminSound.js).
function AdminShell({ email, role }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { data: stats, refresh: refreshStats } = useData(adminStats)
  // The badges (new orders, open complaints) follow new orders without a page reload.
  useLiveCheck(ordersCheck, refreshStats, { fullEvery: 60_000 })
  const { data: newFood, refresh: refreshFood } = useData(foodNewCount)
  const { data: support, refresh: refreshSupport } = useData(supportCounts)
  const { data: foodReq, refresh: refreshFoodReq } = useData(foodRequestsWaiting)
  const { data: foodApps, refresh: refreshFoodApps } = useData(restaurantApplicationsWaiting)
  const { data: riderApps, refresh: refreshRiderApps } = useData(riderApplicationsWaiting)
  // Update 155: prices and new items the shop sent, waiting for the owner's yes.
  const { data: shopWaiting, refresh: refreshShop } = useData(() => (role === 'owner' ? adminShopWaiting() : Promise.resolve(0)), [role])
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && refreshShop(), 60_000)
    return () => clearInterval(t)
  }, [refreshShop])
  // New food orders and help requests show on the switch from any page; checked every 20 seconds while the
  // tab is open.
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      refreshFood()
      refreshSupport()
      refreshFoodReq()
      refreshFoodApps()
      refreshRiderApps()
    }, 20_000)
    return () => clearInterval(t)
  }, [refreshFood, refreshSupport, refreshFoodReq, refreshFoodApps, refreshRiderApps])
  const { data: approvals, refresh: refreshApprovals } = useData(() => (role === 'owner' ? pendingChangeCount() : Promise.resolve(0)), [role])
  useEffect(() => {
    if (role !== 'owner') return undefined
    const t = setInterval(() => document.visibilityState === 'visible' && refreshApprovals(), 30_000)
    return () => clearInterval(t)
  }, [role, refreshApprovals])
  const [sound, setSound] = useState(soundOn)
  useClickSounds(sound)
  const [sheet, setSheet] = useState(false)
  // Any page change closes the pages sheet.
  useEffect(() => setSheet(false), [pathname])

  const counts = { ...stats, newFood: newFood ?? 0, foodRequests: foodReq ?? 0, foodApps: foodApps ?? 0, riderApps: riderApps ?? 0, shopWaiting: shopWaiting ?? 0, supportOpen: support?.open ?? 0, approvals: approvals ?? 0 }
  const allowed = ([to]) => !hiddenHere(to) && (role === 'owner' || (role === 'viewer' ? VIEWER_PAGES.includes(to) : !OWNER_ONLY.includes(to)))
  const sections = SECTIONS.filter(([key]) => NAV[key].some(allowed))
  const section = sectionOf(pathname)
  const nav = NAV[section].filter(allowed)
  const sectionCount = { grocery: counts.newOrders ?? 0, food: counts.newFood + counts.foodRequests + counts.foodApps, support: counts.supportOpen + (counts.openComplaints ?? 0), join: counts.riderApps + counts.foodApps, delivery: 0, app: 0, books: 0 }
  const title = titleOf(pathname, section)
  const TitleIcon = iconOf(pathname, section)
  // The part's first page: its home, or the first page this login has when the home is not here.
  const partHome = SECTIONS.find(([key]) => key === section)?.[3]
  const sectionHome = section === 'app' || hiddenHere(partHome) || !nav.some(([to]) => to === partHome) ? nav[0]?.[0] : partHome
  const wide = section === 'app' && !['/admin/settings', '/admin/activity'].includes(pathname)
  // The bell: everything waiting, and a tap opens the first part that has something.
  const waiting = [
    ['/admin/orders', counts.newOrders ?? 0],
    ['/admin/food/orders', counts.newFood],
    ['/admin/support', counts.supportOpen],
    ['/admin/complaints', counts.openComplaints ?? 0],
    ['/admin/join', counts.riderApps],
    ['/admin/food/requests', counts.foodRequests],
  ].filter(([to, n]) => n > 0 && allowed([to]))
  const bell = waiting.reduce((n, [, k]) => n + k, 0)
  const toggleSound = () => {
    const on = !sound
    saveSoundOn(on)
    setSound(on)
    if (on) playClick('toggle')
  }
  const goSection = (key, home) => navigate(hiddenHere(home) || home === '/admin/app' ? NAV[key].filter(allowed)[0][0] : home)

  return (
    <div className="tsl relative min-h-screen font-ui text-neutral-900" data-tone={TONE[section] ?? 'green'}>
      <div className="tsl-bg print:hidden" aria-hidden="true">
        <i className="tsl-bg-green" /><i className="tsl-bg-red" />
        <img key={section} src={ART[section]?.[0]} alt="" className="tsl-bg-art" />
        <span /><span /><span />
      </div>

      <header className="sticky top-0 z-30 px-3 pt-3 print:hidden lg:px-6">
        <div className="tsl-glass mx-auto flex h-16 max-w-6xl items-center gap-2 rounded-[26px] pl-2.5 pr-2 lg:h-[78px] lg:gap-3 lg:pl-4 lg:pr-3">
          <Link to="/admin" className="flex shrink-0 items-center gap-2" aria-label="Jholzo admin home">
            <span className="grid size-10 place-items-center rounded-full tsl-grad text-lg font-semibold text-white">J</span>
            <span className="leading-tight">
              <span className="hidden text-[15px] font-semibold tracking-tight sm:block">jholzo</span>
              <span className="block text-[10px] font-medium text-neutral-500 sm:text-[11px]">{role === 'executive' ? 'Executive' : role === 'viewer' ? 'Viewer' : 'Admin'}{isFullAdmin() ? ' · Full' : ''}</span>
            </span>
          </Link>
          <div key={title} className="flex min-w-0 flex-1 items-center justify-center gap-2.5 lg:gap-3.5">
            <span className="tsl-grad tsl-pop grid size-8 shrink-0 place-items-center rounded-xl text-white lg:size-11 lg:rounded-2xl"><TitleIcon className="size-4 lg:size-[22px]" /></span>
            <h1 className="tsl-title min-w-0 truncate">{title}</h1>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {stats?.paused && <span className="rounded-full bg-red-100 px-2 py-1 text-[11px] font-semibold text-red-700 md:px-2.5 md:text-xs"><span className="hidden md:inline">Store </span>paused</span>}
            <button type="button" onClick={toggleSound} className="tsl-chip tsl-chip-green" aria-pressed={sound} title={sound ? 'Click sound on' : 'Click sound off'} aria-label={sound ? 'Turn click sound off' : 'Turn click sound on'}>
              {sound ? <Volume2 size={16} /> : <VolumeX size={16} />}
            </button>
            <button type="button" onClick={() => waiting[0] && navigate(waiting[0][0])} className="tsl-chip tsl-chip-red relative" title={bell > 0 ? `${bell} waiting` : 'Nothing waiting'} aria-label={bell > 0 ? `${bell} waiting` : 'Nothing waiting'}>
              <Bell size={16} />
              {bell > 0 && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-red-500 ring-2 ring-white" />}
            </button>
            {role === 'owner' && (
              <Link to="/partner" className="tsl-chip tsl-chip-green" title="Rider page" aria-label="Rider page"><Bike size={16} /></Link>
            )}
            {!DEMO_MODE && (
              <button type="button" onClick={adminSignOut} className="tsl-chip hidden sm:grid" title={`Log out ${email ?? ''}`} aria-label="Log out"><LogOut size={16} /></button>
            )}
            <span className="tsl-grad ml-0.5 hidden size-10 place-items-center rounded-full text-sm font-semibold text-white ring-2 ring-white lg:grid" title={email}>
              {(email || role || 'A').slice(0, 1).toUpperCase()}
            </span>
          </div>
        </div>
        {/* Phones and tablets: this part's pages in a dark row under the top bar. */}
        {nav.length > 1 && (
          <nav className="tsl-dark mx-auto mt-2 flex max-w-6xl gap-1 overflow-x-auto rounded-full p-1 [scrollbar-width:none] lg:hidden" aria-label="Pages">
            {nav.map(([to, label, countKey, Icon]) => (
              <NavLink key={to} to={to} end={EXACT.includes(to)}
                className={({ isActive }) => `relative flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition ${isActive ? 'tsl-pill text-white' : 'text-white/75'}`}>
                <Icon size={15} /> {SHORT[label] ?? label}
                {countKey && counts[countKey] > 0 && <span className="rounded-full bg-[var(--c-soft)] px-1.5 text-[11px] font-semibold text-neutral-900">{counts[countKey]}</span>}
              </NavLink>
            ))}
          </nav>
        )}
      </header>

      {/* Laptop: this part's pages in a dark rail on the left; it opens to show the names on hover. */}
      {nav.length > 1 && (
        <nav className="tsl-dark tsl-rail group/rail fixed left-4 top-1/2 z-20 hidden max-h-[calc(100vh-230px)] -translate-y-1/2 flex-col gap-1 overflow-y-auto overflow-x-hidden rounded-[28px] p-1.5 [scrollbar-width:none] lg:flex print:hidden" aria-label="Pages">
          {nav.map(([to, label, countKey, Icon]) => (
            <NavLink key={to} to={to} end={EXACT.includes(to)} title={label}
              className={({ isActive }) => `relative flex h-11 shrink-0 items-center gap-3 rounded-full pl-[13px] pr-2 transition ${isActive ? 'tsl-pill text-white' : 'text-white/70 hover:bg-white/10 hover:text-white'}`}>
              <Icon size={18} className="shrink-0" />
              <span className="max-w-0 overflow-hidden whitespace-nowrap text-sm font-medium opacity-0 transition-all duration-200 group-hover/rail:max-w-44 group-hover/rail:pr-2 group-hover/rail:opacity-100">{label}</span>
              {countKey && counts[countKey] > 0 && <span className="absolute right-1 top-1 min-w-4 rounded-full bg-[var(--c-soft)] px-1 text-center text-[10px] font-semibold leading-4 text-neutral-900">{counts[countKey]}</span>}
            </NavLink>
          ))}
        </nav>
      )}

      {DEMO_MODE && (
        <p className="relative z-10 mx-auto mt-3 max-w-4xl px-4 text-center text-xs text-neutral-600 print:hidden">
          Demo mode: admin opens without a login for now. Once the database is connected, only your admin login will work.
        </p>
      )}
      <main className="relative z-10 px-3 pb-36 pt-4 lg:px-24 lg:pt-6">
        {/* The App Control Center is wider: its pages show a phone next to the settings (not Settings, the log). */}
        <div className={`tsl-panel mx-auto rounded-[30px] p-3 sm:p-6 print:rounded-none print:border-0 print:bg-white print:p-0 print:shadow-none ${wide ? 'max-w-6xl' : 'max-w-4xl'}`}>
          <div key={pathname} className={`tsl-in mx-auto ${wide ? '' : 'max-w-3xl'}`}>
            {pathname === sectionHome && section !== 'manager' && !hiddenHere(pathname) && <SectionHero section={section} counts={counts} allowed={allowed} />}
            <BackButton home={SECTIONS.find(([key]) => key === section)[3]} />
            {hiddenHere(pathname)
              ? <p className="rounded-2xl border border-neutral-200 bg-white p-6 text-center text-neutral-600">This page is not here.</p>
              : role === 'viewer' && !viewerMayOpen(pathname)
              ? <p className="rounded-2xl border border-neutral-200 bg-white p-6 text-center text-neutral-600">This page is not on this login.</p>
              : <Outlet />}
          </div>
        </div>
      </main>

      {/* The parts (Grocery, Food, …) in a dark dock at the bottom, and ⊞ for every page of this part. */}
      <div className="fixed inset-x-0 bottom-0 z-30 flex justify-center px-3 pb-[calc(12px+env(safe-area-inset-bottom))] print:hidden">
        <div className="tsl-dark flex max-w-full items-center gap-1 rounded-full p-1.5">
          <div className="flex min-w-0 gap-0.5 overflow-x-auto [scrollbar-width:none]" role="tablist" aria-label="Dashboard part" data-sound="nav">
            {sections.map(([key, label, Icon, home]) => {
              const active = key === section
              const n = sectionCount[key]
              return (
                <button key={key} type="button" role="tab" aria-selected={active} onClick={() => goSection(key, home)}
                  className={`relative flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition-all duration-300 sm:px-4 sm:text-sm ${active ? 'tsl-pill text-white' : 'text-white/75 hover:text-white'}`}>
                  <Icon size={15} className={active ? '' : 'hidden sm:block'} /> {label}
                  {!active && n > 0 && <span className={`rounded-full px-1.5 text-[11px] font-semibold ${key === 'food' ? 'bg-red-500 text-white' : 'bg-[var(--c-soft)] text-neutral-900'}`}>{n}</span>}
                </button>
              )
            })}
          </div>
          <button type="button" onClick={() => setSheet(!sheet)} aria-expanded={sheet} aria-label="All pages of this part"
            className="grid size-10 shrink-0 place-items-center rounded-full bg-black text-white ring-1 ring-white/15 transition active:scale-95">
            {sheet ? <X size={18} /> : <Plus size={18} />}
          </button>
        </div>
      </div>

      {sheet && (
        <div className="fixed inset-0 z-20 print:hidden" onClick={() => setSheet(false)}>
          <div className="absolute inset-0 bg-neutral-900/15 backdrop-blur-[2px]" />
          <div className="tsl-glass tsl-in absolute inset-x-3 bottom-[calc(76px+env(safe-area-inset-bottom))] mx-auto max-w-xl rounded-[28px] p-3" onClick={(e) => e.stopPropagation()}>
            <p className="px-2 pb-2 pt-1 text-sm font-semibold text-neutral-500">{SECTIONS.find(([key]) => key === section)?.[1]}</p>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {nav.map(([to, label, key, Icon]) => (
                <NavLink key={to} to={to} end={EXACT.includes(to)} className={({ isActive }) => `relative flex flex-col items-center gap-1.5 rounded-2xl p-3 text-center text-xs font-medium transition ${isActive ? 'tsl-pill text-white' : 'bg-white/70 text-neutral-700 hover:bg-white'}`}>
                  <span className="relative"><Icon size={22} /><Badge n={key ? counts[key] : 0} red={key === 'newFood'} /></span>
                  {label}
                </NavLink>
              ))}
              {role === 'owner' && (
                <Link to="/partner" className="flex flex-col items-center gap-1.5 rounded-2xl bg-white/70 p-3 text-xs font-medium text-neutral-700 sm:hidden"><Bike size={22} /> Rider page</Link>
              )}
              {!DEMO_MODE && (
                <button type="button" onClick={adminSignOut} title={email} className="flex flex-col items-center gap-1.5 rounded-2xl bg-white/70 p-3 text-xs font-medium text-red-600">
                  <LogOut size={22} /> Log out
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      <Toast />
    </div>
  )
}

// The coloured banner at the top of each part's home: a greeting, what the part is for, what is waiting (each opens
// its page) and the part's picture.
function SectionHero({ section, counts, allowed }) {
  const [art, about] = ART[section] ?? []
  const label = SECTIONS.find(([key]) => key === section)?.[1] ?? 'Admin'
  const h = new Date().getHours()
  const hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
  const chips = {
    grocery: [['/admin/orders', counts.newOrders, 'new orders', ClipboardList], ['/admin/products', counts.outOfStock, 'out of stock', Package], ['/admin/shop/ranjit', counts.shopWaiting, 'waiting from Ranjit Store', Store], ['/admin/complaints', counts.openComplaints, 'complaints', MessageSquareWarning]],
    food: [['/admin/food/orders', counts.newFood, 'new food orders', ClipboardList], ['/admin/food/requests', counts.foodRequests, 'dish requests', Inbox], ['/admin/food/applications', counts.foodApps, 'new restaurants', Store]],
    support: [['/admin/support', counts.supportOpen, 'open requests', Inbox], ['/admin/complaints', counts.openComplaints, 'website complaints', MessageSquareWarning]],
    join: [['/admin/join', counts.riderApps, 'riders waiting', Bike], ['/admin/join/restaurants', counts.foodApps, 'restaurants waiting', Store]],
  }[section] ?? []
  const shown = chips.filter(([to]) => allowed([to]))
  return (
    <div className="tsl-hero relative mb-5 overflow-hidden rounded-[26px] text-white">
      {art && <img src={art} alt="" className="tsl-hero-art absolute inset-y-0 right-0 h-full w-[58%] object-cover" />}
      <div className="relative p-5 sm:p-7">
        <div className="max-w-[62%] sm:max-w-[58%]">
          <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-white/75">{hello}</p>
          <h2 className="mt-1 text-[26px] font-semibold leading-tight tracking-tight sm:text-[34px]">{label}</h2>
          {about && <p className="mt-1 text-[13px] text-white/85 sm:text-sm">{about}</p>}
        </div>
        {shown.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-1.5 sm:max-w-[62%] sm:gap-2">
            {shown.map(([to, n, what, Icon]) => (
              <Link key={to} to={to} className="flex h-8 items-center gap-1.5 rounded-full bg-black/20 px-2.5 text-xs font-medium ring-1 ring-white/25 backdrop-blur-md transition hover:bg-black/30 sm:h-9 sm:px-3 sm:text-[13px]">
                <Icon size={14} /> <b className="font-semibold">{n ?? 0}</b> {what}
              </Link>
            ))}
          </div>
        )}
      </div>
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
      className="mb-3 inline-flex h-9 items-center gap-1.5 rounded-full border border-white/80 bg-white/70 px-3.5 text-sm font-medium text-neutral-700 shadow-sm transition active:scale-95 print:hidden">
      <ArrowLeft size={16} /> Back
    </button>
  )
}

const Badge = ({ n, red }) => (n > 0 ? <span className={`absolute -right-2 -top-1 min-w-4 rounded-full px-1 text-[10px] font-semibold leading-4 ${red ? 'bg-red-600 text-white' : 'bg-[var(--c-soft)] text-neutral-900'}`}>{n}</span> : null)

const SHORT = { 'Delivery sheet': 'Delivery', 'Food home': 'Home', 'Food orders': 'Orders', 'Food settings': 'Settings', 'Website complaints': 'Website', 'Quick replies': 'Replies' }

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
    <div className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4" role="status">
      <span className="tsl-in rounded-full bg-neutral-900 px-4 py-2.5 text-sm font-medium text-white shadow-lg">{text}</span>
    </div>
  )
}
