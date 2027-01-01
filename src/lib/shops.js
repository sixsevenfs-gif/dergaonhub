// A grocery shop that supplies Jholzo (update 142; first Ranjit Store, jholzo.com/seller) and the owner's side of it
// (Admin → Ranjit Store). The shop writes what it charges Jholzo and marks stock; it never gets Jholzo's price.
// Demo mode (no database) keeps an example in this tab.
import { supabase as sb } from './supabase.js'
import { compressImage } from './image.js'

const missing = (e) => /does not exist|Could not find|schema cache|PGRST20[0-9]/i.test(String(e?.message ?? e))
async function rpc(name, args = {}) {
  const { data, error } = await sb.rpc(name, args)
  if (error) throw new Error(/fetch|network/i.test(error.message) ? 'No internet. Please try again.' : error.message)
  return data
}
const num = (v) => (v == null || v === '' ? null : Number(v))

/* ---------- demo ---------- */

const D = (id, name, size, category, photo, mrp, cost, loose = false, inStock = true) => ({ id, name, size, category, photo, mrp, cost, loose, in_stock: inStock, cost_at: cost ? new Date(Date.now() - 86400000).toISOString() : null })
const demo = {
  shop: 'Ranjit Store',
  items: [
    D('d1', 'Aashirvaad Shudh Chakki Atta', '5 kg', 'Atta & Flour', '/products/radha-bhog-chakki-fresh-atta-2kg.jpg', 298, 270),
    D('d2', 'Radha Bhog Maida', '1 kg', 'Atta & Flour', '/products/radha-bhog-premium-suji-500g.jpg', 65, null),
    D('d3', 'Apple (Seb)', '250 g', 'Fruits & Vegetables', '/products/stayfree-secure-xl.jpg', null, 38, true),
    D('d4', 'Moong Dal', '1 kg', 'Daal', '', null, 100, true, false),
    D('d5', 'Maggi 2-Minute Masala Noodles', '₹10 pack', 'Snacks & Biscuits', '', 10, 8.5),
  ],
  requests: [{ id: 'r1', name: 'Tata Salt', size: '1 kg', mrp: 28, cost: 24, photo: '', status: 'waiting', owner_note: '', created_at: new Date().toISOString() }],
  rows: [], markup: 20,
  catalog: [
    { id: 'c1', name: 'Tata Salt', size: '1 kg', category: 'Salt, Sugar & Masala', photo: '', price: 28, mrp: null },
    { id: 'c2', name: 'Britannia Marie Gold', size: '250 g', category: 'Snacks & Biscuits', photo: '/products/anmol-butter-bake-119g.jpg', price: 40, mrp: null },
    { id: 'c3', name: 'Fortune Sunflower Oil', size: '1 L', category: 'Oil & Ghee', photo: '', price: 175, mrp: 185 },
  ],
}
const demoRule = (cost) => { const t = cost * (1 + demo.markup / 100); const step = t < 15 ? 1 : t < 200 ? 5 : 10; let p = Math.round(t / step) * step; while (p < cost + 2) p += step; return p }

/* ---------- the shop ---------- */

/** Who is logged in here: { email, shop } (shop null: not a shop login). */
export async function sellerSession() {
  if (!sb) return { email: 'demo', shop: 'ranjit' }
  const { data } = await sb.auth.getSession()
  if (!data.session) return { email: '', shop: null }
  const { data: shop, error } = await sb.rpc('my_shop')
  return { email: data.session.user.email, shop: error ? null : shop }
}
export async function sellerSignIn(email, password) {
  const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password })
  if (error) throw new Error(/invalid login/i.test(error.message) ? 'Wrong email or password.' : error.message)
  const s = await sellerSession()
  if (!s.shop) { await sb.auth.signOut({ scope: 'local' }); throw new Error('This login is not a Jholzo shop.') }
  return s
}
export async function sellerSignOut() {
  if (sb) await sb.auth.signOut({ scope: 'local' })   // this phone only
}

/** { shop, items: [...], requests: [...] }. Null before update 142. */
export async function shopHome() {
  if (!sb) return structuredClone({ shop: demo.shop, items: demo.items, requests: demo.requests })
  const { data, error } = await sb.rpc('shop_home')
  if (error) { if (missing(error)) return null; throw new Error(error.message) }
  return { ...data, items: data.items.map(item), requests: data.requests.map((r) => ({ ...r, mrp: num(r.mrp), cost: num(r.cost) })) }
}
const item = (i) => ({ ...i, mrp: num(i.mrp), cost: num(i.cost), ask_cost: num(i.ask_cost), ask_mrp: num(i.ask_mrp), refused_cost: num(i.refused_cost) })
/** The shop's new price (and MRP): it waits for the owner's yes (update 155). True: waiting; false: it was the price already. */
export async function shopSetCost(id, cost, mrp) {
  if (!sb) {
    const i = demo.items.find((x) => x.id === id)
    const newMrp = mrp && Number(mrp) !== i.mrp ? Number(mrp) : null
    const same = Number(cost) === i.cost && newMrp == null
    Object.assign(i, { ask_cost: same ? null : Number(cost), ask_mrp: same ? null : newMrp, ask_at: same ? null : new Date().toISOString(), refused_cost: null })
    return !same
  }
  const r = await rpc('shop_set_cost', { p_product: id, p_cost: Number(cost), p_mrp: mrp === '' || mrp == null ? null : Number(mrp) })
  return !!r?.waiting
}
export async function shopSetStock(id, inStock) {
  if (!sb) return void (demo.items.find((i) => i.id === id).in_stock = inStock)
  await rpc('shop_set_stock', { p_product: id, p_in_stock: inStock })
}
/** Every app item no shop has yet (update 143): [{ id, name, size, category, photo, price, mrp }]. Null before 143. */
export async function shopCatalog() {
  if (!sb) return demo.catalog.map((c) => ({ ...c }))
  const { data, error } = await sb.rpc('shop_catalog')
  if (error) { if (missing(error)) return null; throw new Error(error.message) }
  return data
}
export async function shopClaim(item) {
  if (!sb) {
    demo.catalog = demo.catalog.filter((c) => c.id !== item.id)
    demo.items.push({ ...item, cost: null, loose: false, in_stock: true, cost_at: null, mrp: item.mrp ?? item.price })
    return
  }
  await rpc('shop_claim', { p_product: item.id })
}
export async function shopUnclaim(item) {
  if (!sb) {
    demo.items = demo.items.filter((i) => i.id !== item.id)
    demo.catalog.push({ id: item.id, name: item.name, size: item.size, category: item.category, photo: item.photo, price: 50, mrp: item.mrp })
    return
  }
  await rpc('shop_unclaim', { p_product: item.id })
}

/** A new item for the owner to approve. photo: a File from the camera. */
export async function shopRequestItem({ file, name, size, mrp, cost, note, shop }) {
  if (!sb) {
    demo.requests.unshift({ id: `r${Date.now()}`, name, size, mrp: num(mrp), cost: Number(cost), photo: file ? URL.createObjectURL(file) : '', status: 'waiting', owner_note: '', created_at: new Date().toISOString() })
    return
  }
  if (!file) throw new Error('Take a photo first.')
  const dataUrl = await compressImage(file, 1000, 140)
  const [head, body] = dataUrl.split(',')
  const blob = new Blob([Uint8Array.from(atob(body), (c) => c.charCodeAt(0))], { type: head.match(/^data:([^;]+)/)?.[1] ?? 'image/jpeg' })
  const path = `shop-requests/${shop}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`
  const up = await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' })
  if (up.error) throw new Error(up.error.message)
  const url = sb.storage.from('photos').getPublicUrl(path).data.publicUrl
  await rpc('shop_request_item', { p_name: name, p_size: size, p_mrp: num(mrp), p_cost: Number(cost), p_photo: url, p_note: note ?? '' })
}

/* ---------- the owner ---------- */

export async function adminShopBoard(id = 'ranjit') {
  if (!sb) {
    const items = demo.items.map((i) => ({ ...i, price: i.loose && i.cost ? demoRule(i.cost) : i.mrp ?? 50, compare: null, new: false, ask_rule: i.loose && i.ask_cost ? demoRule(i.ask_cost) : null, rule: i.cost ? demoRule(i.cost) : null }))
    return { may_decide: true, shop: { id, name: demo.shop, markup: demo.markup, login: { email: 'six@gmail.com', last: new Date().toISOString() } }, items, requests: structuredClone(demo.requests), log: demo.rows,
      categories: [['atta', 'Atta & Flour'], ['masala', 'Salt, Sugar & Masala'], ['snacks', 'Snacks & Biscuits'], ['daal', 'Daal'], ['vegetables', 'Fruits & Vegetables']].map(([i, n]) => ({ id: i, name: n })) }
  }
  const { data, error } = await sb.rpc('admin_shop_board', { p_shop: id })
  if (error) { if (missing(error)) return null; throw new Error(error.message) }
  return { ...data, items: data.items.map(item), requests: data.requests.map((r) => ({ ...r, mrp: num(r.mrp), cost: num(r.cost) })) }
}
/** The owner's yes or no to a price the shop asked for (update 155). price: a new price for customers, or null to leave it. */
export async function adminShopDecide(i, yes, price) {
  if (!sb) {
    const d = demo.items.find((x) => x.id === i.id)
    Object.assign(d, yes ? { cost: d.ask_cost, mrp: d.ask_mrp ?? d.mrp, cost_at: new Date().toISOString() } : { refused_cost: d.ask_cost }, { ask_cost: null, ask_mrp: null, ask_at: null })
    return
  }
  await rpc('admin_shop_decide', { p_product: i.id, p_yes: yes, p_cost: i.ask_cost, p_price: price == null || price === '' ? null : Number(price) })
}
/** Prices and new items waiting for the owner (0 before update 155). */
export async function adminShopWaiting() {
  if (!sb) return demo.items.filter((i) => i.ask_cost != null).length + demo.requests.filter((r) => r.status === 'waiting').length
  const { data, error } = await sb.rpc('admin_shop_waiting')
  return error ? 0 : data ?? 0
}
export async function adminShopApprove(r, f) {
  if (!sb) return void Object.assign(demo.requests.find((x) => x.id === r.id), { status: 'added' })
  await rpc('admin_shop_approve', { p_request: r.id, p_name: f.name, p_size: f.size, p_category: f.category, p_price: Number(f.price), p_mrp: num(f.mrp), p_loose: !!f.loose })
}
export async function adminShopReject(r, note) {
  if (!sb) return void Object.assign(demo.requests.find((x) => x.id === r.id), { status: 'rejected', owner_note: note })
  await rpc('admin_shop_reject', { p_request: r.id, p_note: note ?? '' })
}
export async function adminShopItem(id, price, loose) {
  if (!sb) return void Object.assign(demo.items.find((i) => i.id === id), { loose })
  await rpc('admin_shop_item', { p_product: id, p_price: price === '' || price == null ? null : Number(price), p_loose: loose })
}
export const adminShopSeen = (id) => (sb ? rpc('admin_shop_seen', { p_shop: id }) : null)
export const adminShopRemove = (id) => (sb ? rpc('admin_shop_remove', { p_product: id }) : void (demo.items = demo.items.filter((i) => i.id !== id)))
export const adminShopMarkup = (id, markup) => (sb ? rpc('admin_shop_markup', { p_shop: id, p_markup: Number(markup) }) : void (demo.markup = Number(markup)))
