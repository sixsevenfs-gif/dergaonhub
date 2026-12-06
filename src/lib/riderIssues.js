// Rider issues and Food Rescue on the rider page (update 103): calls are logged, "Customer not answering" starts a
// 10-minute wait, a cancel needs the code that only the customer gets, and a cancelled food order that was already
// made becomes a Food Rescue. The database checks every rule; this file only asks.
import { supabase as sb } from './supabase.js'

const check = ({ data, error }) => {
  if (error) throw new Error(error.message || 'Something went wrong. Please try again.')
  return data
}

let lastPlace = null
let lastAt = 0
/** The phone's location if it gives one within `wait` ms (kept for a minute); null otherwise. Never blocks a step. */
export function here(wait = 4000) {
  if (lastPlace && Date.now() - lastAt < 60_000) return Promise.resolve(lastPlace)
  if (typeof navigator === 'undefined' || !navigator.geolocation) return Promise.resolve(null)
  return new Promise((resolve) => {
    const done = (v) => resolve(v)
    const t = setTimeout(() => done(lastPlace), wait)
    navigator.geolocation.getCurrentPosition(
      (p) => {
        clearTimeout(t)
        lastPlace = { lat: p.coords.latitude, lng: p.coords.longitude }
        lastAt = Date.now()
        done(lastPlace)
      },
      () => {
        clearTimeout(t)
        done(lastPlace)
      },
      { enableHighAccuracy: true, timeout: wait, maximumAge: 60_000 },
    )
  })
}

const at = async (wait) => {
  const p = await here(wait)
  return { p_lat: p?.lat ?? null, p_lng: p?.lng ?? null }
}

const demoState = {}
const demo = (id) => (demoState[id] ??= { no_answer_at: null, calls: 0, wait_left: null, can_take_back: false, code_waiting: false })

/** A call to the customer from the rider page (logged in the report; never blocks the call). */
export function logCall(kind, id) {
  if (!sb) {
    demo(id).calls++
    return
  }
  at().then((l) => sb.rpc('partner_event', { p_kind: kind, p_order_id: id, p_event: 'call', ...l })).catch(() => {})
}

/** { no_answer_at, calls, wait_left, can_take_back, code_waiting }, or null before update 103. */
export async function issueState(kind, id) {
  if (!sb) return { ...demo(id) }
  const { data, error } = await sb.rpc('partner_issue_state', { p_kind: kind, p_order_id: id })
  if (error) return /Could not find|does not exist|schema cache/i.test(error.message) ? null : { calls: 0 }
  return data
}

export async function noAnswer(kind, id) {
  if (!sb) {
    Object.assign(demo(id), { no_answer_at: new Date().toISOString(), wait_left: 600 })
    return { ...demo(id) }
  }
  return check(await sb.rpc('partner_no_answer', { p_kind: kind, p_order_id: id, ...(await at()) }))
}

export async function notReachable(kind, id) {
  if (!sb) return { cancelled: true }
  return check(await sb.rpc('partner_not_reachable', { p_kind: kind, p_order_id: id, ...(await at(12_000)) }))
}

export async function cancelStart(kind, id, reason) {
  if (!sb) {
    demo(id).code_waiting = true
    return { sent: true, minutes: 10 }
  }
  return check(await sb.rpc('partner_cancel_start', { p_kind: kind, p_order_id: id, p_reason: reason, ...(await at()) }))
}

export async function cancelConfirm(kind, id, code) {
  if (!sb) {
    if (code !== '1234') throw new Error('Wrong code. Ask the customer again (demo code 1234).')
    return { cancelled: true }
  }
  return check(await sb.rpc('partner_cancel_confirm', { p_kind: kind, p_order_id: id, p_code: code, ...(await at()) }))
}

/** This rider's Food Rescues of the last hours ([] before update 103). */
export async function partnerRescues() {
  if (!sb) return []
  const { data, error } = await sb.rpc('partner_rescues')
  if (error) return []
  return data ?? []
}

/* ---------- Update 106: call the customer first (food) ---------- */

const demoOk = {}

/** { [food order id]: { ok, skipped, calls } } for today's food orders; null before update 106. */
export async function customerChecks() {
  if (!sb) return { ...demoOk }
  const { data, error } = await sb.rpc('partner_food_customer_ok')
  // Before update 106 the step is skipped (null): riders go straight to the restaurant as before.
  if (error) return /Could not find|does not exist|schema cache/i.test(error.message) ? null : {}
  return data ?? {}
}

/** A confirm call to the customer (logged; never blocks the call). */
export function logConfirmCall(id) {
  if (!sb) {
    const d = (demoOk[id] ??= { ok: false, skipped: false, calls: 0 })
    d.calls++
    return
  }
  at().then((l) => sb.rpc('partner_event', { p_kind: 'food', p_order_id: id, p_event: 'confirm_call', ...l })).catch(() => {})
}

/** "Customer said yes", or "couldn't reach them, give it to the restaurant anyway" (after 2 calls). */
export async function customerAnswer(id, skip = false) {
  if (!sb) {
    const d = (demoOk[id] ??= { ok: false, skipped: false, calls: 0 })
    if (skip && d.calls < 2) throw new Error('Call the customer at least 2 times first.')
    Object.assign(d, { ok: true, skipped: skip })
    return
  }
  const { error } = await sb.rpc('partner_event', { p_kind: 'food', p_order_id: id, p_event: skip ? 'customer_skip' : 'customer_ok', ...(await at()) })
  if (error) {
    if (/Unknown step/.test(error.message)) throw new Error('Run update 106 in the database first.')
    throw new Error(error.message)
  }
}

/* ---------- Update 108: take an order over from another team member ---------- */

/** Moves the order to this login. { ok, from } */
export async function takeOver(kind, id) {
  if (!sb) return { ok: true, from: 'Babu' }
  const { data, error } = await sb.rpc('partner_take_over', { p_kind: kind, p_order_id: id })
  if (error) {
    if (/Could not find|schema cache/i.test(error.message)) throw new Error('Run update 108 in the database first.')
    throw new Error(error.message)
  }
  return data ?? { ok: true }
}
