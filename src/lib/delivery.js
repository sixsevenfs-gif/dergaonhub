import { CONFIG } from '../config.js'
import { fmtTime, rupee, toMinutes } from './format.js'

// Straight-line distance between two { lat, lng } points, in km.
export function straightKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}

// Roads are not straight, so the road distance is guessed as straight line × ROAD_FACTOR.
export const roadKm = (a, b) => Math.round(straightKm(a, b) * CONFIG.ROAD_FACTOR * 10) / 10

// Delivery rules from Admin → Settings, with defaults for a store from before update 018.
export function deliveryRules(store) {
  const n = (v, d) => (v === undefined || v === null || v === '' ? d : Number(v) || 0)
  return {
    smallBelow: n(store?.small_order_below, 99), smallFee: n(store?.small_order_fee, 40),
    midFee: n(store?.mid_order_fee, 11), freeAbove: n(store?.free_delivery_above, 299),
    expressOn: !!store?.express_on, expressFee: n(store?.express_fee, 40), expressMinutes: n(store?.express_minutes, 60),
    expressFrom: store?.express_from || '10:00', expressUntil: store?.express_until || '16:00',
    // Update 082: from farFrom km the charge grows step by step up to farFee at the farthest delivery (maxKm).
    farFrom: n(store?.far_from_km, 5), farFee: n(store?.far_fee, 0), maxKm: n(store?.max_delivery_km, 8),
  }
}

// The charge at this road distance: `near` up to farFrom km, then step by step up to `far` at maxKm (update 082).
// Same as far_delivery_fee() in the database. No km (address typed by hand): the near charge.
export function farFee(near, far, km, { farFrom = 5, maxKm = 8 } = {}) {
  if (km == null || km <= farFrom || maxKm <= farFrom || !(far > near)) return near
  return Math.round(near + ((Math.min(km, maxKm) - farFrom) / (maxKm - farFrom)) * (far - near))
}

// Evening (5–8 PM) delivery charge by items total: ₹40 below ₹99, ₹11 up to ₹298, FREE from ₹299.
// "Free delivery (launch offer)" makes the ₹11 slab free too; small orders always pay.
// Same rule as evening_delivery_fee() in the database.
export function eveningFee(store, subtotal, km = null) {
  const r = deliveryRules(store)
  if (subtotal < r.smallBelow) return r.smallFee
  if (store.free_delivery || subtotal >= r.freeAbove) return 0
  return farFee(r.midFee, r.farFee, km, r)
}

// Delivery to the customer's pin. Distance only decides whether we deliver (max_delivery_km);
// the charge comes from the items total (subtotal), plus the Express charge when chosen.
// next: { addMore, save } tells the customer how much more to add to pay less for delivery.
// manual: the address was typed by hand (map not working), so there is no distance (km is null).
export function deliveryQuote(store, point, subtotal = null, express = false, { manual = false } = {}) {
  if (!point && !manual) return null
  const km = point ? roadKm(store.location, point) : null
  if (km != null && km > store.max_delivery_km) return { km, fee: null, tooFar: true }
  if (subtotal == null) return { km, fee: null, tooFar: false }
  const r = deliveryRules(store)
  const evening = eveningFee(store, subtotal, km)
  const fullFee = subtotal < r.smallBelow ? r.smallFee : subtotal < r.freeAbove ? farFee(r.midFee, r.farFee, km, r) : 0
  const expressFee = express ? r.expressFee : 0
  const next = subtotal < r.smallBelow
    ? { addMore: r.smallBelow - subtotal, save: evening - eveningFee(store, r.smallBelow, km) }
    : evening > 0 ? { addMore: r.freeAbove - subtotal, save: evening } : null
  return { km, fee: evening + expressFee, eveningFee: evening, expressFee, fullFee, free: evening === 0, tooFar: false, next }
}

// "1 hour", "2 hours" or "45 min" for the Express promise.
export const expressTimeText = (minutes) =>
  minutes % 60 === 0 ? `${minutes / 60} hour${minutes === 60 ? '' : 's'}` : `${minutes} min`

// Express can be chosen while it is switched on, only between express_from and express_until
// (Admin → Settings, 10 AM – 4 PM by default), for an items total of at least the small-order limit (₹99).
// At other times orders go to the evening slot. Same rule as the database (update 027).
export function expressStatus(store, now = new Date(), subtotal = null) {
  const r = deliveryRules(store)
  if (!r.expressOn || store.paused) return { ok: false, off: true }
  if (subtotal != null && subtotal < r.smallBelow) return { ok: false, off: false, minOrder: r.smallBelow }
  const mins = now.getHours() * 60 + now.getMinutes()
  if (mins < toMinutes(r.expressFrom) || mins >= toMinutes(r.expressUntil)) return { ok: false, off: false, from: r.expressFrom, until: r.expressUntil }
  return { ok: true, minutes: r.expressMinutes }
}

// 30-minute delivery (Admin → Settings → Delivery, the owner's choice from Nov 2026): Express switched on with no
// charge. Then every grocery order comes within express_minutes while the store is open, with the normal delivery
// charge only; there is no evening slot or Express choice. Same in the apps (Delivery.swift / Delivery.kt).
export const quickDelivery = (store) => !!store?.express_on && Number(store?.express_fee ?? 40) <= 0
const quickLast = (store) => toMinutes(store.close_time) - Number(store.express_minutes ?? 30)
// Taking 30-minute orders right now? The same window as the database: opening time to closing time minus the minutes.
export function quickOpenNow(store, now = new Date()) {
  const m = now.getHours() * 60 + now.getMinutes()
  return !store.paused && m >= toMinutes(store.open_time) && m <= quickLast(store)
}
// "8 AM – 8:30 PM"
export function quickHoursText(store) {
  const last = quickLast(store)
  return `${fmtTime(store.open_time)} – ${fmtTime(`${String(Math.floor(last / 60)).padStart(2, '0')}:${String(last % 60).padStart(2, '0')}`)}`
}

// Packaging charge by order value (items only): below pack_mid_from, up to pack_high_from, and above.
export function packagingFee(store, subtotal) {
  if (subtotal >= store.pack_high_from) return store.pack_fee_high
  if (subtotal >= store.pack_mid_from) return store.pack_fee_mid
  return store.pack_fee_low
}

export const feeRuleText = (store) => {
  const r = deliveryRules(store)
  return `Evening: ${rupee(r.smallFee)} below ${rupee(r.smallBelow)}, ${rupee(r.midFee)} up to ${rupee(r.freeAbove - 1)}, FREE from ${rupee(r.freeAbove)} · up to ${store.max_delivery_km} km`
}

export const mapsLink = (p) => `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`

export const validPoint = (p) =>
  !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180

// GPS reading accuracy (metres) we trust as "on the door", and the worst we accept at all.
// Phones first answer from Wi-Fi / mobile towers / internet, which can be 100 m to 300 km off;
// those readings are thrown away and we keep listening for the real GPS fix.
export const GPS_GOOD_M = 25
export const GPS_WORST_M = 150
const GPS_OK_M = 50 // after GPS_SETTLE_MS a reading this close is enough: stop listening
const GPS_SETTLE_MS = 8000
const GPS_WAIT_MS = 20000

// Browser location: listens to the phone's GPS for up to 20 seconds and keeps the most accurate
// reading. Resolves to { lat, lng, accuracy } as soon as a reading is within GPS_GOOD_M, after 8 seconds
// if the best is within GPS_OK_M, or with the best reading within GPS_WORST_M when time is up.
// Never uses a remembered (old) position.
// onProgress(reading) is called with each better reading, so the page can show it at once (pin, "±40 m")
// instead of waiting; readings over GPS_WORST_M are rough (Wi-Fi / towers) and only fit for the "±m".
export function currentPosition({ onProgress } = {}) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Location is not available on this phone/browser. Please place the pin on the map.'))
      return
    }
    let best = null
    let done = false
    let watch = null
    let settle = null
    let timer = null
    const finish = (fn) => {
      if (done) return
      done = true
      navigator.geolocation.clearWatch(watch)
      clearTimeout(settle)
      clearTimeout(timer)
      fn()
    }
    const fail = (message, extra = {}) => finish(() => reject(Object.assign(new Error(message), extra)))
    watch = navigator.geolocation.watchPosition(
      (pos) => {
        const p = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy || 99999) }
        if (done || !validPoint(p) || (best && p.accuracy >= best.accuracy)) return
        best = p
        onProgress?.(p)
        if (p.accuracy <= GPS_GOOD_M) finish(() => resolve(p))
      },
      (err) => {
        if (err.code === 1) fail('Location permission was not given. Drag the pin to your home on the map.', { denied: true })
        // Other errors (no signal yet) can recover: keep listening until the time is up.
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: GPS_WAIT_MS },
    )
    settle = setTimeout(() => {
      if (best && best.accuracy <= GPS_OK_M) finish(() => resolve(best))
    }, GPS_SETTLE_MS)
    timer = setTimeout(() => {
      if (best && best.accuracy <= GPS_WORST_M) finish(() => resolve(best))
      else fail('Could not get an exact GPS location. Turn on Location (GPS) in your phone, step outside or near a window and try again, or move the map to put the pin on your door.', { weak: true })
    }, GPS_WAIT_MS)
  })
}

// Text for the customer about how exact the phone's location was.
export const accuracyText = (m) =>
  m <= GPS_GOOD_M ? `Exact location found (±${m} m). Check the pin is on your door.` : `Approximate location (±${m} m). Move the map so the pin is exactly on your door.`
