// Admin → App → WhatsApp (update 092): which automatic order messages go on WhatsApp, and broadcasts (one
// approved template to many numbers, sent by the wa-broadcast function). The owner only; the database checks it.
// Demo mode (no keys): nothing is sent, the counts are made up and the history lives in this tab only.
import { supabase as sb } from './supabase.js'

const check = ({ data, error }) => {
  if (error) throw new Error(error.message || 'Something went wrong. Please try again.')
  return data
}
const missing = (e) => /does not exist|Could not find|schema cache|PGRST20[0-9]/i.test(String(e?.message ?? e))
const NEEDS = 'Run update 092 in the Supabase SQL Editor first.'

// The automatic order messages that can be switched, with their template and why.
export const WA_KINDS = [
  ['placed', 'Order confirmed', 'order_confirmed', 'Proof of the order with the total, even if notifications are off. Recommended.'],
  ['cancelled', 'Order cancelled', 'order_cancelled', 'When Jholzo cancels (item not there). Not when the customer cancels. Recommended.'],
  ['on_the_way', 'Rider on the way', 'rider_on_the_way', 'The app already notifies and shows the rider live.'],
  ['delivered', 'Delivered + bill', 'order_delivered', 'The bill is in the app; the app notifies too.'],
]

export const PRICE = { marketing: 0.85, utility: 0.115 }   // ₹ per message in India, about (Meta's prices can change)

// Ready-made broadcasts; the template must be approved in WhatsApp Manager with the same name and {{ }} count.
export const PRESETS = [
  { key: 'app', label: 'App launch', template: 'jholzo_app_launch', category: 'marketing', name_param: true, fields: [], photo: true },
  { key: 'deal', label: '₹1 deal', template: 'jholzo_one_rupee_deal', category: 'marketing', name_param: true, photo: true,
    fields: [['Item ({{2}})', 'Tata Salt 1 kg'], ['Minimum order ₹ ({{3}})', '199']] },
  { key: 'custom', label: 'Other template', template: '', category: 'marketing', name_param: true, fields: [], photo: false },
]

export const AUDIENCE = [
  ['logins', 'Everyone who logged in'],
  ['ordered', 'Ordered at least once'],
  ['inactive', 'Ordered before, not lately'],
]

const demo = { kinds: ['placed', 'cancelled'], campaigns: [], optouts: [] }

export async function waKinds() {
  if (!sb) return { auto: true, kinds: demo.kinds }
  const row = check(await sb.from('store_settings').select('*').eq('id', 1).single())
  return { auto: !!row.whatsapp_auto, kinds: Array.isArray(row.wa_kinds) ? row.wa_kinds : null }
}

export async function saveWaKinds(kinds) {
  if (!sb) {
    demo.kinds = kinds
    return
  }
  const { error } = await sb.from('store_settings').update({ wa_kinds: kinds }).eq('id', 1)
  if (error) throw new Error(missing(error) ? NEEDS : error.message)
}

export async function waAudience(kind, days, skipApp) {
  if (!sb) return { logins: 214, ordered: 96, inactive: 41 }[kind] - (skipApp ? 37 : 0)
  const { data, error } = await sb.rpc('admin_wa_audience', { p_kind: kind, p_days: Number(days) || 30, p_skip_app: !!skipApp })
  if (error) throw new Error(missing(error) ? NEEDS : error.message)
  return data
}

/** Who a choice reaches: [{ phone, name }], names first. */
export async function waAudiencePeople(kind, days, skipApp) {
  if (!sb) return [['9000000001', 'Asha Das'], ['9000000002', 'Bina Saikia'], ['9000000003', '']].map(([phone, name]) => ({ phone, name }))
  const { data, error } = await sb.rpc('admin_wa_audience_people', { p_kind: kind, p_days: Number(days) || 30, p_skip_app: !!skipApp })
  if (error) throw new Error(missing(error) ? NEEDS : error.message)
  return data ?? []
}

const invoke = async (body) => {
  const { data, error } = await sb.functions.invoke('wa-broadcast', { body })
  if (error) {
    let msg = error.message
    try {
      msg = (await error.context?.json())?.error || msg
    } catch {
      // keep the plain message
    }
    throw new Error(/not found|404/i.test(msg) ? 'Deploy the wa-broadcast function first (see README).' : msg)
  }
  return data
}

/** One message to one number, to see it on your own phone first. */
export async function waTest({ template, lang, header_image, name_param, params, phone }) {
  if (!sb) return { sent: true, demo: true }
  return invoke({ action: 'test', template, lang, header_image, name_param, params, phone, name: 'Jholzo' })
}

/** Makes the broadcast (everyone it reaches queued). Returns { id, total }. */
export async function waCreateCampaign({ template, lang, category, header_image, name_param, params, kind, days, skipApp }) {
  if (!sb) {
    const total = await waAudience(kind, days, skipApp)
    const c = { id: String(Date.now()), created_at: new Date().toISOString(), template, category, total, sent: 0, failed: 0, audience: { kind, days, skip_app: skipApp } }
    demo.campaigns.unshift(c)
    return { id: c.id, total }
  }
  const { data, error } = await sb.rpc('admin_wa_campaign', {
    p_template: template, p_lang: lang || 'en', p_category: category, p_header: header_image || '', p_name_param: !!name_param,
    p_params: params ?? [], p_kind: kind, p_days: Number(days) || 30, p_skip_app: !!skipApp,
  })
  if (error) throw new Error(missing(error) ? NEEDS : error.message)
  return data
}

/** Sends the next numbers of a broadcast. Returns { sent, failed, left }. */
export async function waRun(id) {
  if (!sb) {
    const c = demo.campaigns.find((x) => x.id === id)
    const step = Math.min(40, c.total - c.sent - c.failed)
    c.sent += step
    await new Promise((ok) => setTimeout(ok, 500))
    return { sent: c.sent, failed: c.failed, left: c.total - c.sent - c.failed }
  }
  return invoke({ action: 'run', campaign_id: id })
}

export async function waCampaigns() {
  if (!sb) return structuredClone(demo.campaigns)
  const { data, error } = await sb.from('wa_campaigns').select('*').order('created_at', { ascending: false }).limit(30)
  if (error) return missing(error) ? null : []
  return data
}

/** The numbers of a broadcast that failed, with WhatsApp's reason. */
export async function waFailures(id) {
  if (!sb) return []
  return check(await sb.from('wa_sends').select('phone, name, error').eq('campaign_id', id).eq('status', 'failed').limit(200))
}

export async function waOptouts() {
  if (!sb) return structuredClone(demo.optouts)
  const { data, error } = await sb.from('wa_optouts').select('*').order('at', { ascending: false })
  return error ? [] : data
}

export async function waAddOptouts(phones, note = '') {
  const list = [...new Set(phones.map((p) => String(p).replace(/\D/g, '').slice(-10)).filter((p) => /^[0-9]{10}$/.test(p)))]
  if (!list.length) throw new Error('Write 10-digit numbers.')
  if (!sb) {
    for (const phone of list) if (!demo.optouts.some((o) => o.phone === phone)) demo.optouts.unshift({ phone, at: new Date().toISOString(), note })
    return list.length
  }
  check(await sb.from('wa_optouts').upsert(list.map((phone) => ({ phone, note })), { onConflict: 'phone', ignoreDuplicates: true }))
  return list.length
}

export async function waRemoveOptout(phone) {
  if (!sb) {
    demo.optouts = demo.optouts.filter((o) => o.phone !== phone)
    return
  }
  check(await sb.from('wa_optouts').delete().eq('phone', phone))
}
