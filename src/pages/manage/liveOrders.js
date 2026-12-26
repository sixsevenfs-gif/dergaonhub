// Food and grocery orders in one list for the phone panel: the same few fields for both.
import { adminListOrders } from '../../lib/store.js'
import { agoText, foodItemsText, foodOrders, foodStageText } from '../../lib/foodAdmin.js'
import { addDays, dateStr, itemsText } from '../../lib/format.js'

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

/** Open orders of the last 7 days, and everything of today. Newest first; waiting ones oldest first. */
export async function liveOrders() {
  const since = addDays(dateStr(), -7)
  const [food, grocery] = await Promise.all([foodOrders(7), adminListOrders({ since })])
  const today = dateStr()
  const day = (iso) => (iso ? dateStr(new Date(iso)) : '')
  return [...(food ?? []).map(fromFood), ...grocery.map(fromGrocery)]
    .filter((o) => o.group === 'todo' || o.group === 'running' || day(o.at) === today || day(o.endedAt) === today)
    .sort((a, b) => ((a.group === 'todo' || a.group === 'running') && a.group === b.group ? a.at.localeCompare(b.at) : b.at.localeCompare(a.at)))
}

export const mapLink = (o) => (o.lat != null && o.lng != null ? `https://www.google.com/maps/search/?api=1&query=${o.lat},${o.lng}` : o.place ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(o.place)}` : '')
export { agoText }
