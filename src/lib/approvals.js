// Changes made by a Viewer login (update 094) don't happen by themselves: the page's call is saved as a request,
// and Admin → Approvals replays it with the owner's login when the owner taps Approve.
import { supabase as sb } from './supabase.js'
import { compressImage } from './image.js'

let viewer = false
/** Set by the dashboard once it knows who is logged in. */
export const setViewerMode = (on) => { viewer = !!on }
export const isViewerMode = () => viewer

// What each kind of change is called, for the owner's list.
const LABEL = {
  updateProduct: 'Product change', setProductAvailable: 'Stock change', confirmOrder: 'Confirm order', cancelOrder: 'Cancel order',
  assignRider: 'Assign rider', setPaused: 'Pause / open the store', saveAppControl: 'App setting', saveBanner: 'Banner',
  deleteBanner: 'Delete banner', sendPush: 'Send notification', schedulePush: 'Schedule notification', saveComingSoon: 'Coming soon page',
  setFoodStatus: 'Food order status', assignFoodRider: 'Food rider',
}
export const changeLabel = (fn) => LABEL[fn] ?? fn

function describe(fn, args) {
  const a = args ?? []
  const pick = (o) => Object.entries(o ?? {}).filter(([, v]) => typeof v !== 'object' || v === null).slice(0, 6)
    .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${typeof v === 'string' && v.startsWith('data:') ? 'new photo' : String(v).slice(0, 60)}`).join(', ')
  switch (fn) {
    case 'updateProduct': return pick(a[1])
    case 'setProductAvailable': return a[1] ? 'In stock' : 'Out of stock'
    case 'cancelOrder': return a[1] ? `Reason: ${a[1]}` : ''
    case 'setPaused': return a[0] ? 'Pause the store' : 'Open the store'
    case 'sendPush': case 'schedulePush': return `“${a[0]?.title ?? ''}” · ${a[0]?.body ?? ''}`.slice(0, 160)
    case 'setFoodStatus': return `→ ${a[1]}${a[2] ? ` (${a[2]})` : ''}`
    case 'saveAppControl': case 'saveComingSoon': case 'saveBanner': return pick(a[0])
    default: return ''
  }
}

const DEMO_KEY = 'jholzo-demo-change-requests'
const demoList = () => {
  try { return JSON.parse(localStorage.getItem(DEMO_KEY) || '[]') } catch { return [] }
}
const demoSave = (l) => {
  try { localStorage.setItem(DEMO_KEY, JSON.stringify(l)) } catch { /* demo only */ }
}

function toast(text) {
  window.dispatchEvent(new CustomEvent('jz-toast', { detail: text }))
}

/**
 * Runs `run` for everyone but a Viewer; a Viewer's change is sent to the owner instead (and nothing changes now).
 * Files in the arguments travel as photos (data URLs) and are uploaded when the owner approves.
 */
export async function viaApproval(fn, args, run) {
  if (!viewer) return run()
  const clean = await Promise.all((args ?? []).map(async (v) => (v instanceof File ? compressImage(v, 1200, 220) : v)))
  const label = changeLabel(fn)
  const details = describe(fn, clean)
  if (!sb) {
    demoSave([{ id: String(Date.now()), at: new Date().toISOString(), by_name: 'Viewer', fn, args: clean, label: `${label}${details ? ` · ${details}` : ''}`, status: 'pending', note: '' }, ...demoList()])
  } else {
    const { error } = await sb.rpc('viewer_request_change', { p_fn: fn, p_args: clean, p_label: `${label}${details ? ` · ${details}` : ''}` })
    if (error) throw new Error(error.message)
  }
  toast('Sent to the owner for approval ✓')
  return { pending: true }
}

/** Owner: every request, newest first. Viewer: their own. [] before update 094. */
export async function changeRequests() {
  if (!sb) return demoList()
  const { data, error } = await sb.from('change_requests').select('*').order('at', { ascending: false }).limit(100)
  return error ? [] : data
}

export async function pendingChangeCount() {
  if (!sb) return demoList().filter((c) => c.status === 'pending').length
  const { count, error } = await sb.from('change_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending')
  return error ? 0 : count ?? 0
}

async function setStatus(id, status, note = '') {
  if (!sb) {
    demoSave(demoList().map((c) => (c.id === id ? { ...c, status, note, resolved_at: new Date().toISOString() } : c)))
    return
  }
  const { error } = await sb.from('change_requests').update({ status, note, resolved_at: new Date().toISOString() }).eq('id', id)
  if (error) throw new Error(error.message)
}

// The real calls, looked up when the owner approves (loaded then, so this file stays small for everyone else).
async function realCall(fn) {
  const store = await import('./store.js')
  const app = await import('./appAdmin.js')
  const food = await import('./foodAdmin.js')
  const f = store[fn] ?? app[fn] ?? food[fn]
  if (typeof f !== 'function') throw new Error(`Unknown change: ${fn}`)
  return f
}

// A photo sent as a data URL: upload it now with the owner's login and use its address.
async function uploadPhotos(v) {
  if (typeof v === 'string' && v.startsWith('data:image')) {
    const { uploadAppMedia } = await import('./appAdmin.js')
    // Not fetch(): the site's CSP blocks data: addresses.
    const [head, b64] = v.split(',')
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    const type = head.match(/data:([^;]+)/)?.[1] ?? 'image/jpeg'
    return uploadAppMedia(new File([bytes], 'photo.jpg', { type }), 'approved')
  }
  if (Array.isArray(v)) return Promise.all(v.map(uploadPhotos))
  if (v && typeof v === 'object') return Object.fromEntries(await Promise.all(Object.entries(v).map(async ([k, x]) => [k, await uploadPhotos(x)])))
  return v
}

/** Owner: do the change now (with the owner's login), then mark it approved; if it fails, mark it failed. */
export async function approveChange(c) {
  try {
    const f = await realCall(c.fn)
    const args = await uploadPhotos(c.args ?? [])
    await f(...args)
    await setStatus(c.id, 'approved')
  } catch (err) {
    await setStatus(c.id, 'failed', err.message)
    throw err
  }
}

export const rejectChange = (c, note = '') => setStatus(c.id, 'rejected', note)
