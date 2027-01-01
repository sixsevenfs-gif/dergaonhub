import { useEffect, useRef, useState } from 'react'
import { Camera, Check, ChevronRight, Clock, ImagePlus, LayoutGrid, LogIn, LogOut, Minus, PackageCheck, PackagePlus, Phone, Plus, Search, Send, Store, Tag, X } from 'lucide-react'
import { JholzoText } from '../../components/Wordmark.jsx'
import { useData } from '../../lib/useData.js'
import { rupee, timeAgo } from '../../lib/format.js'
import { sellerSession, sellerSignIn, sellerSignOut, shopCatalog, shopClaim, shopHome, shopRequestItem, shopSetCost, shopSetStock, shopUnclaim } from '../../lib/shops.js'
import { DEMO_MODE } from '../../config.js'

// jholzo.com/seller (update 142): a grocery shop's phone page. It writes what it charges Jholzo for each item (the owner says yes first, update 155), marks
// items in or out of stock and sends new items with a photo. It never sees Jholzo's own price. Same look as the
// restaurant page: cream page, deep green.
const PAGE = 'mx-auto min-h-screen max-w-md px-4 pb-28 pt-4 font-ui text-[#0f2e1e]'
const CARD = 'rounded-3xl border border-[#efe3d3] bg-[#fffcf6] shadow-[0_4px_14px_rgb(90_60_20/0.08)]'
const GREY = 'text-[#5c5f58]'
const BOX = 'h-14 w-full rounded-2xl border border-[#e6d8c5] bg-[#fffcf6] px-4 text-lg font-semibold placeholder:font-normal placeholder:text-[#7b7d75] focus:border-[#1b5e2c] focus:outline-none'
const GREEN_BTN = 'flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#1b5e2c] text-lg font-black text-white active:scale-[.99] disabled:opacity-45'
const money = (n) => (n == null ? '' : rupee(n))

export default function Seller() {
  const { data: session, error, reload } = useData(sellerSession)
  useEffect(() => {
    document.title = 'Jholzo Seller'
    const bg = document.body.style.background
    document.body.style.background = '#fdf3e7'
    return () => { document.body.style.background = bg }
  }, [])
  if (session === undefined && !error) return null
  if (!session?.shop) return <Login onDone={reload} problem={error?.message} />
  return <Shop onLogout={async () => { await sellerSignOut(); reload() }} />
}

/* ---------- login ---------- */

function Login({ onDone, problem }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e) {
    e.preventDefault()
    setErr('')
    setBusy(true)
    try {
      await sellerSignIn(email, password)
      onDone()
    } catch (x) {
      setErr(x.message)
    }
    setBusy(false)
  }
  return (
    <main className={PAGE}>
      <JholzoText className="text-[30px]" />
      <section className="mt-4 overflow-hidden rounded-[28px] bg-[#21602f] p-5 text-white shadow-[0_10px_24px_rgb(60_40_10/0.18)]">
        <p className="flex items-center gap-2 text-sm font-bold text-[#fff5e6]"><Store size={18} /> For Jholzo shops</p>
        <h1 className="mt-1 text-[28px] font-black leading-[1.1]">Your prices, your stock</h1>
        <p className="mt-2 text-[15px] text-[#fff5e6]">Send Jholzo your price, mark what is finished, and add new items with a photo.</p>
      </section>
      <form onSubmit={submit} className={`${CARD} mt-5 space-y-3 p-5`}>
        <h2 className="text-xl font-black">Log in</h2>
        <input type="email" required autoComplete="username" placeholder="Email" aria-label="Email" value={email} onChange={(e) => setEmail(e.target.value)} className={BOX} />
        <input type="password" required autoComplete="current-password" placeholder="Password" aria-label="Password" value={password} onChange={(e) => setPassword(e.target.value)} className={BOX} />
        {(err || problem) && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{err || problem}</p>}
        <button type="submit" disabled={busy} className={GREEN_BTN}><LogIn size={20} /> {busy ? 'Please wait…' : 'Log in'}</button>
      </form>
      <p className={`mt-4 text-center text-sm ${GREY}`}>You do this only once on this phone.</p>
    </main>
  )
}

/* ---------- the shop ---------- */

const TABS = [['items', 'Mine', Tag], ['all', 'All items', LayoutGrid], ['new', 'New', PackagePlus], ['sent', 'Sent', Clock]]

function Shop({ onLogout }) {
  const { data, error, reload } = useData(shopHome)
  const [tab, setTab] = useState('items')
  const [toast, setToast] = useState('')
  useEffect(() => {
    if (!toast) return undefined
    const t = setTimeout(() => setToast(''), 2600)
    return () => clearTimeout(t)
  }, [toast])
  const waiting = data?.requests?.filter((r) => r.status === 'waiting').length ?? 0
  return (
    <main className={PAGE}>
      <header className="flex h-11 items-center justify-between">
        <JholzoText className="text-[30px]" />
        {!DEMO_MODE && <button type="button" aria-label="Log out" onClick={() => window.confirm('Log out from this phone?') && onLogout()} className={`flex h-11 w-11 items-center justify-center ${GREY}`}><LogOut size={20} /></button>}
      </header>
      {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
      {data === null && <p className={`${CARD} mt-4 p-5 text-center ${GREY}`}>This page is not ready yet. Please call Jholzo.</p>}
      {data && (
        <>
          <Hero data={data} />
          <nav className="sticky top-0 z-20 -mx-4 mt-4 bg-[#fdf3e7] px-4 py-2">
            <div className="grid grid-cols-4 gap-1 rounded-[20px] border border-[#efe3d3] bg-[#fffcf6] p-1 shadow-[0_2px_8px_rgb(90_60_20/0.06)]">
              {TABS.map(([k, label, Icon]) => (
                <button key={k} type="button" aria-pressed={tab === k} onClick={() => { setTab(k); window.scrollTo({ top: 0 }) }}
                  className={`relative flex h-14 flex-col items-center justify-center gap-0.5 rounded-2xl text-[13px] font-bold leading-none ${tab === k ? 'bg-[#1b5e2c] text-white' : ''}`}>
                  <Icon size={18} /> {label}
                  {k === 'sent' && waiting > 0 && <span className={`absolute right-1.5 top-1 rounded-full px-1.5 text-xs font-black ${tab === k ? 'bg-white text-[#1b5e2c]' : 'bg-[#1b5e2c] text-white'}`}>{waiting}</span>}
                </button>
              ))}
            </div>
          </nav>
          {tab === 'items' && <Items items={data.items} onSaved={(m) => { setToast(m); reload() }} />}
          {tab === 'all' && <AllItems onAdded={(m) => { setToast(m); reload() }} />}
          {tab === 'new' && <AddNew onSent={() => { setToast('Sent to Jholzo'); reload(); setTab('sent') }} />}
          {tab === 'sent' && <Sent list={data.requests} />}
        </>
      )}
      {toast && (
        <div className="fixed inset-x-0 bottom-6 z-50 flex justify-center px-4" role="status">
          <span className="flex items-center gap-2 rounded-full bg-[#0f2e1e] px-5 py-3 text-[15px] font-bold text-white shadow-lg"><Check size={18} /> {toast}</span>
        </div>
      )}
    </main>
  )
}

function Hero({ data }) {
  const out = data.items.filter((i) => !i.in_stock).length
  const noPrice = data.items.filter((i) => i.cost == null).length
  return (
    <section className="mt-3 rounded-[28px] bg-[#21602f] p-5 text-white shadow-[0_10px_24px_rgb(60_40_10/0.18)]">
      <p className="flex items-center gap-2 text-sm font-bold text-[#fff5e6]"><Store size={18} /> Jholzo shop</p>
      <h1 className="mt-1 text-[30px] font-black leading-tight">{data.shop}</h1>
      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        {[[data.items.length, 'items'], [noPrice, 'no price yet'], [out, 'finished']].map(([n, l]) => (
          <div key={l} className="rounded-2xl bg-white/12 px-1 py-2.5"><p className="text-2xl font-black tabular-nums">{n}</p><p className="text-[12px] font-semibold text-[#fff5e6]">{l}</p></div>
        ))}
      </div>
    </section>
  )
}

const FILTERS = [['all', 'All'], ['noprice', 'No price yet'], ['out', 'Finished']]

function Items({ items, onSaved }) {
  const [find, setFind] = useState('')
  const [filter, setFilter] = useState('all')
  const [cat, setCat] = useState('')
  const [open, setOpen] = useState(null)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const cats = [...new Set(items.map((i) => i.category))]
  const q = find.trim().toLowerCase()
  const shown = items.filter((i) => (!q || `${i.name} ${i.size}`.toLowerCase().includes(q)) && (!cat || i.category === cat)
    && (filter === 'all' || (filter === 'noprice' ? i.cost == null : !i.in_stock)))
  const groups = [...new Set(shown.map((i) => i.category))]

  async function stock(i) {
    setBusy(i.id)
    setErr('')
    try {
      await shopSetStock(i.id, !i.in_stock)
      onSaved(i.in_stock ? `${i.name}: finished` : `${i.name}: in stock`)
    } catch (e) {
      setErr(e.message)
    }
    setBusy('')
  }

  return (
    <section className="mt-1">
      <label className="relative block">
        <Search size={20} className={`absolute left-4 top-1/2 -translate-y-1/2 ${GREY}`} />
        <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find an item" aria-label="Find an item"
          className="h-13 w-full rounded-2xl border border-[#efe3d3] bg-[#fffcf6] pl-12 pr-3 text-base shadow-[0_2px_8px_rgb(90_60_20/0.06)] placeholder:text-[#6f7169] focus:border-[#1b5e2c] focus:outline-none" />
      </label>
      <div className="mt-2.5 flex gap-2">
        {FILTERS.map(([k, l]) => (
          <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className={`h-10 rounded-full border px-3.5 text-sm font-bold ${filter === k ? 'border-[#1b5e2c] bg-[#1b5e2c] text-white' : 'border-[#e6d8c5] bg-[#fffcf6]'}`}>{l}</button>
        ))}
      </div>
      <div className="no-scrollbar -mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-1">
        {['', ...cats].map((c) => (
          <button key={c || 'all'} type="button" aria-pressed={cat === c} onClick={() => setCat(c)} className={`h-9 shrink-0 rounded-full px-3 text-[13px] font-semibold ${cat === c ? 'bg-[#e1efd9] text-[#14532d] ring-1 ring-[#1b5e2c]' : 'bg-[#f6ecdd]'}`}>{c || 'Every section'}</button>
        ))}
      </div>
      {err && <p role="alert" className="mt-2 rounded-xl bg-red-50 p-3 text-sm text-red-700">{err}</p>}
      <div className="mt-3 space-y-5">
        {groups.map((g) => (
          <div key={g}>
            <h3 className="mb-2 text-lg font-black">{g}</h3>
            <ul className={`${CARD} divide-y divide-[#efe3d3] px-2`}>
              {shown.filter((i) => i.category === g).map((i) => (
                <li key={i.id} className="flex items-center gap-2.5 py-2.5">
                  <button type="button" onClick={() => setOpen(i)} className="flex min-w-0 flex-1 items-center gap-3 text-left active:opacity-70" aria-label={`${i.name} ${i.size}, change your price`}>
                    <Photo src={i.photo} dim={!i.in_stock} className="h-14 w-14 rounded-2xl" />
                    <span className="min-w-0 flex-1">
                      <span className={`block font-bold leading-tight [overflow-wrap:anywhere] ${i.in_stock ? '' : GREY}`}>{i.name}</span>
                      <span className={`mt-0.5 block text-[13px] ${GREY}`}>{i.size}{i.mrp ? ` · MRP ${money(i.mrp)}` : ''}</span>
                      <span className={`mt-1 inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[15px] font-black ${i.cost == null ? 'bg-amber-100 text-amber-900' : 'bg-[#e1efd9] text-[#14532d]'}`}>
                        {i.cost == null ? 'Add your price' : `You give ${money(i.cost)}`} <ChevronRight size={15} />
                      </span>
                      {i.ask_cost != null && <span className="mt-1 flex items-center gap-1 text-[13px] font-bold text-[#8a4b00]"><Clock size={14} className="shrink-0" /> {money(i.ask_cost)}: waiting for Jholzo</span>}
                      {i.ask_cost == null && i.refused_cost != null && <span className="mt-1 block text-[13px] font-bold text-[#b80000]">Jholzo said no to {money(i.refused_cost)}</span>}
                    </span>
                  </button>
                  <button type="button" disabled={busy === i.id} onClick={() => stock(i)} aria-pressed={i.in_stock} aria-label={`${i.name}: ${i.in_stock ? 'in stock, tap when finished' : 'finished, tap when in stock'}`}
                    className={`h-11 w-[92px] shrink-0 rounded-full text-[13px] font-bold disabled:opacity-60 ${i.in_stock ? 'bg-[#c9f2d8] text-[#0b5a30]' : 'bg-[#d91414] text-white'}`}>
                    {busy === i.id ? '…' : i.in_stock ? 'In stock' : 'Finished'}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {!shown.length && <p className={`${CARD} p-5 text-center ${GREY}`}>Nothing here.</p>}
      </div>
      <a href="tel:9101505612" className={`${CARD} mt-6 flex h-13 items-center justify-center gap-2 text-[15px] font-bold`}><Phone size={18} className="text-[#1b5e2c]" /> Need help? Call Jholzo</a>
      {open && <PriceSheet item={open} onClose={() => setOpen(null)} onSaved={(m) => { setOpen(null); onSaved(m) }} />}
    </section>
  )
}

// The shop's price for one item, with − / + and the MRP printed on the pack.
function PriceSheet({ item, onClose, onSaved }) {
  const [cost, setCost] = useState(String(item.ask_cost ?? item.cost ?? ''))
  const [mrp, setMrp] = useState(String(item.ask_mrp ?? item.mrp ?? ''))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const input = useRef(null)
  useEffect(() => { input.current?.focus() }, [])
  const bump = (d) => setCost(String(Math.max(0, Math.round(((Number(cost) || 0) + d) * 100) / 100)))
  async function save() {
    setErr('')
    if (!(Number(cost) > 0)) return setErr('Write your price.')
    if (mrp && Number(cost) > Number(mrp)) return setErr('Your price can\'t be more than the MRP.')
    setBusy(true)
    try {
      const waiting = await shopSetCost(item.id, cost, item.loose ? null : mrp)
      onSaved(waiting ? 'Sent to Jholzo. It changes after their yes' : `${item.name}: no change`)
    } catch (e) {
      setErr(e.message)
      setBusy(false)
    }
  }
  return (
    <Sheet title={item.name} onClose={onClose}>
      <div className="flex items-center gap-3">
        <Photo src={item.photo} className="h-16 w-16 rounded-2xl" />
        <p className={`text-[15px] ${GREY}`}>{item.size}{item.cost != null ? ` · now ${money(item.cost)}` : ''}</p>
      </div>
      <label htmlFor="cost" className="block text-base font-black">Your price to Jholzo{item.loose ? ` (for ${item.size})` : ''}</label>
      <div className="flex gap-2">
        <button type="button" aria-label="₹1 less" onClick={() => bump(-1)} className="flex w-14 shrink-0 items-center justify-center rounded-2xl border border-[#e6d8c5] bg-[#fffcf6]"><Minus size={22} /></button>
        <div className="relative flex-1">
          <span className={`absolute left-4 top-1/2 -translate-y-1/2 text-2xl font-black ${GREY}`}>₹</span>
          <input id="cost" ref={input} inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value.replace(/[^0-9.]/g, ''))} className={`${BOX} h-16 pl-10 text-3xl font-black`} />
        </div>
        <button type="button" aria-label="₹1 more" onClick={() => bump(1)} className="flex w-14 shrink-0 items-center justify-center rounded-2xl border border-[#e6d8c5] bg-[#fffcf6]"><Plus size={22} /></button>
      </div>
      {!item.loose && (
        <label className="block">
          <span className="block text-base font-black">MRP on the pack</span>
          <div className="relative mt-1">
            <span className={`absolute left-4 top-1/2 -translate-y-1/2 text-xl font-black ${GREY}`}>₹</span>
            <input inputMode="decimal" value={mrp} onChange={(e) => setMrp(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="As printed" className={`${BOX} pl-10`} />
          </div>
        </label>
      )}
      {err && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{err}</p>}
      <button type="button" disabled={busy} onClick={save} className={GREEN_BTN}><Send size={20} /> {busy ? 'Sending…' : 'Send to Jholzo'}</button>
      <p className={`text-center text-[14px] ${GREY}`}>The new price starts after Jholzo says yes.</p>
      <NotMine item={item} onDone={onSaved} />
    </Sheet>
  )
}

// "This is not my item": after "Are you sure?" it leaves the shop's list (it stays in the app).
function NotMine({ item, onDone }) {
  const [ask, setAsk] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  if (!ask) return <button type="button" onClick={() => setAsk(true)} className="h-12 w-full text-[15px] font-bold text-[#b80000] underline underline-offset-4">This is not my item</button>
  return (
    <div className="space-y-2 rounded-2xl border border-red-200 bg-red-50 p-3">
      <p className="text-[15px] font-bold text-red-900">Are you sure {item.name} is not your item? It leaves your list.</p>
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={busy} onClick={async () => { setBusy(true); try { await shopUnclaim(item); onDone(`${item.name}: removed`) } catch (e) { setErr(e.message); setBusy(false) } }}
          className="h-12 rounded-2xl bg-[#b80000] font-black text-white disabled:opacity-50">{busy ? 'Removing…' : 'Yes, remove'}</button>
        <button type="button" disabled={busy} onClick={() => setAsk(false)} className="h-12 rounded-2xl border border-[#e6d8c5] bg-[#fffcf6] font-bold">No</button>
      </div>
    </div>
  )
}

/* ---------- every item of the app: the shop picks its own ---------- */

function AllItems({ onAdded }) {
  const { data, error, reload } = useData(shopCatalog)
  const [find, setFind] = useState('')
  const [cat, setCat] = useState('')
  const [pick, setPick] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  if (data === null) return <p className={`${CARD} mt-2 p-5 text-center ${GREY}`}>This part is not ready yet. Please call Jholzo.</p>
  if (error) return <p role="alert" className="mt-2 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error.message}</p>
  if (!data) return <p className={`mt-6 text-center ${GREY}`}>Loading…</p>
  const cats = [...new Set(data.map((i) => i.category))]
  const q = find.trim().toLowerCase()
  const shown = data.filter((i) => (!q || `${i.name} ${i.size}`.toLowerCase().includes(q)) && (!cat || i.category === cat))
  const groups = [...new Set(shown.map((i) => i.category))]
  async function yes() {
    setBusy(true)
    setErr('')
    try {
      await shopClaim(pick)
      const name = pick.name
      setPick(null)
      await reload()
      onAdded(`${name}: added to your items`)
    } catch (e) {
      setErr(e.message)
    }
    setBusy(false)
  }
  return (
    <section className="mt-1">
      <p className={`${CARD} p-4 text-[15px] leading-snug`}>Every item in the Jholzo app. Do you sell one of these? Tap <b>This is mine</b> and it goes to your items.</p>
      <label className="relative mt-3 block">
        <Search size={20} className={`absolute left-4 top-1/2 -translate-y-1/2 ${GREY}`} />
        <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={`Find among ${data.length} items`} aria-label="Find an item"
          className="h-13 w-full rounded-2xl border border-[#efe3d3] bg-[#fffcf6] pl-12 pr-3 text-base shadow-[0_2px_8px_rgb(90_60_20/0.06)] placeholder:text-[#6f7169] focus:border-[#1b5e2c] focus:outline-none" />
      </label>
      <div className="no-scrollbar -mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-1">
        {['', ...cats].map((c) => (
          <button key={c || 'all'} type="button" aria-pressed={cat === c} onClick={() => setCat(c)} className={`h-9 shrink-0 rounded-full px-3 text-[13px] font-semibold ${cat === c ? 'bg-[#e1efd9] text-[#14532d] ring-1 ring-[#1b5e2c]' : 'bg-[#f6ecdd]'}`}>{c || 'Every section'}</button>
        ))}
      </div>
      <div className="mt-3 space-y-5">
        {groups.map((g) => (
          <div key={g}>
            <h3 className="mb-2 text-lg font-black">{g}</h3>
            <ul className={`${CARD} divide-y divide-[#efe3d3] px-2`}>
              {shown.filter((i) => i.category === g).map((i) => (
                <li key={i.id} className="flex items-center gap-2.5 py-2.5">
                  <Photo src={i.photo} className="h-14 w-14 rounded-2xl" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold leading-tight [overflow-wrap:anywhere]">{i.name}</span>
                    <span className={`mt-0.5 block text-[13px] ${GREY}`}>{i.size}</span>
                    <span className="mt-0.5 block text-[13px]"><b>{money(i.price)}</b> in the app{i.mrp ? <span className={GREY}> · MRP {money(i.mrp)}</span> : ''}</span>
                  </span>
                  <button type="button" onClick={() => { setErr(''); setPick(i) }} className="h-11 w-[100px] shrink-0 rounded-full border-2 border-[#1b5e2c] text-[13px] font-black text-[#14532d] active:bg-[#e1efd9]">This is mine</button>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {!shown.length && <p className={`${CARD} p-5 text-center ${GREY}`}>{data.length ? 'No item with this name.' : 'Every item already has a shop.'}</p>}
      </div>
      {pick && (
        <Sheet title="Is this your item?" onClose={() => !busy && setPick(null)}>
          <div className="flex items-center gap-3">
            <Photo src={pick.photo} className="h-20 w-20 rounded-2xl" />
            <span><span className="block text-lg font-black leading-tight">{pick.name}</span><span className={`block ${GREY}`}>{pick.size}</span></span>
          </div>
          <p className="text-[15px]">Are you sure you sell this item? It goes to <b>Mine</b>, and you write your price there.</p>
          {err && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{err}</p>}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={busy} onClick={yes} className={GREEN_BTN}><Check size={20} /> {busy ? 'Adding…' : 'Yes, it\'s mine'}</button>
            <button type="button" disabled={busy} onClick={() => setPick(null)} className="h-14 rounded-2xl border border-[#e6d8c5] bg-[#fffcf6] text-lg font-bold">No</button>
          </div>
        </Sheet>
      )}
    </section>
  )
}

/* ---------- a new item ---------- */

const SIZES = ['250 g', '500 g', '1 kg', '5 kg', '500 ml', '1 L', '1 pc', '1 pack']

function AddNew({ onSent }) {
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState('')
  const [name, setName] = useState('')
  const [size, setSize] = useState('')
  const [mrp, setMrp] = useState('')
  const [cost, setCost] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const camera = useRef(null)
  const gallery = useRef(null)
  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview])
  const pick = (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setFile(f)
    setPreview(URL.createObjectURL(f))
  }
  async function send() {
    setErr('')
    if (!file) return setErr('Take a photo of the item first.')
    if (name.trim().length < 2) return setErr('Write the name, as on the pack.')
    if (!size.trim()) return setErr('Write the size, like 1 kg or 500 ml.')
    if (!(Number(cost) > 0)) return setErr('Write your price to Jholzo.')
    if (mrp && Number(cost) > Number(mrp)) return setErr('Your price can\'t be more than the MRP.')
    setBusy(true)
    try {
      await shopRequestItem({ file, name: name.trim(), size: size.trim(), mrp, cost, shop: 'ranjit' })
      onSent()
    } catch (e) {
      setErr(e.message)
    }
    setBusy(false)
  }
  return (
    <section className="mt-1 space-y-4">
      <p className={`${CARD} p-4 text-[15px] leading-snug`}>New item in your shop? Send it here. Jholzo checks it and puts it in the app.</p>
      <input ref={camera} type="file" accept="image/*" capture="environment" onChange={pick} className="hidden" />
      <input ref={gallery} type="file" accept="image/*" onChange={pick} className="hidden" />
      {preview ? (
        <div className="relative">
          <img src={preview} alt="New item" className="max-h-72 w-full rounded-3xl border border-[#efe3d3] bg-white object-contain" />
          <button type="button" onClick={() => camera.current?.click()} className="absolute bottom-3 right-3 flex h-11 items-center gap-1.5 rounded-full bg-black/70 px-4 text-sm font-bold text-white"><Camera size={17} /> Retake</button>
        </div>
      ) : (
        <div>
          <button type="button" onClick={() => camera.current?.click()} className="flex h-44 w-full flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-[#1b5e2c]/40 bg-[#e9f2e1] text-[#14532d] active:bg-[#dcebd1]">
            <Camera size={42} /><span className="text-lg font-black">Take a photo</span><span className="text-sm">Front of the pack, clear and straight</span>
          </button>
          <button type="button" onClick={() => gallery.current?.click()} className="mx-auto mt-2 flex h-11 items-center gap-1.5 text-[15px] font-bold text-[#14532d]"><ImagePlus size={18} /> Choose from gallery</button>
        </div>
      )}
      <label className="block"><span className="mb-1 block text-base font-black">Name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="e.g. Tata Salt" className={BOX} />
      </label>
      <div>
        <span className="mb-1 block text-base font-black">Size</span>
        <div className="flex flex-wrap gap-2">
          {SIZES.map((s) => <button key={s} type="button" aria-pressed={size === s} onClick={() => setSize(s)} className={`h-10 rounded-full border px-3.5 text-sm font-bold ${size === s ? 'border-[#1b5e2c] bg-[#1b5e2c] text-white' : 'border-[#e6d8c5] bg-[#fffcf6]'}`}>{s}</button>)}
        </div>
        <input value={size} onChange={(e) => setSize(e.target.value)} maxLength={30} placeholder="or write it, e.g. 200 g" aria-label="Size" className={`${BOX} mt-2 h-12 text-base`} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className="mb-1 block text-base font-black">MRP</span>
          <div className="relative"><span className={`absolute left-4 top-1/2 -translate-y-1/2 text-xl font-black ${GREY}`}>₹</span>
            <input inputMode="decimal" value={mrp} onChange={(e) => setMrp(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="On pack" className={`${BOX} pl-10`} /></div>
          <span className={`mt-1 block text-xs ${GREY}`}>Leave empty for fruits and loose items</span>
        </label>
        <label className="block"><span className="mb-1 block text-base font-black">Your price</span>
          <div className="relative"><span className={`absolute left-4 top-1/2 -translate-y-1/2 text-xl font-black ${GREY}`}>₹</span>
            <input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="To Jholzo" className={`${BOX} pl-10`} /></div>
        </label>
      </div>
      {err && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{err}</p>}
      <button type="button" disabled={busy} onClick={send} className={GREEN_BTN}><Send size={20} /> {busy ? 'Sending…' : 'Send to Jholzo'}</button>
    </section>
  )
}

const STATUS = { waiting: ['Waiting', 'bg-amber-100 text-amber-900'], added: ['In the app ✓', 'bg-[#c9f2d8] text-[#0b5a30]'], rejected: ['Not added', 'bg-red-100 text-red-800'] }

function Sent({ list }) {
  if (!list.length) return <p className={`${CARD} mt-2 p-6 text-center ${GREY}`}>Nothing sent yet. Use "Add new" for a new item.</p>
  return (
    <ul className="mt-1 space-y-2.5">
      {list.map((r) => (
        <li key={r.id} className={`${CARD} flex items-center gap-3 p-3`}>
          <Photo src={r.photo} className="h-16 w-16 rounded-2xl" />
          <span className="min-w-0 flex-1">
            <span className="block font-bold leading-tight">{r.name}</span>
            <span className={`block text-[13px] ${GREY}`}>{r.size}{r.mrp ? ` · MRP ${money(r.mrp)}` : ''} · you give {money(r.cost)}</span>
            <span className={`block text-xs ${GREY}`}>{timeAgo(r.created_at)}{r.owner_note ? ` · ${r.owner_note}` : ''}</span>
          </span>
          <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-black ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span>
        </li>
      ))}
    </ul>
  )
}

/* ---------- small parts ---------- */

function Photo({ src, dim, className }) {
  const [bad, setBad] = useState(false)
  if (!src || bad) return <span className={`flex shrink-0 items-center justify-center bg-[#f3e8d8] text-[#a08b6d] ${className}`}><PackageCheck size={22} /></span>
  return <img src={src} alt="" loading="lazy" decoding="async" onError={() => setBad(true)} className={`shrink-0 bg-white object-contain ${dim ? 'opacity-50 grayscale' : ''} ${className}`} />
}

function Sheet({ title, onClose, children }) {
  useEffect(() => {
    const key = (e) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', key)
    const was = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = was }
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} className="max-h-[92vh] w-full max-w-md space-y-3.5 overflow-y-auto rounded-t-[32px] bg-[#fdf3e7] p-5 pb-8 text-[#0f2e1e]">
        <div className="flex items-start gap-3">
          <h2 className="min-w-0 flex-1 text-2xl font-black leading-tight text-[#12452a]">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#e6ecd8]"><X size={22} strokeWidth={2.6} /></button>
        </div>
        {children}
      </div>
    </div>
  )
}
