// A product's new name, tidied; throws when it can't be used. Everything else (orders, buying price, the shop's list,
// Popular) hangs on the product's id, so a new name changes nothing but the name; old orders keep the name they had.
export function cleanProductName(name) {
  const n = String(name ?? '').replace(/\s+/g, ' ').trim()
  if (n.length < 2) throw new Error('Write the name of the product.')
  if (n.length > 80) throw new Error('This name is too long. Keep it under 80 letters.')
  return n
}
