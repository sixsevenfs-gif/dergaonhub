// Dish requests from the Jholzo Restaurant app (update 117): add a dish, change one, or remove one. The owner
// approves (optionally fixing the price first) or refuses with a note; the executive can read them. Demo mode keeps
// sample requests in this tab.
import { supabase as sb } from './supabase.js'

const missing = (e) => /does not exist|Could not find|schema cache|PGRST20[0-9]/i.test(String(e?.message ?? e))

export const REQUEST_KIND = { new: 'New dish', change: 'Change', remove: 'Remove' }
export const REQUEST_STATUS = {
  pending: ['Waiting', 'bg-amber-100 text-amber-800'],
  approved: ['Approved', 'bg-emerald-100 text-emerald-800'],
  rejected: ['Not approved', 'bg-red-100 text-red-700'],
  withdrawn: ['Taken back', 'bg-neutral-100 text-neutral-600'],
}

const ago = (m) => new Date(Date.now() - m * 60_000).toISOString()
const demo = {
  list: [
    { id: 'q1', created_at: ago(25), kind: 'new', restaurant_id: 'r1', restaurant: 'Food Delight', deal_type: 'markup', deal_value: 15,
      dish_id: null, payload: { name: 'Chicken Momo', section: 'Momos', diet: 'nonveg', price: 72, counter_price: 80, description: '8 pieces with soup', photo: '' },
      before: null, now: null, status: 'pending', note: '', asked_phone: '9876543210' },
    { id: 'q2', created_at: ago(90), kind: 'change', restaurant_id: 'r1', restaurant: 'Food Delight', deal_type: 'markup', deal_value: 15,
      dish_id: 'm3', payload: { price: 90 }, before: { name: 'Chicken Roll', section: 'Rolls', price: 80 }, now: { name: 'Chicken Roll', section: 'Rolls', price: 80 },
      status: 'pending', note: '', asked_phone: '9876543210' },
  ],
}

/** Requests by status: 'pending' (default), 'approved', 'rejected' or 'all' (60 days). Null before update 117. */
export async function foodRequests(status = 'pending') {
  if (!sb) return structuredClone(demo.list.filter((q) => status === 'all' || q.status === status))
  const { data, error } = await sb.rpc('admin_food_requests', { p_status: status })
  if (error) { if (missing(error)) return null; throw new Error(error.message) }
  return data ?? []
}

/** Waiting requests (the nav badge). 0 before update 117. */
export async function foodRequestsWaiting() {
  if (!sb) return demo.list.filter((q) => q.status === 'pending').length
  const { data, error } = await sb.rpc('admin_food_requests_waiting')
  return error ? 0 : data ?? 0
}

/** Owner: approve (with `edit`, the fields the owner fixed) or refuse, with a note the restaurant sees. */
export async function decideFoodRequest(id, approve, note = '', edit = null) {
  if (!sb) {
    const q = demo.list.find((x) => x.id === id)
    if (q) Object.assign(q, { status: approve ? 'approved' : 'rejected', note, decided_at: new Date().toISOString(), payload: { ...q.payload, ...(edit ?? {}) } })
    return { status: approve ? 'approved' : 'rejected' }
  }
  const { data, error } = await sb.rpc('admin_decide_food_request', { p_id: id, p_approve: approve, p_note: note, p_edit: edit })
  if (error) throw new Error(error.message)
  return data
}

export const foodPhotoUrl = (path) =>
  !path ? '' : /^https?:/.test(path) ? path : sb ? sb.storage.from('food').getPublicUrl(path).data.publicUrl : ''

/** What the customer will pay for a menu price with the restaurant's markup deal (same as food_customer_price, update 062). */
export function customerPrice(price, dealType, dealValue) {
  if (price == null || price === '') return null
  const p = Number(price)
  if (dealType !== 'markup' || !(Number(dealValue) > 0)) return p
  const up = p * (1 + Number(dealValue) / 100)
  return up < 20 ? Math.ceil(up) : Math.ceil(up / 5) * 5
}

/* ---------- new restaurants from the app (update 118) ---------- */

export const APPLICATION_STATUS = {
  draft: ['Filling in', 'bg-neutral-100 text-neutral-600'],
  submitted: ['Waiting', 'bg-amber-100 text-amber-800'],
  approved: ['Approved', 'bg-emerald-100 text-emerald-800'],
  rejected: ['Sent back', 'bg-red-100 text-red-700'],
}

const demoApps = [
  { id: 'a1', phone: '9876500011', status: 'submitted', name: 'Hill View Dhaba', owner_name: 'Bikash Gogoi', whatsapp: '9876500011',
    address: 'NH 37, near the petrol pump', area: 'Dergaon', lat: 26.6801, lng: 93.9712, cuisines: ['Assamese', 'Thali'], food_type: 'both',
    opens_at: '10:00', closes_at: '22:00', closed_on: 'Monday', prep_minutes: 20, packing_fee: 10, fssai_number: '12345678901234',
    fssai_expiry: '2027-06-30', gst_number: '', upi_id: 'hillview@okaxis', pay_when: 'pickup', papers: [{ kind: 'fssai', path: '' }], photos: [],
    menu: [{ section: 'Thali', name: 'Veg Thali', diet: 'veg', price: 110, counter_price: 120, variants: [] },
      { section: 'Thali', name: 'Fish Thali', diet: 'nonveg', price: 180, variants: [] },
      { section: 'Snacks', name: 'Chicken Pakora', diet: 'nonveg', price: null, variants: [{ label: 'Half', price: 90 }, { label: 'Full', price: 160 }] }],
    agreement_version: '2026-12', agreed_at: new Date().toISOString(), submitted_at: new Date(Date.now() - 3600_000).toISOString(), note: '' },
]

/** Applications by status: 'submitted' (default), 'draft', 'approved', 'rejected' or 'all'. Null before update 118. */
export async function restaurantApplications(status = 'submitted') {
  if (!sb) return structuredClone(demoApps.filter((a) => status === 'all' || a.status === status))
  const { data, error } = await sb.rpc('admin_restaurant_applications', { p_status: status })
  if (error) { if (missing(error)) return null; throw new Error(error.message) }
  return data ?? []
}

export async function restaurantApplicationsWaiting() {
  if (!sb) return demoApps.filter((a) => a.status === 'submitted').length
  const { data, error } = await sb.rpc('admin_restaurant_applications_waiting')
  return error ? 0 : data ?? 0
}

/** Owner: approve with the deal (makes the restaurant, menu, papers and login) or send back with a note. */
export async function decideApplication(id, approve, note = '', dealType = 'markup', dealValue = 15) {
  if (!sb) {
    const a = demoApps.find((x) => x.id === id)
    if (a) Object.assign(a, { status: approve ? 'approved' : 'rejected', note, decided_at: new Date().toISOString() })
    return { status: approve ? 'approved' : 'rejected', restaurant_id: approve ? 'demo' : null, dishes: a?.menu?.length ?? 0 }
  }
  const { data, error } = await sb.rpc('admin_decide_application', { p_id: id, p_approve: approve, p_note: note, p_deal_type: dealType, p_deal_value: Number(dealValue) })
  if (error) throw new Error(error.message)
  return data
}

/** Links to view an application's papers (private bucket, 6 hours). */
export async function applicationPaperLinks(paths) {
  const list = paths.filter(Boolean)
  if (!sb || !list.length) return {}
  const { data } = await sb.storage.from('food-docs').createSignedUrls(list, 6 * 3600)
  return Object.fromEntries((data ?? []).filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl]))
}
