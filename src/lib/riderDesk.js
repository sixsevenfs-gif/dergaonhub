// Admin → Delivery (updates 119–123): rider sign-ups from the Partner app, the riders board and each day's
// delivery times. Every call returns null when the database update it needs is not there yet.
import { supabase as sb } from './supabase.js'

const missing = (e) => /does not exist|Could not find|schema cache|PGRST20[0-9]/i.test(String(e?.message ?? e))

async function rpc(name, args, empty) {
  if (!sb) return empty
  const { data, error } = await sb.rpc(name, args)
  if (error) { if (missing(error)) return null; throw new Error(error.message) }
  return data ?? empty
}

export const RIDER_STATUS = {
  submitted: ['Waiting', 'bg-amber-100 text-amber-800'],
  approved: ['Approved', 'bg-emerald-100 text-emerald-800'],
  rejected: ['Sent back', 'bg-red-100 text-red-700'],
  draft: ['Still filling in', 'bg-neutral-100 text-neutral-600'],
}

export const DOC_LABEL = { aadhaar_front: 'Aadhaar front', aadhaar_back: 'Aadhaar back', pan: 'PAN', licence: 'Licence', bike: 'Bike', other: 'Other' }

/** Sign-ups by status: 'submitted' (default), 'draft', 'approved', 'rejected' or 'all'. */
export const riderApplications = (status = 'submitted') => rpc('admin_rider_applications', { p_status: status }, [])

export async function riderApplicationsWaiting() {
  if (!sb) return 0
  const { data, error } = await sb.rpc('admin_rider_applications_waiting')
  return error ? 0 : data ?? 0
}

/** Approve (the login becomes an active rider at once) or send back with a note the rider sees in the app. */
export const decideRider = (id, approve, note = '') => rpc('admin_decide_rider', { p_id: id, p_approve: approve, p_note: note }, {})

/** Links to view a sign-up's photos (private bucket "rider-docs", 6 hours). */
export async function riderDocLinks(paths) {
  const list = paths.filter(Boolean)
  if (!sb || !list.length) return {}
  const { data } = await sb.storage.from('rider-docs').createSignedUrls(list, 6 * 3600)
  return Object.fromEntries((data ?? []).filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl]))
}

export const ridersBoard = () => rpc('admin_riders_board', {}, [])
export const blockRider = (id, block, reason = '') => rpc('admin_rider_block', { p_id: id, p_block: block, p_reason: reason }, {})
export const deliveryTimes = (day) => rpc('admin_delivery_times', { p_day: day || null }, { food: [], grocery: [] })

// Rider pay (update 124): salary, a fixed amount per delivered order, or both.
/** Every rider's pay for a month ('YYYY-MM-DD' any day in it; null = this month). */
export const riderPayBoard = (month = null) => rpc('admin_rider_pay_board', { p_month: month }, { riders: [] })
export const setRiderPay = (id, type, salary, rate, payDay) =>
  rpc('admin_set_rider_pay', { p_id: id, p_type: type, p_salary: Number(salary) || 0, p_rate: Number(rate) || 0, p_pay_day: Number(payDay) || 1 }, {})
export const markRiderPaid = (id, month, amount, note = '') =>
  rpc('admin_rider_mark_paid', { p_id: id, p_month: month, p_amount: Number(amount) || 0, p_note: note }, {})
export const PAY_TYPE = { salary: 'Salary only', per_order: 'Per order only', both: 'Salary + per order' }
