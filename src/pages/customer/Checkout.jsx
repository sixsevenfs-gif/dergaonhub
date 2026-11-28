import { useEffect, useRef, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { ArrowLeft, BadgePercent, Banknote, BookUser, Building2, Clock, Gift, Hash, House, Keyboard, Landmark, LocateFixed, MapPin, Phone, PhoneCall, Repeat, Route, Smartphone, Ticket, TriangleAlert, User, UserRound, WalletMinimal, Zap } from 'lucide-react'
import Wordmark from '../../components/Wordmark.jsx'
import GlassTabs from '../../components/GlassTabs.jsx'
import LocationPicker from '../../components/LocationPicker.jsx'
import OutOfArea from '../../components/OutOfArea.jsx'
import { btnAccent, card, cx } from '../../components/ui.js'
import { codAllowed, currentCustomer, customerSignIn, myWallet, nextDeliveryDate, phoneVerified, placeOrder } from '../../lib/store.js'
import { activeGifts, clearRefCode, savedRefCode, validTill, walletPlan, walletRules } from '../../lib/wallet.js'
import OtpSheet from '../../components/OtpSheet.jsx'
import { useData } from '../../lib/useData.js'
import { useCart } from '../../lib/cart-context.js'
import { cleanPhone, fmtTime, nameProblem, phoneProblem, rupee, slotDate, slotText, slotWords } from '../../lib/format.js'
import { useCartDetails } from '../../lib/useCartDetails.js'
import { GPS_GOOD_M, GPS_WORST_M, accuracyText, currentPosition, deliveryQuote, deliveryRules, expressStatus, expressTimeText, packagingFee, quickDelivery, quickHoursText, quickOpenNow, validPoint } from '../../lib/delivery.js'
import { getSavedDetails, getSavedLocation, getSavedReceiver, placeName, saveDetails, saveLocation, saveReceiver } from '../../lib/customerLocation.js'

function InputRow({ icon: Icon, label, children, action }) {
  return (
    <label className="flex items-center gap-3 rounded-xl border border-line px-3 py-2 focus-within:border-brand">
      <Icon size={20} className="shrink-0 text-muted" />
      <span className="flex-1">
        <span className="block text-xs text-muted">{label}</span>
        {children}
      </span>
      {action}
    </label>
  )
}

const Radio = ({ on }) => (
  <span className={cx('h-5 w-5 shrink-0 rounded-full border-2', on ? 'border-brand bg-[radial-gradient(circle,#1F6B3A_45%,transparent_50%)]' : 'border-line')} />
)

const inputCls = 'w-full bg-transparent text-ink placeholder:text-muted/60 focus:outline-none'

// Android Chrome can open the phone's contacts; elsewhere the button is hidden.
const canPickContact = typeof navigator !== 'undefined' && 'contacts' in navigator && typeof window !== 'undefined' && 'ContactsManager' in window
// Phone or tablet: the checkout map then moves with two fingers (LocationPicker twoFinger).
const touchScreen = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches

async function pickContact() {
  const [c] = await navigator.contacts.select(['name', 'tel'], { multiple: false })
  if (!c) return null
  return { name: c.name?.[0] ?? '', phone: cleanPhone(c.tel?.[0] ?? '').slice(-10) }
}

// Address typed by hand (map not working), in parts so the rider can find the door. Saved for next time.
const EMPTY_PARTS = { house: '', floor: '', building: '', road: '', landmark: '', town: 'Dergaon', pin: '' }

// "12, Floor 1, Chetry Bhawan, NH37 Ward 3, Near Dergaon Bazaar, Dergaon 785614"
function joinAddress(p) {
  const landmark = p.landmark.trim().replace(/^near\s+/i, '')
  return [
    p.house.trim(),
    p.floor.trim() && `Floor ${p.floor.trim()}`,
    p.building.trim(),
    p.road.trim(),
    landmark && `Near ${landmark}`,
    [p.town.trim(), p.pin.trim()].filter(Boolean).join(' '),
  ].filter(Boolean).join(', ')
}

const FOR_OPTIONS = [
  { value: 'me', label: 'For me', icon: User },
  { value: 'other', label: 'For someone else', icon: Gift },
]

export default function Checkout() {
  const { clear } = useCart()
  const { cart, store, lines, subtotal, savings, problems, ready } = useCartDetails()
  const [forWho, setForWho] = useState('me')
  const other = forWho === 'other'
  // The customer (the person ordering).
  const [form, setForm] = useState(() => {
    const saved = getSavedDetails()
    const me = currentCustomer()
    return { name: me?.name || saved.name || '', phone: me?.phone || saved.phone || '', address: saved.address ?? '', parts: { ...EMPTY_PARTS, ...saved.parts } }
  })
  // The receiver, when ordering for someone else (last one is remembered).
  const [receiver, setReceiver] = useState(() => {
    const r = getSavedReceiver()
    return { name: r.name ?? '', phone: r.phone ?? '', address: r.address ?? '', parts: { ...EMPTY_PARTS, ...r.parts } }
  })
  const [myLocation, setMyLocationState] = useState(() => getSavedLocation() ?? (validPoint(getSavedDetails().location) ? getSavedDetails().location : null))
  const [theirLocation, setTheirLocation] = useState(() => (validPoint(getSavedReceiver().location) ? getSavedReceiver().location : null))
  const location = other ? theirLocation : myLocation
  const [here, setHere] = useState(null)
  const [focus, setFocus] = useState(0)
  // My own pin is remembered for the header and My account too; the receiver's is not.
  const setMyLocation = (p) => {
    setMyLocationState(p)
    saveLocation(p, getSavedLocation()?.label ?? '')
    placeName(p).then((label) => label && saveLocation(p, label))
  }
  const setLocation = (p) => (other ? setTheirLocation(p) : setMyLocation(p))
  const [locating, setLocating] = useState(false)
  const [locError, setLocError] = useState('')
  const [accuracy, setAccuracy] = useState(null) // ±metres of the last phone location (while finding: best so far)
  // Map or phone location not working: type the address and pick an area instead (we call to confirm).
  const [manual, setManual] = useState(false)
  const [payment, setPayment] = useState('cash')
  const [substitute, setSubstitute] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [placed, setPlaced] = useState(null)
  const [otpFor, setOtpFor] = useState(null) // phone waiting for its OTP
  const otpSkipped = useRef(false) // the SMS service is down and OTP switched itself off
  const [useWallet, setUseWallet] = useState(true)
  const [wantExpress, setWantExpress] = useState(false)
  const [refCode, setRefCode] = useState(savedRefCode)
  const formRef = useRef(null)

  // The first usable reading places the pin at once (distance and charge show, nobody waits for the GPS);
  // better readings move the blue dot, and the best one moves the pin at the end. Rough readings (over
  // GPS_WORST_M) only show as "±m". Once the customer moves the map, the pin stays where they put it.
  const handMoved = useRef(false)
  const locate = async () => {
    setLocating(true)
    setLocError('')
    setAccuracy(null)
    handMoved.current = false
    let placed = false
    const progress = (p) => {
      setAccuracy(p.accuracy)
      if (p.accuracy > GPS_WORST_M) return
      setHere(p)
      if (placed || handMoved.current) return
      placed = true
      setLocation({ lat: p.lat, lng: p.lng })
      setFocus((n) => n + 1)
    }
    try {
      const p = await currentPosition({ onProgress: progress })
      setHere(p)
      if (handMoved.current) {
        setAccuracy(null)
      } else {
        setAccuracy(p.accuracy)
        setLocation({ lat: p.lat, lng: p.lng })
        setFocus((n) => n + 1)
      }
    } catch (err) {
      setAccuracy(null)
      setLocError(err.denied ? `Location is off for this site. Move the map${touchScreen ? ' with two fingers' : ''} to put the pin on the home.` : err.message)
    }
    setLocating(false)
  }
  // Moving the map by hand: the pin is now where the customer put it, not the phone's reading.
  const setLocationByHand = (p) => {
    handMoved.current = true
    setAccuracy(null)
    setLocation(p)
  }

  // Ask for the phone's location as soon as checkout opens (unless one was saved last time).
  useEffect(() => {
    if (!myLocation) locate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Real delivery day: a full evening moves orders to the next free day.
  const { data: deliveryDay } = useData(nextDeliveryDate)

  // A number blocked (2 cancelled orders, update 037) can't order; the database checks this again.
  const [codOk, setCodOk] = useState(true)
  const phonesKey = forWho === 'other' ? `${receiver.phone}|${form.phone}` : form.phone
  useEffect(() => {
    let live = true
    Promise.all(phonesKey.split('|').map((ph) => codAllowed(ph))).then((all) => {
      if (!live) return
      const ok = all.every(Boolean)
      setCodOk(ok)
      if (!ok) setPayment((p) => (p === 'cash' ? 'upi_now' : p))
    })
    return () => {
      live = false
    }
  }, [phonesKey])

  // Jholzo Money and the invite code belong to the person ordering (update 017; null before it).
  const { data: wallet } = useData(() => myWallet(form.phone), [cleanPhone(form.phone)])

  // Checked first: clearing the cart after placing must not bounce back to the empty cart.
  if (placed) return <Navigate to={`/order/${placed}`} replace />
  if (!ready) return null
  if (!lines.length || problems.length || subtotal < store.min_order) return <Navigate to="/cart" replace />

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const setR = (k) => (e) => setReceiver({ ...receiver, [k]: e.target.value })
  // Address fields belong to whoever receives the order.
  const addr = other ? receiver : form
  const setAddr = other ? setR : set
  const setPart = (k) => (e) => {
    const update = (x) => ({ ...x, parts: { ...x.parts, [k]: e.target.value } })
    if (other) setReceiver(update)
    else setForm(update)
  }
  // Express (within the hour) only while it is switched on and open; otherwise the evening slot.
  const ex = expressStatus(store, new Date(), subtotal)
  // 30-minute delivery: every order goes as the free Express (no choice); otherwise as the customer picked.
  const quick = quickDelivery(store)
  const express = quick || (wantExpress && ex.ok)
  const dRules = deliveryRules(store)
  const quote = deliveryQuote(store, manual ? null : location, subtotal, express, { manual })
  const fee = quote && !quote.tooFar ? quote.fee : null
  const packaging = packagingFee(store, subtotal)
  const fullTotal = Math.round((subtotal + (fee ?? 0) + packaging) * 100) / 100
  const rules = walletRules(store)
  const walletBalance = wallet && !wallet.locked ? wallet.balance : 0
  // Invite code box: only for a number with no orders yet (the database checks this again).
  const showInvite = !!wallet && rules.on && (wallet.locked || (!wallet.has_orders && !wallet.referred))
  // An invite code takes the friend's reward off this order right away, from the minimum order (update 058).
  const inviteCode = showInvite ? refCode.trim() : ''
  const inviteShort = inviteCode && subtotal < rules.minOrder ? Math.round((rules.minOrder - subtotal) * 100) / 100 : 0
  const invite = inviteCode && !inviteShort ? Math.min(rules.friendReward, subtotal) : 0
  const afterInvite = Math.round((fullTotal - invite) * 100) / 100
  // Gift money first (items only, from its minimum), then rewards up to the per-order limit (update 051).
  const plan = walletPlan(wallet, store, subtotal, afterInvite, subtotal - invite)
  const walletUse = useWallet ? plan.use : 0
  const gifts = activeGifts(wallet)
  const total = Math.round((afterInvite - walletUse) * 100) / 100
  // Pay now by UPI needs the store's UPI ID and UPI switched on (Settings, update 035). While it works, orders
  // above cod_limit are paid online first (update 039); with UPI off, Cash on Delivery takes any amount.
  const upiOn = store.upi_on !== false
  const canPayNow = !!store.upi_id && upiOn
  const overLimit = canPayNow && store.cod_limit != null && total > store.cod_limit
  const method = overLimit ? 'upi_now' : payment === 'upi_now' && !canPayNow ? 'cash' : payment
  const firstName = receiver.name.trim().split(' ')[0]

  const fromContacts = async () => {
    try {
      const c = await pickContact()
      if (c) setReceiver({ ...receiver, name: c.name || receiver.name, phone: c.phone || receiver.phone })
    } catch {
      // closed the contact list
    }
  }

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    const problem = nameProblem(form.name) || phoneProblem(form.phone) ||
      (other && (nameProblem(receiver.name).replace('your', 'their') || phoneProblem(receiver.phone).replace('number', 'number for them')))
    if (problem) {
      setError(problem)
      return
    }
    if (other && cleanPhone(receiver.phone) === cleanPhone(form.phone)) {
      setError("The receiver's number is the same as yours. Choose \"For me\", or enter their number.")
      return
    }
    if (manual) {
      const p = addr.parts
      if (!p.road.trim() || !p.landmark.trim() || !p.town.trim()) {
        setError('Fill in the road / locality, a landmark and the town, so our rider can find the door.')
        return
      }
      if (p.pin.trim() && !/^\d{6}$/.test(p.pin.trim())) {
        setError('PIN code has 6 digits. Leave it empty if you are not sure.')
        return
      }
    }
    if (quick && !quickOpenNow(store)) {
      setError(`We deliver from ${quickHoursText(store)}. Please place your order then.`)
      return
    }
    const address = manual ? joinAddress(addr.parts) : addr.address
    // OTP once per new phone: the number of the person ordering, before placing the order.
    if (store.otp_required && !otpSkipped.current && !(await phoneVerified(form.phone))) {
      setOtpFor(cleanPhone(form.phone))
      return
    }
    setBusy(true)
    try {
      const order = await placeOrder({
        lines: lines.map((l) => ({ productId: l.id, qty: l.qty, note: l.note })),
        ...(other ? { ...receiver, orderer: { name: form.name, phone: form.phone } } : form),
        address,
        // No area to choose: the pin (or the typed address) says where. The database still wants one of the store's areas.
        area: store.delivery_area[0] ?? '',
        location: manual ? null : location,
        note: cart.note,
        payment_method: method,
        allow_substitute: substitute,
        use_wallet: walletUse > 0,
        express,
        ref_code: showInvite ? refCode : '',
      })
      if (showInvite && refCode) clearRefCode()
      if (other) {
        saveDetails({ name: form.name, phone: form.phone })
        saveReceiver({ ...receiver, address, location })
      } else {
        saveDetails({ ...form, address })
      }
      // "Order placed" on WhatsApp, if the admin has switched on automatic messages. It never blocks the order.
      // The phone of the person ordering becomes the login, so "My orders" works right away.
      await customerSignIn(form.phone, form.name)
      setPlaced(order.order_number)
      clear()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto min-h-screen max-w-md px-4 pb-10 pt-4">
      <header className="flex h-12 items-center justify-between">
        <Wordmark />
        <Link to="/cart" className="flex items-center gap-2 text-muted"><ArrowLeft size={20} /> Back</Link>
      </header>
      <h1 className="mt-5 text-2xl font-semibold">Checkout</h1>
      <p className="text-muted">{other ? 'Send groceries to your family or friends in Dergaon' : 'Fill in your details and place your order'}</p>

      <GlassTabs options={FOR_OPTIONS} value={forWho} onChange={setForWho} className="mt-4" />

      {otpFor && (
        <OtpSheet
          phone={otpFor}
          onClose={() => setOtpFor(null)}
          onVerified={(skipped) => {
            otpSkipped.current = !!skipped
            setOtpFor(null)
            formRef.current?.requestSubmit() // verified: place the order now
          }}
        />
      )}

      <form ref={formRef} onSubmit={submit} className="mt-3 space-y-3">
        {other && (
          <p className="flex gap-3 rounded-2xl border border-brand/30 bg-brand/[0.06] p-3 text-sm leading-snug">
            <Gift size={20} className="mt-0.5 shrink-0 text-brand" />
            <span>Living outside Dergaon? Order here and we deliver to them. <span className="text-muted">You get the order updates; our rider calls them at delivery.</span></span>
          </p>
        )}

        <section className={`${card} space-y-3 p-3`}>
          <h2 className="px-1 pt-1 font-semibold">Your details</h2>
          <InputRow icon={User} label={other ? 'Your name' : 'Name'}>
            <input required value={form.name} onChange={set('name')} placeholder="Your name" autoComplete="name" className={inputCls} />
          </InputRow>
          <InputRow icon={Phone} label={other ? 'Your phone (for order updates)' : 'Phone'}>
            <input required value={form.phone} onChange={set('phone')} placeholder="10 digit mobile number" inputMode="numeric" autoComplete="tel" className={inputCls} />
          </InputRow>
        </section>

        {other && (
          <section className={`${card} space-y-3 p-3`}>
            <h2 className="px-1 pt-1 font-semibold">Who will receive it?</h2>
            <InputRow
              icon={UserRound}
              label="Their name"
              action={canPickContact && (
                <button type="button" onClick={fromContacts} className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-brand/50 px-3 text-xs font-semibold text-brand">
                  <BookUser size={15} /> Contacts
                </button>
              )}
            >
              <input required value={receiver.name} onChange={setR('name')} placeholder="e.g. Maa, Ritu Das" autoComplete="off" className={inputCls} />
            </InputRow>
            <InputRow icon={Phone} label="Their phone (rider will call)">
              <input required value={receiver.phone} onChange={setR('phone')} placeholder="10 digit mobile number" inputMode="numeric" autoComplete="off" className={inputCls} />
            </InputRow>
          </section>
        )}

        <section className={`${card} space-y-3 p-3`}>
          <h2 className="px-1 pt-1 font-semibold">{other ? 'Their address' : 'Delivery address'}</h2>
          {manual ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <InputRow icon={House} label="House / Flat no.">
                  <input value={addr.parts.house} onChange={setPart('house')} placeholder="Optional" autoComplete="off" className={inputCls} />
                </InputRow>
                <InputRow icon={Building2} label="Floor">
                  <input value={addr.parts.floor} onChange={setPart('floor')} placeholder="Optional" autoComplete="off" className={inputCls} />
                </InputRow>
              </div>
              <InputRow icon={Building2} label="Building / House name">
                <input value={addr.parts.building} onChange={setPart('building')} placeholder="Optional, e.g. Chetry Bhawan" autoComplete="off" className={inputCls} />
              </InputRow>
              <InputRow icon={Route} label="Road / Locality / Ward *">
                <input required value={addr.parts.road} onChange={setPart('road')} placeholder="e.g. NH37, Ward 3, Shantipur" autoComplete={other ? 'off' : 'address-line1'} className={inputCls} />
              </InputRow>
              <InputRow icon={Landmark} label="Landmark *">
                <input required value={addr.parts.landmark} onChange={setPart('landmark')} placeholder="e.g. near Dergaon Bazaar, opp. school" autoComplete="off" className={inputCls} />
              </InputRow>
              <div className="grid grid-cols-2 gap-3">
                <InputRow icon={MapPin} label="Town / Village *">
                  <input required value={addr.parts.town} onChange={setPart('town')} placeholder="Dergaon" autoComplete={other ? 'off' : 'address-level2'} className={inputCls} />
                </InputRow>
                <InputRow icon={Hash} label="PIN code">
                  <input value={addr.parts.pin} onChange={setPart('pin')} placeholder="Optional" inputMode="numeric" maxLength={6} autoComplete={other ? 'off' : 'postal-code'} className={inputCls} />
                </InputRow>
              </div>
              <p className="px-1 text-xs text-muted">* needed. No house number? Leave it empty and give a clear landmark.</p>
              <p className="flex gap-3 rounded-xl border border-brand/30 bg-brand/[0.06] p-3 text-sm leading-snug">
                <PhoneCall size={18} className="mt-0.5 shrink-0 text-brand" />
                <span>No map needed. We will call {other ? 'them' : 'you'} to confirm the address before delivery.</span>
              </p>
              <button type="button" onClick={() => setManual(false)} className="w-full text-center text-sm font-semibold text-brand underline underline-offset-4">
                Use the map instead
              </button>
            </>
          ) : (
          <>
          <div className="relative overflow-hidden rounded-2xl border border-line">
            {/* A new map when switching between me and them, so each starts at its own pin. */}
            <LocationPicker
              key={forWho}
              value={location}
              onChange={setLocationByHand}
              start={store.location}
              home={store.location}
              here={here}
              focus={focus}
              fixedPin
              twoFinger
              zoomButtons
              pinLabel={location ? (other ? 'Their order comes here' : 'Your order comes here') : ''}
              className="h-64 [&_.leaflet-bottom]:mb-0"
            />
            <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center px-3">
              <p className="rounded-full bg-white/95 px-3 py-1 text-center text-[11px] font-semibold text-ink shadow-md">
                {touchScreen ? 'Use two fingers to move the map' : `Move the map to place the pin on ${other ? 'their' : 'your'} door`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={locate}
            disabled={locating}
            className="flex min-h-12 w-full items-center justify-center gap-2.5 rounded-xl bg-brand px-4 text-[15px] font-semibold text-white shadow-[0_6px_16px_rgb(31_107_58/0.35)] active:scale-[.99] disabled:opacity-90"
          >
            <span className="relative flex h-6 w-6 items-center justify-center">
              {!locating && <span className="absolute inset-0 animate-ping rounded-full bg-white/40" />}
              <LocateFixed size={20} className={cx('relative', locating && 'animate-spin [animation-duration:2s]')} />
            </span>
            {locating ? (accuracy ? (accuracy <= GPS_WORST_M && location ? `Improving location... ±${accuracy} m` : `Getting location... ±${accuracy} m`) : 'Finding you...') : other ? 'I am at their home: use my location' : 'Use my current location'}
          </button>
          {locError && <p className="px-1 text-xs text-orange-700">{locError}</p>}
          {!locating && !locError && accuracy != null && (
            <p className={cx('px-1 text-xs', accuracy <= GPS_GOOD_M ? 'text-emerald-700' : 'font-semibold text-orange-700')}>{accuracyText(accuracy)}</p>
          )}
          <button
            type="button"
            onClick={() => setManual(true)}
            className={cx('flex w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold', locError || !location ? 'h-11 border border-brand/60 text-brand' : 'h-8 text-muted underline underline-offset-4')}
          >
            <Keyboard size={16} /> Map not working? Enter address manually
          </button>
          </>
          )}
          {!manual && (
            <InputRow icon={MapPin} label="Address / Landmark">
              <input required value={addr.address} onChange={setAddr('address')} placeholder="House no., area, landmark..." autoComplete={other ? 'off' : 'street-address'} className={inputCls} />
            </InputRow>
          )}


          {manual ? null : !location ? (
            <p className="rounded-xl bg-black/5 p-3 text-sm text-muted">Set the pin on the map to see the delivery charge.</p>
          ) : quote.tooFar ? (
            <OutOfArea location={location} label={other ? '' : getSavedLocation()?.label} km={quote.km} compact={other} />
          ) : (
            <div className="flex items-center gap-3 rounded-xl border border-line bg-black/[0.03] p-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand/15 text-brand"><Route size={21} /></span>
              <span className="flex-1">
                <span className="block font-semibold">{quote.km} km from our store</span>
                <span className="text-xs text-muted">Road distance to the pin</span>
              </span>
              <span className="text-xs font-semibold text-brand">We deliver here ✓</span>
            </div>
          )}

          {quick ? (
            // 30-minute delivery: one line, no choice and no extra charge.
            <div className="space-y-2">
              <h3 className="px-1 pt-1 text-sm font-semibold">Delivery</h3>
              <div className={cx('flex w-full items-center gap-3 rounded-xl border p-3', quickOpenNow(store) ? 'border-brand bg-mint-soft' : 'border-line opacity-70')}>
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-mint text-brand"><Zap size={20} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">Delivery in {expressTimeText(dRules.expressMinutes)}</span>
                  <span className="block text-xs text-muted">{quickOpenNow(store) ? 'A rider brings it straight to you' : `We deliver ${quickHoursText(store)}. Please order then.`}</span>
                </span>
                <span className="shrink-0 text-right text-sm font-semibold">
                  {quote && !quote.tooFar ? (quote.free ? <span className="text-brand">FREE</span> : rupee(quote.fee)) : ''}
                </span>
              </div>
            </div>
          ) : (
          <div className="space-y-2">
            <h3 className="px-1 pt-1 text-sm font-semibold">When should we deliver?</h3>
            <button type="button" onClick={() => setWantExpress(false)} className={cx('flex w-full items-center gap-3 rounded-xl border p-3 text-left', !express ? 'border-brand bg-mint-soft' : 'border-line')}>
              <Radio on={!express} />
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-mint text-brand"><Clock size={20} /></span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">Evening · {slotText(deliveryDay ?? slotDate(store), store)}</span>
                {deliveryDay && deliveryDay > slotDate(store) ? (
                  <span className="block text-xs text-orange-700">We are facing heavy traffic today, so we will deliver your order {slotWords(deliveryDay, store)}.</span>
                ) : (
                  <span className="block text-xs text-muted">Orders after {fmtTime(store.cutoff_time)} come the next evening</span>
                )}
              </span>
              <span className="shrink-0 text-right text-sm font-semibold">
                {quote && !quote.tooFar ? (quote.free ? <span className="text-brand">FREE</span> : rupee(quote.eveningFee)) : ''}
              </span>
            </button>
            <button type="button" disabled={!ex.ok} onClick={() => setWantExpress(true)} className={cx('flex w-full items-center gap-3 rounded-xl border p-3 text-left', express ? 'border-brand bg-mint-soft' : 'border-line', !ex.ok && 'opacity-55')}>
              <Radio on={express} />
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#FFF4D6] text-[#B7791F]"><Zap size={20} /></span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">Express · rider leaves in {expressTimeText(dRules.expressMinutes)}</span>
                <span className="block text-xs text-muted">
                  {ex.ok ? "Comes straight to you. Late? Express is free" : ex.off ? 'Not available right now' : ex.minOrder ? `For orders of ${rupee(ex.minOrder)} or more` : `Available ${fmtTime(ex.from)} – ${fmtTime(ex.until)}`}
                </span>
              </span>
              <span className="shrink-0 text-sm font-semibold">+{rupee(dRules.expressFee)}</span>
            </button>
          </div>
          )}

          {quote && !quote.tooFar && quote.next && quote.next.save > 0 && (
            <Link to="/" className="flex items-center gap-3 rounded-xl bg-mint p-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-xl">💡</span>
              <span className="flex-1 text-sm">
                <span className="block font-semibold text-brand">
                  Add {rupee(quote.next.addMore)} more{quote.eveningFee - quote.next.save === 0 ? ' for FREE delivery' : `, save ${rupee(quote.next.save)} on delivery`}
                </span>
                <span className="text-xs text-muted">Evening delivery: {rupee(dRules.smallFee)} below {rupee(dRules.smallBelow)}, {store.free_delivery ? 'FREE' : rupee(dRules.midFee)} up to {rupee(dRules.freeAbove - 1)}, FREE from {rupee(dRules.freeAbove)}</span>
              </span>
              <span className="shrink-0 rounded-full bg-brand px-3 py-1.5 text-xs font-semibold text-white">Add items</span>
            </Link>
          )}
        </section>

        <button type="button" onClick={() => setSubstitute(!substitute)} className={`${card} flex w-full items-center gap-3 p-4 text-left`}>
          <Repeat size={22} className="shrink-0 text-muted" />
          <span className="flex-1">
            <span className="block font-semibold">If this brand isn't available, a similar brand is OK</span>
            <span className="text-xs text-muted">Same type and size, about the same price</span>
          </span>
          <span className={cx('relative h-7 w-12 shrink-0 rounded-full transition-colors', substitute ? 'bg-brand' : 'bg-black/20')}>
            <span className={cx('absolute top-0.5 h-6 w-6 rounded-full bg-white transition-all', substitute ? 'left-[22px]' : 'left-0.5 bg-white')} />
          </span>
        </button>

        <section className={`${card} space-y-2 p-3`}>
          <h2 className="px-1 pt-1 font-semibold">Payment method</h2>
          {overLimit && (
            <p className="px-1 text-xs font-medium text-brand">Orders above {rupee(store.cod_limit)} are paid online now by UPI.</p>
          )}
          {[
            ...(store.upi_id || !upiOn ? [['upi_now', Zap, 'Pay now by UPI', other ? 'You pay now with GPay, PhonePe or Paytm' : 'GPay, PhonePe, Paytm or any UPI app']] : []),
            ['cash', Banknote, 'Cash on delivery', !upiOn ? (other ? `${firstName || 'They'} pay cash at the door` : 'Pay cash on delivery') : other ? `${firstName || 'They'} pay cash / UPI at the door` : 'Pay cash / UPI on delivery'],
          ].map(([value, Icon, title, note]) => {
            const noCod = value === 'cash' && !codOk
            const upiOff = value === 'upi_now' && !upiOn
            const off = noCod || upiOff || (overLimit && value === 'cash')
            return (
              <button key={value} type="button" disabled={off} onClick={() => setPayment(value)} className={cx('flex w-full items-center gap-3 rounded-xl border p-3 text-left', method === value ? 'border-brand' : 'border-line', off && 'opacity-50')}>
                <Radio on={method === value} />
                <Icon size={24} />
                <span>
                  <span className="block font-semibold">{title}</span>
                  {noCod ? (
                    <span className="text-xs text-red-700">This number is blocked from ordering. Please call us.</span>
                  ) : upiOff ? (
                    <span className="text-xs font-semibold text-orange-700">Temporarily unavailable. Please choose Cash on Delivery.</span>
                  ) : off ? (
                    <span className="text-xs text-muted">Only for orders up to {rupee(store.cod_limit)}</span>
                  ) : (
                    <span className="text-xs text-muted">{note}</span>
                  )}
                </span>
              </button>
            )
          })}
          {method === 'cash' && codOk && (
            <p className="flex gap-2 rounded-xl border border-orange-300 bg-orange-50 p-3 text-xs font-medium text-orange-900">
              <TriangleAlert size={16} className="shrink-0 text-orange-600" />
              <span>Please order only if you will take it. If Cash on Delivery orders from this number are cancelled or not taken 2 times, the number is <b>permanently blocked</b> from ordering on Jholzo.</span>
            </p>
          )}
        </section>

        {(walletBalance > 0 || showInvite) && (
          <section className={`${card} space-y-3 p-4`}>
            {walletBalance > 0 && (
              <button type="button" onClick={() => setUseWallet(!useWallet)} className="flex w-full items-center gap-3 text-left">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-mint text-brand"><WalletMinimal size={20} /></span>
                <span className="flex-1">
                  <span className="block font-semibold">Use Jholzo Money</span>
                  <span className="block text-xs text-muted">
                    {plan.use > 0 ? <><b className="text-brand">{rupee(plan.use)} off</b> this order · balance {rupee(walletBalance)}</> : <>Balance {rupee(walletBalance)}</>}
                  </span>
                  {gifts.length > 0 && (
                    <span className="block text-[11px] text-muted">Gift money is for items · valid till {validTill(gifts[0].expires_at)}</span>
                  )}
                  {Number(wallet?.general_balance) > 0 && (
                    <span className="block text-[11px] text-muted">Reward money: up to {rupee(rules.maxPerOrder)} per order</span>
                  )}
                </span>
                <span className={cx('relative h-7 w-12 shrink-0 rounded-full transition-colors', useWallet ? 'bg-brand' : 'bg-black/20')}>
                  <span className={cx('absolute top-0.5 h-6 w-6 rounded-full bg-white transition-all', useWallet ? 'left-[22px]' : 'left-0.5')} />
                </span>
              </button>
            )}
            {useWallet && plan.nudge && (
              <Link to="/cart" className="flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3">
                <Gift size={20} className="shrink-0 text-amber-700" />
                <span className="flex-1 text-sm">
                  <span className="block font-semibold text-amber-900">Add {rupee(plan.nudge.need)} more to use your {rupee(plan.nudge.amount)} Jholzo Money</span>
                  <span className="text-xs text-amber-800">Add a few more items and save {rupee(plan.nudge.amount)} on this order.</span>
                </span>
              </Link>
            )}
            {showInvite && (
              <InputRow icon={Ticket} label={`Invite code (first order) · ${rupee(rules.friendReward)} off right away`}>
                <input
                  value={refCode}
                  onChange={(e) => setRefCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                  placeholder="e.g. RAHUL482"
                  maxLength={12}
                  className={`${inputCls} font-semibold tracking-wider`}
                />
                {inviteShort > 0 && (
                  <span className="mt-1 block text-xs font-medium text-orange-700">
                    Add {rupee(inviteShort)} more to use the code (orders of {rupee(rules.minOrder)} or more).
                  </span>
                )}
              </InputRow>
            )}
          </section>
        )}

        <section className={`${card} p-4`}>
          <h2 className="font-semibold">Bill summary</h2>
          <div className="mt-2 flex justify-between text-muted"><span>Items ({lines.reduce((s, l) => s + l.qty, 0)})</span><span>{rupee(subtotal)}</span></div>
          <div className="mt-1 flex justify-between text-muted">
            <span>Delivery charge</span>
            <span>
              {fee === null ? 'Set the pin' : quote.free ? (
                <>{quote.fullFee > 0 && <s className="mr-1.5 text-xs">{rupee(quote.fullFee)}</s>}<b className="text-brand">FREE</b></>
              ) : rupee(quote.eveningFee)}
            </span>
          </div>
          {express && !quick && fee !== null && (
            <div className="mt-1 flex justify-between text-muted"><span>Express delivery</span><span>{rupee(quote.expressFee)}</span></div>
          )}
          <div className="mt-1 flex justify-between text-muted"><span>Packaging charge</span><span>{rupee(packaging)}</span></div>
          {invite > 0 && (
            <div className="mt-1 flex justify-between font-medium text-brand"><span>Invite code</span><span>−{rupee(invite)}</span></div>
          )}
          {walletUse > 0 && (
            <div className="mt-1 flex justify-between font-medium text-brand"><span>Jholzo Money</span><span>−{rupee(walletUse)}</span></div>
          )}
          <div className="mt-3 flex justify-between border-t border-line pt-3 text-xl font-semibold"><span>Total Amount</span><span>{rupee(total)}</span></div>
          {savings > 0 && (
            <p className="mt-2 flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500/10 py-2 text-sm font-semibold text-emerald-700">
              <BadgePercent size={16} /> You save {rupee(savings)} on this order
            </p>
          )}
        </section>

        {/* Cloudflare Turnstile (free CAPTCHA) goes here when the site is deployed. */}

        {error && <p className="rounded-xl bg-red-500/15 p-3 text-sm text-red-700">{error}</p>}
        <button type="submit" disabled={busy || fee === null} className={`${btnAccent} h-14`}>
          {busy ? 'Placing...' : method === 'upi_now' ? `Place order & pay ${rupee(total)}` : other && firstName ? `Place order for ${firstName}` : 'Place order'}
        </button>
        <p className="text-center text-xs text-muted">
          {method === 'upi_now'
            ? 'Next you pay by UPI. We verify the payment (usually within 10 minutes) and send the confirmation on WhatsApp.'
            : other
            ? 'Your order is confirmed right away. We will call you or them once before packing it.'
            : 'Your order is confirmed right away. We will call you once before packing it.'}
        </p>
        <p className="text-center text-xs text-muted">
          By placing an order you agree to our <Link to="/policy/terms" className="underline">Terms</Link>,{' '}
          <Link to="/policy/refund" className="underline">Refund policy</Link> and{' '}
          <Link to="/policy/privacy" className="underline">Privacy policy</Link>.
        </p>
      </form>
    </main>
  )
}
