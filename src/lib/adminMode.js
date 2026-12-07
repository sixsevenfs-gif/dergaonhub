// Two ways into the same admin. /admintc opens everything (it marks this tab, then shows the admin as usual);
// /admin opened any other way leaves out the pages below, for every login, the owner too. Closing the tab ends
// the full admin: open /admintc again. Only what the menu shows changes: the database rules stay the same.
const KEY = 'jz_admin_full'

// Pages left out of /admin (a path and everything under it). Change this list to show or hide more.
export const LIMITED_HIDE = [
  '/admin/books',              // Hisaab
  '/admin/food/payouts',       // money owed to restaurants
  '/admin/money',              // Jholzo Money
  '/admin/settings',           // UPI, fees, team logins, delivery km
  '/admin/activity',           // who changed what
  '/admin/approvals',
  '/admin/delete-orders',
  '/admin/food/delete-orders',
  '/admin/food/settings',
  '/admin/app',                // notifications, banners, app update, maintenance
  '/admin/summary',            // daily sales summary
  '/admin/top-items',
  '/admin/customers',
  '/admin/carts',
  '/admin/logins',
]
// Pages left out of /admin, but not the pages under them.
export const LIMITED_HIDE_EXACT = ['/admin/food']   // Food home: sales and markup numbers

export function isFullAdmin() {
  try { return sessionStorage.getItem(KEY) === '1' } catch { return false }
}

export function openFullAdmin() {
  try { sessionStorage.setItem(KEY, '1') } catch { /* private mode: stays limited */ }
}

export function hiddenHere(path) {
  if (isFullAdmin()) return false
  const p = path.replace(/\/+$/, '') || '/'
  return LIMITED_HIDE_EXACT.includes(p) || LIMITED_HIDE.some((h) => p === h || p.startsWith(`${h}/`))
}

// /admin shows only the orders being worked on: placed today (India time), or not delivered or cancelled yet.
// No sales totals, no older days. /admintc shows everything.
export function limitedOrders(list, placedDay, today) {
  if (isFullAdmin()) return list
  return (list ?? []).filter((o) => placedDay(o) === today || !['delivered', 'cancelled'].includes(o.status))
}
