// The ₹1 deal for grocery (update 081): Admin → Grocery → ₹1 deal. The settings live in store_settings (the apps
// read them with the store); the database checks every deal order again (place_order).
import { supabase as sb } from './supabase.js'

export const DEAL_DEFAULTS = { deal_on: false, deal_unlock_at: 499, deal_price: 1, deal_ends_at: null, deal_items: [] }
const COLS = 'deal_on, deal_unlock_at, deal_price, deal_ends_at, deal_items'
const missing = (e) => /does not exist|Could not find|schema cache|PGRST20[0-9]/i.test(String(e?.message ?? e))
let demo = { ...DEAL_DEFAULTS }

/** The deal settings, or null before update 081. */
export async function loadDeal() {
  if (!sb) return { ...demo }
  const { data, error } = await sb.from('store_settings').select(COLS).eq('id', 1).single()
  if (error) {
    if (missing(error)) return null
    throw new Error(error.message)
  }
  return { ...DEAL_DEFAULTS, ...data, deal_items: data.deal_items ?? [], deal_price: Number(data.deal_price), deal_unlock_at: Number(data.deal_unlock_at) }
}

export async function saveDeal(v) {
  const row = {
    deal_on: !!v.deal_on,
    deal_unlock_at: Math.round(Number(v.deal_unlock_at) || 0),
    deal_price: Math.round((Number(v.deal_price) || 0) * 100) / 100,
    deal_ends_at: v.deal_ends_at || null,
    deal_items: v.deal_items ?? [],
  }
  if (row.deal_on && !row.deal_items.length) throw new Error('Add at least one item to the deal.')
  if (row.deal_on && row.deal_ends_at && new Date(row.deal_ends_at) <= new Date()) throw new Error('The end time has passed. Choose how long it runs.')
  if (!(row.deal_unlock_at >= 0) || row.deal_unlock_at > 100000) throw new Error('Enter the items total that unlocks the deal.')
  if (!(row.deal_price >= 0) || row.deal_price > 1000) throw new Error('Enter the deal price.')
  if (row.deal_items.length > 20) throw new Error('At most 20 items in the deal.')
  if (!sb) {
    demo = { ...row }
    return
  }
  const { error } = await sb.from('store_settings').update(row).eq('id', 1)
  if (error) throw new Error(missing(error) ? 'Run database update 081 first (Supabase → SQL Editor).' : error.message)
}

/** Running now: on, has items, not ended. */
export const dealLive = (d, now = Date.now()) => !!d?.deal_on && (d.deal_items?.length ?? 0) > 0 && (!d.deal_ends_at || new Date(d.deal_ends_at).getTime() > now)

/** "2h 14m", "35m" */
export function timeLeft(iso, now = Date.now()) {
  const ms = new Date(iso).getTime() - now
  if (ms <= 0) return ''
  const m = Math.ceil(ms / 60000)
  const h = Math.floor(m / 60)
  return h >= 48 ? `${Math.floor(h / 24)}d ${h % 24}h` : h ? `${h}h ${m % 60}m` : `${m}m`
}
