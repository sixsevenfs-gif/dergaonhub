// Update 107: numbers blocked after 2 cancels (grocery and food counted apart), and Unblock.
import { supabase as sb } from './supabase.js'

const demo = [
  { id: 'd1', name: 'Rahul Das', phone: '9876543211', blocked: false, grocery_blocked: false, food_blocked: true, cancel_count: 0, no_show_count: 0, food_cancel_count: 2,
    blocked_at: new Date(Date.now() - 3600_000).toISOString(),
    last_cancels: [
      { kind: 'food', number: 'JF-1042', at: new Date(Date.now() - 3600_000).toISOString(), reason: 'Cancelled by customer' },
      { kind: 'food', number: 'JF-1031', at: new Date(Date.now() - 86400_000).toISOString(), reason: 'Cancelled by customer: Changed mind' },
    ] },
  { id: 'd2', name: 'Mina Bora', phone: '9876500022', blocked: false, grocery_blocked: false, food_blocked: false, cancel_count: 1, no_show_count: 0, food_cancel_count: 0,
    blocked_at: null, last_cancels: [{ kind: 'grocery', number: 'DG-2210', at: new Date(Date.now() - 7200_000).toISOString(), reason: 'Cancelled by customer' }] },
]

/** Blocked numbers and numbers one cancel away; null before update 107. */
export async function blockedCustomers() {
  if (!sb) return demo.map((c) => ({ ...c }))
  const { data, error } = await sb.rpc('admin_blocked_customers')
  if (error) {
    if (/Could not find|does not exist|schema cache/i.test(error.message)) return null
    throw new Error(error.message)
  }
  return data ?? []
}

/** kind: 'grocery' | 'food' | 'all'. The count starts again from 0. */
export async function unblockCustomer(id, kind) {
  if (!sb) {
    const c = demo.find((x) => x.id === id)
    if (c) {
      if (kind !== 'food') Object.assign(c, { grocery_blocked: false, cancel_count: 0, no_show_count: 0 })
      if (kind !== 'grocery') Object.assign(c, { food_blocked: false, food_cancel_count: 0 })
      if (kind === 'all') c.blocked = false
    }
    return
  }
  const { error } = await sb.rpc('admin_unblock', { p_customer_id: id, p_kind: kind })
  if (error) throw new Error(error.message)
}

// Update 127: "a customer was blocked" cards in Admin until the owner taps Seen. null before update 127.
const demoAlerts = [
  { id: 1, at: new Date(Date.now() - 600_000).toISOString(), customer_id: 'd1', name: 'Rahul Das', phone: '9876543211', kind: 'food',
    reason: '2 food orders not taken', orders: demo[0].last_cancels },
]
export async function blockAlerts() {
  if (!sb) return demoAlerts.filter((a) => !a.seen)
  const { data, error } = await sb.rpc('admin_block_alerts')
  if (error) {
    if (/Could not find|does not exist|schema cache/i.test(error.message)) return null
    throw new Error(error.message)
  }
  return data ?? []
}

export async function blockAlertsSeen(ids) {
  if (!sb) {
    demoAlerts.forEach((a) => { if (ids.includes(a.id)) a.seen = true })
    return
  }
  const { error } = await sb.rpc('admin_block_alerts_seen', { p_ids: ids })
  if (error) throw new Error(error.message)
}
