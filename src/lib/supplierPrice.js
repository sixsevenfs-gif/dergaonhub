// The sabzi supplier's price rule (update 091), the same maths as the database functions supplier_qty,
// supplier_unit, supplier_price and supplier_markup_for. The database is what really sets prices; this is for
// the demo and for showing the owner what a markup would give.

const SIZE = /^\s*([0-9]+(?:\.[0-9]+)?)\s*(kg|kgs|g|gm|gms|gram|grams|pc|pcs|piece|pieces)\b/

// How much of the rate unit one pack is: '500 g' → 0.5 (kg), '1 kg' → 1, '6 pc' → 6. Anything else: 1 pack.
export function qtyOf(size) {
  const m = String(size ?? '').toLowerCase().match(SIZE)
  if (!m || !(Number(m[1]) > 0)) return 1
  return ['g', 'gm', 'gms', 'gram', 'grams'].includes(m[2]) ? Number(m[1]) / 1000 : Number(m[1])
}

export function unitOf(size) {
  const m = String(size ?? '').toLowerCase().match(SIZE)
  if (!m) return 'pack'
  return ['pc', 'pcs', 'piece', 'pieces'].includes(m[2]) ? 'pc' : 'kg'
}

// Postgres round(): halves go away from zero.
const pgRound = (x) => Math.sign(x) * Math.round(Math.abs(x))

// Buy price + markup, then the nearest clean figure (₹1 under ₹15, ₹5 up to ₹200, ₹10 above); at least ₹2 kept.
export function supplierPrice(cost, markup = 20) {
  const t = cost * (1 + (markup ?? 20) / 100)
  const step = t < 15 ? 1 : t < 200 ? 5 : 10
  let p = pgRound(t / step) * step
  while (p < cost + 2) p += step
  return Math.max(Math.round(p), 1)
}

export const slabMarkup = (cost, s) => (cost < 30 ? s.low : cost <= 60 ? s.mid : s.high)

export const UNIT_WORD = { kg: 'kg', pc: 'piece', pack: 'pack' }
