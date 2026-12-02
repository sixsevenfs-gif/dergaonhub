import { useEffect, useRef, useState } from 'react'
import { Camera, Check, ChevronLeft, Clock, ImagePlus, LogIn, LogOut, Minus, PackagePlus, Plus, Power, Search, Send, ShieldCheck, Store, Tag, X } from 'lucide-react'
import Wordmark from '../../components/Wordmark.jsx'
import { btnAccent, btnOutline, card, cx, field } from '../../components/ui.js'
import { adminSignOut, listSurvey, supplierAddRequest, supplierItems, supplierSession, supplierSetRate, supplierSetShop, supplierSetStock, supplierShopState, supplierSignIn } from '../../lib/store.js'
import { useData } from '../../lib/useData.js'
import { compressImage } from '../../lib/image.js'
import { dateStr, fmtClock, rupee, timeAgo } from '../../lib/format.js'
import { UNIT_WORD } from '../../lib/supplierPrice.js'
import { DEMO_MODE } from '../../config.js'

// jholzo.com/supplier: the sabzi supplier's phone page (update 091). For each vegetable they write the rate
// they give Jholzo (per kg / piece) and mark it in or out of stock. The customer price is worked out by the
// database from the owner's markup; this page never shows it. A new item is only a request to the owner.
export default function Supplier() {
  const { data: session, error, reload } = useData(supplierSession)
  if (session === undefined && !error) return null
  if (!session?.role) return <SupplierLogin onDone={reload} denied={!!session?.email} />
  return <SupplierRun session={session} />
}

function SupplierLogin({ onDone, denied }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState(denied ? 'This login is not the Jholzo supplier.' : '')
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      await supplierSignIn(email, password)
      onDone()
    } catch (err) {
      setError(err.message === 'Invalid login credentials' ? 'Wrong email or password.' : err.message)
    }
    setBusy(false)
  }
  return (
    <main className="mx-auto min-h-screen max-w-sm px-4 pt-8 font-ui">
      <Wordmark />
      <form onSubmit={submit} className="mt-10 space-y-3">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-brand/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-brand">
          <ShieldCheck size={14} /> Sabzi supplier
        </span>
        <h1 className="text-2xl font-semibold leading-tight">Log in to update rates</h1>
        <p className="pb-2 text-sm text-muted">Only the supplier added by Jholzo can open this page.</p>
        <input type="email" required autoComplete="username" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
        <input type="password" required autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} className={field} />
        {error && <p className="text-sm text-red-700">{error}</p>}
        <button type="submit" disabled={busy} className={`${btnAccent} h-12`}><LogIn size={18} /> {busy ? 'Logging in...' : 'Log in'}</button>
      </form>
    </main>
  )
}

const today = dateStr()
const isToday = (iso) => !!iso && dateStr(new Date(iso)) === today
const money = (n) => (n == null ? '—' : rupee(Math.round(n * 100) / 100))
// The supplier writes the price of the smallest pack (500 g, as the shop sells it); the database keeps it per kg.
const basePack = (i) => i.packs[0] ?? { size: UNIT_WORD[i.unit] ?? 'kg', qty: 1 }
const packRate = (i) => (i.rate == null ? null : Math.round(i.rate * basePack(i).qty * 100) / 100)

function SupplierRun({ session }) {
  const { data: items, error, reload: reloadItems } = useData(supplierItems)
  const { data: shop, reload: reloadShop } = useData(supplierShopState)
  const reload = () => { reloadItems(); reloadShop() }
  const [tab, setTab] = useState('rates')
  const [toast, setToast] = useState('')
  useEffect(() => {
    if (!toast) return undefined
    const t = setTimeout(() => setToast(''), 2600)
    return () => clearTimeout(t)
  }, [toast])

  return (
    <main className="mx-auto min-h-screen max-w-md px-4 pb-28 pt-3 font-ui">
      <header className="flex h-12 items-center justify-between">
        <Wordmark />
        <div className="flex items-center gap-1">
          <span className="rounded-md bg-brand px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-white">Supplier</span>
          {!DEMO_MODE && (
            <button type="button" aria-label="Log out" title={session.email} onClick={async () => { await adminSignOut(); window.location.reload() }} className="flex h-11 w-10 items-center justify-center text-muted"><LogOut size={20} /></button>
          )}
        </div>
      </header>

      <nav className="sticky top-0 z-10 -mx-4 mt-2 bg-white/95 px-4 py-2 backdrop-blur">
        <div className="grid grid-cols-2 gap-1 rounded-2xl bg-mint p-1">
          {[['rates', 'Rates & stock', Tag], ['new', 'New item', PackagePlus]].map(([key, label, Icon]) => (
            <button key={key} type="button" onClick={() => { setTab(key); window.scrollTo({ top: 0 }) }} className={cx('flex h-12 items-center justify-center gap-1.5 rounded-xl text-[15px] font-semibold', tab === key ? 'bg-brand text-white shadow' : 'text-brand')}>
              <Icon size={17} /> {label}
            </button>
          ))}
        </div>
      </nav>

      {error && <p className="mt-4 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-700">{error.message}</p>}
      {tab === 'rates' && items && <Rates items={items} shop={shop} onChanged={reload} onToast={setToast} />}
      {tab === 'new' && <NewItem session={session} onToast={setToast} />}
      {tab === 'rates' && !items && !error && <p className="mt-10 text-center text-muted">Loading…</p>}

      {toast && (
        <div className="fixed inset-x-0 bottom-6 z-50 flex justify-center px-4" role="status">
          <span className="flex items-center gap-2 rounded-full bg-ink px-4 py-2.5 text-sm font-semibold text-white shadow-lg"><Check size={16} /> {toast}</span>
        </div>
      )}
    </main>
  )
}

const FILTERS = [['all', 'All'], ['old', 'Not updated today'], ['out', 'Out of stock']]

// The big Shop open / closed switch (update 093): closed puts every item out of stock in the apps; opening brings
// back the ones that were in stock.
function ShopSwitch({ shop, onChanged, onToast }) {
  const [busy, setBusy] = useState(false)
  if (!shop) return null
  const open = shop.open
  const flip = async () => {
    if (open && !window.confirm('Close the shop? Every item shows Out of stock in the app until you open it again.')) return
    setBusy(true)
    try {
      const r = await supplierSetShop(!open)
      onToast(open ? `Shop closed · ${r.changed} items out of stock` : `Shop open · ${r.changed} items back in stock`)
      onChanged()
    } catch (err) {
      onToast(err.message)
    }
    setBusy(false)
  }
  return (
    <button type="button" disabled={busy} onClick={flip} aria-pressed={open}
      className={cx('mt-2 flex w-full items-center gap-3 rounded-2xl p-4 text-left text-white shadow-lg active:scale-[.99] disabled:opacity-60', open ? 'bg-brand' : 'bg-red-600')}>
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/20">{open ? <Store size={24} /> : <Power size={24} />}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-xl font-bold leading-tight">{open ? 'Shop is OPEN' : 'Shop is CLOSED'}</span>
        <span className="block text-sm text-white/85">{open ? 'Customers can order your items. Tap to close the shop.' : 'All items show Out of stock. Tap to open the shop.'}</span>
      </span>
      <span className={cx('relative h-8 w-14 shrink-0 rounded-full', open ? 'bg-white/90' : 'bg-white/35')}>
        <span className={cx('absolute top-1 h-6 w-6 rounded-full shadow transition-all', open ? 'left-7 bg-brand' : 'left-1 bg-white')} />
      </span>
    </button>
  )
}

function Rates({ items, shop, onChanged, onToast }) {
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState('all')
  const [open, setOpen] = useState(null)
  const [busy, setBusy] = useState('')
  const done = items.filter((i) => isToday(i.updated_at)).length
  const out = items.filter((i) => !i.in_stock).length
  const shown = items.filter((i) =>
    (!q.trim() || i.name.toLowerCase().includes(q.trim().toLowerCase()))
    && (filter === 'old' ? !isToday(i.updated_at) : filter === 'out' ? !i.in_stock : true))

  const closed = shop?.open === false
  const toggleStock = async (i) => {
    if (closed) return onToast('The shop is closed. Open it first.')
    setBusy(i.name)
    try {
      await supplierSetStock(i.name, !i.in_stock)
      onToast(`${shortName(i.name)}: ${i.in_stock ? 'Out of stock' : 'In stock'}`)
      onChanged()
    } catch (err) {
      onToast(err.message)
    }
    setBusy('')
  }

  return (
    <section className="mt-2">
      <ShopSwitch shop={shop} onChanged={onChanged} onToast={onToast} />
      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        <Stat value={items.length} label="items" />
        <Stat value={`${done}/${items.length}`} label="updated today" good={done === items.length} />
        <Stat value={out} label="out of stock" warn={out > 0} />
      </div>

      <div className="relative mt-3">
        <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search: onion, aloo…" className={`${field} pl-10`} />
      </div>
      <div className="-mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-1">
        {FILTERS.map(([k, l]) => (
          <button key={k} type="button" onClick={() => setFilter(k)} className={cx('h-9 shrink-0 rounded-full border px-3.5 text-sm font-semibold', filter === k ? 'border-brand bg-brand text-white' : 'border-line bg-white text-ink')}>
            {l}
          </button>
        ))}
      </div>

      <ul className="mt-2 space-y-2.5">
        {shown.map((i) => (
          <li key={i.name} className={cx(card, 'overflow-hidden', !i.in_stock && 'bg-neutral-50')}>
            <button type="button" onClick={() => setOpen(i)} className="flex w-full items-center gap-3 p-3 text-left">
              <img src={i.photo} alt="" className={cx('h-[72px] w-[72px] shrink-0 rounded-xl border border-line bg-white object-cover', !i.in_stock && 'opacity-50 grayscale')} />
              <span className="min-w-0 flex-1">
                <span className="block text-[17px] font-semibold leading-tight">{i.name}</span>
                <span className="mt-0.5 block text-xs text-muted">{i.packs.map((k) => k.size).join(' · ')}</span>
                <span className={cx('mt-1 inline-flex items-center gap-1 text-xs font-semibold', isToday(i.updated_at) ? 'text-brand' : 'text-amber-700')}>
                  <Clock size={12} /> {i.updated_at ? (isToday(i.updated_at) ? `Today ${fmtClock(i.updated_at)}` : timeAgo(i.updated_at)) : 'No rate yet'}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block text-xl font-bold leading-tight">{money(packRate(i))}</span>
                <span className="block text-xs text-muted">per {basePack(i).size}</span>
              </span>
            </button>
            <div className="grid grid-cols-2 gap-2 border-t border-line p-2.5">
              <button type="button" onClick={() => setOpen(i)} className={`${btnOutline} h-11 text-sm`}><Tag size={16} /> Change rate</button>
              <button type="button" disabled={busy === i.name || closed} onClick={() => toggleStock(i)} aria-pressed={!i.in_stock}
                className={cx('flex h-11 items-center justify-center gap-1.5 rounded-2xl text-sm font-semibold disabled:opacity-50',
                  i.in_stock ? 'bg-mint text-brand' : 'bg-red-600 text-white')}>
                {i.in_stock ? <><Check size={16} /> In stock</> : <><X size={16} /> Out of stock</>}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {!shown.length && <p className="mt-10 text-center text-muted">{items.length ? 'Nothing here.' : 'No items yet. Jholzo will add them.'}</p>}
      <p className="mt-5 text-center text-xs text-muted">Tap <b>In stock</b> to switch an item off when you don't have it.</p>
      {open && <RateSheet item={open} onClose={() => setOpen(null)} onSaved={(msg) => { onToast(msg); onChanged(); setOpen(null) }} />}
    </section>
  )
}

function Stat({ value, label, good, warn }) {
  return (
    <div className={cx('rounded-2xl px-2 py-2.5', good ? 'bg-mint' : warn ? 'bg-red-50' : 'bg-neutral-100')}>
      <div className={cx('text-lg font-bold leading-tight', good ? 'text-brand' : warn ? 'text-red-700' : 'text-ink')}>{value}</div>
      <div className="text-[11px] leading-tight text-muted">{label}</div>
    </div>
  )
}

const shortName = (n) => n.replace(/\s*\(.*\)\s*/, '').trim() || n

// The new rate for one item, with + / − buttons and what each pack costs Jholzo at that rate.
function RateSheet({ item, onClose, onSaved }) {
  const base = basePack(item)
  const old = packRate(item)
  const [rate, setRate] = useState(old != null ? String(old) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef(null)
  useEffect(() => { input.current?.focus() }, [])
  const r = Number(rate)
  const unit = base.size
  const bump = (d) => setRate((v) => String(Math.max(0, Math.round(((Number(v) || 0) + d) * 100) / 100)))
  const change = old > 0 && r > 0 ? (r - old) / old : 0
  const save = async () => {
    setError('')
    if (!(r > 0)) return setError(`Write the rate for ${unit}.`)
    if (r === old) return onClose()
    if (Math.abs(change) >= 0.5 && !window.confirm(`${shortName(item.name)}: ${money(old)} → ${money(r)} for ${unit}. Is this right?`)) return
    setBusy(true)
    try {
      await supplierSetRate(item.name, r / base.qty)
      onSaved(`${shortName(item.name)}: ${money(r)} for ${unit} saved`)
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }
  return (
    <div className="fixed inset-0 z-40 flex items-end bg-black/40" onClick={onClose}>
      <div className="mx-auto max-h-[94vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-4 pb-[max(env(safe-area-inset-bottom),20px)]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <button type="button" onClick={onClose} className="flex h-10 items-center gap-1 text-sm font-semibold text-muted"><ChevronLeft size={18} /> Back</button>
          <span className="text-xs text-muted">Old rate: <b className="text-ink">{money(old)}</b> for {unit}</span>
        </div>
        <div className="mt-1 flex items-center gap-3">
          <img src={item.photo} alt="" className="h-20 w-20 shrink-0 rounded-2xl border border-line object-cover" />
          <div className="min-w-0">
            <div className="text-xl font-semibold leading-tight">{item.name}</div>
            <div className="text-sm text-muted">{item.packs.map((k) => k.size).join(' · ')}</div>
          </div>
        </div>

        <label htmlFor="rate" className="mt-4 mb-1 block text-sm font-semibold">New rate for Jholzo (₹ for {unit})</label>
        <div className="flex items-stretch gap-2">
          <button type="button" aria-label="Less ₹1" onClick={() => bump(-1)} className="flex w-14 shrink-0 items-center justify-center rounded-xl border border-line text-ink active:bg-mint"><Minus size={22} /></button>
          <div className="relative min-w-0 flex-1">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-2xl font-semibold text-muted">₹</span>
            <input id="rate" ref={input} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value.replace(/[^0-9.]/g, ''))}
              onKeyDown={(e) => e.key === 'Enter' && save()} placeholder="0" className={`${field} h-16 pl-10 text-3xl font-bold`} />
          </div>
          <button type="button" aria-label="More ₹1" onClick={() => bump(1)} className="flex w-14 shrink-0 items-center justify-center rounded-xl border border-line text-ink active:bg-mint"><Plus size={22} /></button>
        </div>
        <div className="mt-2 flex gap-2">
          {[-10, -5, 5, 10].map((d) => (
            <button key={d} type="button" onClick={() => bump(d)} className="h-10 flex-1 rounded-xl border border-line text-sm font-semibold active:bg-mint">{d > 0 ? `+${d}` : d}</button>
          ))}
        </div>

        {r > 0 && (
          <div className="mt-3 rounded-2xl bg-neutral-100 p-3">
            <p className="text-xs font-semibold text-muted">Jholzo pays you</p>
            <ul className="mt-1 space-y-0.5">
              {item.packs.map((k) => (
                <li key={k.product_id} className="flex justify-between text-[15px]"><span>{k.size}</span><b>{money((r / base.qty) * k.qty)}</b></li>
              ))}
            </ul>
            {Math.abs(change) >= 0.25 && (
              <p className={cx('mt-2 text-sm font-semibold', change > 0 ? 'text-red-700' : 'text-brand')}>
                {change > 0 ? '▲' : '▼'} {Math.round(Math.abs(change) * 100)}% {change > 0 ? 'more' : 'less'} than before. Check once.
              </p>
            )}
          </div>
        )}
        {error && <p className="mt-2 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-700">{error}</p>}
        <button type="button" onClick={save} disabled={busy} className={`${btnAccent} mt-4 h-14 text-lg`}>{busy ? 'Saving…' : <><Check size={20} /> Save rate</>}</button>
      </div>
    </div>
  )
}

const SIZES = ['250 g', '500 g', '1 kg', '1 pc', '1 bunch']

// A new item: photo, name, size and the rate for that size. Jholzo checks it and adds it (Admin → Wholesale prices).
function NewItem({ session, onToast }) {
  const { data: sent = [], reload } = useData(listSurvey)
  const mine = (sent ?? []).filter((s) => s.created_by === session.userId)
  const [photo, setPhoto] = useState('')
  const [name, setName] = useState('')
  const [size, setSize] = useState('500 g')
  const [rate, setRate] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const camera = useRef(null)
  const gallery = useRef(null)

  const pick = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy('photo')
    try {
      setPhoto(await compressImage(file, DEMO_MODE ? 900 : 1600, DEMO_MODE ? 120 : 400))
    } catch (err) {
      setError(err.message)
    }
    setBusy('')
  }
  const send = async () => {
    setError('')
    if (!photo) return setError('Take a photo first.')
    if (name.trim().length < 2) return setError('Write the name of the item.')
    if (!(Number(rate) > 0)) return setError(`Write your rate for ${size || 'one pack'}.`)
    setBusy('send')
    try {
      await supplierAddRequest({ shop: 'Sabzi supplier', name, size, rate, photo })
      setPhoto('')
      setName('')
      setRate('')
      onToast('Sent to Jholzo')
      reload()
    } catch (err) {
      setError(err.message)
    }
    setBusy('')
  }

  return (
    <section className="mt-2 space-y-4">
      <p className="rounded-xl bg-mint px-3 py-2 text-sm text-brand">Have something new? Send it here. Jholzo will check and add it to the app.</p>
      <input ref={camera} type="file" accept="image/*" capture="environment" onChange={pick} className="hidden" />
      <input ref={gallery} type="file" accept="image/*" onChange={pick} className="hidden" />
      {photo ? (
        <div className="relative">
          <img src={photo} alt="New item" className="max-h-72 w-full rounded-2xl border border-line bg-white object-contain" />
          <button type="button" onClick={() => camera.current?.click()} className="absolute bottom-3 right-3 flex h-10 items-center gap-1.5 rounded-full bg-black/70 px-4 text-sm font-semibold text-white"><Camera size={16} /> Retake</button>
        </div>
      ) : (
        <div>
          <button type="button" disabled={busy === 'photo'} onClick={() => camera.current?.click()} className="flex h-44 w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-brand/40 bg-mint/50 text-brand active:bg-mint">
            <Camera size={40} />
            <span className="text-lg font-semibold">{busy === 'photo' ? 'Getting photo…' : 'Take photo'}</span>
          </button>
          <button type="button" onClick={() => gallery.current?.click()} className="mx-auto mt-2 flex items-center gap-1.5 text-sm font-semibold text-brand"><ImagePlus size={16} /> Choose from gallery</button>
        </div>
      )}
      <div>
        <label htmlFor="nname" className="mb-1 block text-sm font-semibold">Name</label>
        <input id="nname" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Palak, Dhaniya, Lau" className={`${field} h-14 text-lg`} />
      </div>
      <div>
        <span className="mb-1 block text-sm font-semibold">Size</span>
        <div className="flex flex-wrap gap-2">
          {SIZES.map((s) => (
            <button key={s} type="button" onClick={() => setSize(s)} className={cx('h-10 rounded-full border px-4 text-sm font-semibold', size === s ? 'border-brand bg-brand text-white' : 'border-line bg-white')}>{s}</button>
          ))}
        </div>
      </div>
      <div>
        <label htmlFor="nrate" className="mb-1 block text-sm font-semibold">Your rate for {size}</label>
        <div className="relative">
          <span className="absolute left-4 top-1/2 -translate-y-1/2 text-xl font-semibold text-muted">₹</span>
          <input id="nrate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="0" className={`${field} h-14 pl-9 text-2xl font-semibold`} />
        </div>
      </div>
      {error && <p className="rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-700">{error}</p>}
      <button type="button" onClick={send} disabled={!!busy} className={`${btnAccent} h-14 text-lg`}>{busy === 'send' ? 'Sending…' : <><Send size={18} /> Send to Jholzo</>}</button>

      {mine.length > 0 && (
        <div>
          <h2 className="mt-4 text-sm font-semibold text-muted">Sent by you</h2>
          <ul className="mt-2 space-y-2">
            {mine.map((s) => (
              <li key={s.id} className={`${card} flex items-center gap-3 p-2.5`}>
                {s.photo_url ? <img src={s.photo_url} alt="" className="h-14 w-14 shrink-0 rounded-xl border border-line object-cover" /> : <span className="h-14 w-14 shrink-0 rounded-xl bg-line" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{s.details}</span>
                  <span className="block text-sm text-muted">{s.shop_price != null ? rupee(s.shop_price) : '—'}</span>
                </span>
                <span className={cx('shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold', s.done ? 'bg-mint text-brand' : 'bg-amber-100 text-amber-800')}>{s.done ? 'Added ✓' : 'Waiting'}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
