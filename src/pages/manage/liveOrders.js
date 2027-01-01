// Food and grocery orders in one list for the phone panel: the same few fields for both.
import { adminListOrders } from '../../lib/store.js'
import { agoText, foodItemsText, foodOrders, foodStageText } from '../../lib/foodAdmin.js'
import { addDays, dateStr, itemsText } from '../../lib/format.js'
import { deliveryTimes } from '../../lib/riderDesk.js'
import { DEMO_MODE } from '../../config.js'

const digits = (p) => String(p ?? '').replace(/\D/g, '').slice(-10)

function fromFood(o) {
  const group = o.status === 'placed' ? 'todo' : o.status === 'confirmed' || o.status === 'picked' ? 'running' : o.status === 'delivered' ? 'done' : 'cancelled'
  return {
    key: `f${o.id}`, kind: 'food', id: o.id, no: o.order_number, at: o.created_at, group, status: o.status,
    name: o.customer_name, phone: digits(o.customer_phone), place: [o.address, o.area].filter(Boolean).join(', '), lat: o.lat, lng: o.lng, km: o.distance_km,
    total: Number(o.total), pay: o.payment_method === 'upi' ? 'UPI' : 'Cash', items: foodItemsText(o), note: o.note || '',
    from: o.restaurant_name, restaurantId: o.restaurant_id, rider: o.rider_id, riderName: o.rider_name || '',
    stage: group === 'cancelled' ? `Cancelled: ${o.cancel_reason || 'no reason'}` : group === 'done' ? 'Delivered' : foodStageText(o),
    alone: o.status === 'placed' && !o.rider_id, endedAt: o.delivered_at, page: `/admin/food/orders/${o.id}`, raw: o,
  }
}

function fromGrocery(o) {
  const out = o.status === 'confirmed' && !!o.dispatch
  const group = o.status === 'completed' ? 'done' : o.status === 'cancelled' ? 'cancelled' : out ? 'running' : 'todo'
  const unpaid = o.payment_method === 'upi_now' && o.payment_status !== 'paid'
  return {
    key: `g${o.id}`, kind: 'grocery', id: o.id, no: `#${o.order_number}`, at: o.created_at, group, status: o.status,
    name: o.customer_name, phone: digits(o.customer_phone), place: o.address, lat: o.location?.lat, lng: o.location?.lng, km: o.distance_km,
    total: Number(o.total), pay: o.payment_method === 'cash' ? 'Cash' : 'UPI', items: itemsText(o.item_count), note: o.note || '',
    from: 'Grocery', rider: o.rider_id, riderName: '', unpaid,
    stage: group === 'cancelled' ? `Cancelled: ${o.cancel_reason || 'no reason'}` : group === 'done' ? 'Delivered' : out ? 'On the way to the customer'
      : unpaid ? 'Paid by UPI? Check the bank first' : o.status === 'placed' ? 'New: call the customer, then confirm' : o.rider_id ? 'Rider has it: packing' : 'Waiting for a rider',
    alone: group === 'todo' && !o.rider_id, endedAt: o.completed_at, page: `/admin/orders/${o.id}`, raw: o,
  }
}

// The promise ("deliver by") of each order, the same as the owner's Delivery times page (update 123). Nothing when it
// can't load: the orders still show.
async function timesOf(day) {
  try {
    const t = await deliveryTimes(day)
    return [...(t?.food ?? []), ...(t?.grocery ?? [])]
  } catch { return [] }
}
const isOpen = (o) => o.group === 'todo' || o.group === 'running'

/** Minutes late (minus = minutes left) of an open or delivered order; null when nothing was promised. */
export function lateMin(o, now = Date.now()) {
  if (isOpen(o)) return o.promiseAt ? Math.floor((now - new Date(o.promiseAt)) / 60_000) : null
  return o.group === 'done' ? o.late ?? null : null
}
export const isLate = (o, now) => isOpen(o) && (lateMin(o, now) ?? 0) > 0
export const minText = (n) => (n < 60 ? `${n} min` : n < 1440 ? `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}` : `${Math.floor(n / 1440)} day${n < 2880 ? '' : 's'}`)

/** Open orders of the last 7 days, and everything of today. Newest first; waiting ones oldest first. */
export async function liveOrders() {
  const since = addDays(dateStr(), -7)
  const today = dateStr()
  const [food, grocery, times] = await Promise.all([foodOrders(7), adminListOrders({ since }), timesOf(today)])
  const day = (iso) => (iso ? dateStr(new Date(iso)) : '')
  const list = [...(food ?? []).map(fromFood), ...grocery.map(fromGrocery)]
    .filter((o) => isOpen(o) || day(o.at) === today || day(o.endedAt) === today)
    .sort((a, b) => (isOpen(a) && a.group === b.group ? a.at.localeCompare(b.at) : b.at.localeCompare(a.at)))
  // An order left open from an earlier day is on that day's page.
  const dayOf = (o) => (o.kind === 'food' ? day(o.at) : o.raw.delivery_date)
  const older = [...new Set(list.filter(isOpen).map(dayOf).filter((d) => d && d < today))]
  const by = new Map([...times, ...(await Promise.all(older.map(timesOf))).flat()].map((t) => [t.id, t]))
  return list.map((o) => {
    const t = by.get(o.id)
    const promiseAt = t?.promise_at ?? (DEMO_MODE ? new Date(new Date(o.at).getTime() + 45 * 60_000).toISOString() : null)
    return { ...o, promiseAt, late: t?.late_min ?? null, riderName: o.riderName || t?.rider || '' }
  })
}

export const mapLink = (o) => (o.lat != null && o.lng != null ? `https://www.google.com/maps/search/?api=1&query=${o.lat},${o.lng}` : o.place ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(o.place)}` : '')
export { agoText }
