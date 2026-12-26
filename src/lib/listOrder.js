// The order of the restaurants in the app (update 148). Three parts, always in this order:
//   top     the owner's own order
//   az      everyone else, A to Z (sorted by the database)
//   bottom  the owner's own order
// A list is [{ id, part }], as the app shows it. Every function returns a new list; the A to Z part always stays A to Z,
// so moving someone past a restaurant of that part takes that restaurant along into the top (or bottom) part.

/** One place up (-1) or down (+1). */
export function moveOne(list, id, step) {
  const from = list.findIndex((r) => r.id === id)
  const to = from + step
  if (from < 0 || to < 0 || to >= list.length) return list
  const mine = list[from].part
  const theirs = list[to].part
  const next = list.map((r) => ({ ...r }))
  next[from] = { ...list[to] }
  next[to] = { ...list[from] }
  if (mine === theirs && mine !== 'az') return next
  if (step < 0) {
    // Up inside A to Z, or up into the top part: the top part now reaches down to where it is.
    if (mine === 'az' && theirs === 'az') return next.map((r, i) => (i <= to ? { ...r, part: 'top' } : r))
    if (mine === 'az' && theirs === 'top') return next.map((r, i) => (i <= from ? { ...r, part: 'top' } : r))
    // Up out of the bottom part, past an A to Z one: that one joins the bottom part, under it.
    if (mine === 'bottom' && theirs === 'az') { next[from].part = 'bottom'; return next }
    next[to].part = 'top'; next[from].part = 'bottom'
    return next
  }
  if (mine === 'az' && theirs === 'az') return next.map((r, i) => (i >= to ? { ...r, part: 'bottom' } : r))
  if (mine === 'az' && theirs === 'bottom') return next.map((r, i) => (i >= from ? { ...r, part: 'bottom' } : r))
  if (mine === 'top' && theirs === 'az') { next[from].part = 'top'; return next }
  next[to].part = 'bottom'; next[from].part = 'top'
  return next
}

/** First of all, or last of all. */
export function moveEnd(list, id, part) {
  const r = list.find((x) => x.id === id)
  if (!r) return list
  const rest = list.filter((x) => x.id !== id)
  return part === 'top' ? [{ ...r, part }, ...rest] : [...rest, { ...r, part }]
}

/** What the database is sent. */
export const orderParts = (list) => ({
  top: list.filter((r) => r.part === 'top').map((r) => r.id),
  bottom: list.filter((r) => r.part === 'bottom').map((r) => r.id),
})
/** The same without one restaurant's own place: it goes back to A to Z (the database knows where that is). */
export const partsWithout = (list, id) => orderParts(list.filter((r) => r.id !== id))
