import { createContext, useContext } from 'react'

// Who is using the dashboard: 'owner' (admins table), 'executive' (order desk, update 032) or 'viewer' (sees, never
// changes: update 094; the database makes every one of its requests read-only).
// Owner-only buttons are hidden from the executive; the database refuses those actions too.
export const RoleContext = createContext('owner')

export function useRole() {
  const role = useContext(RoleContext)
  return { role, isOwner: role === 'owner', isExecutive: role === 'executive', isViewer: role === 'viewer' }
}

// The pages a Viewer has (update 094), and their order pages.
export const VIEWER_PAGES = [
  '/admin', '/admin/orders', '/admin/products', '/admin/top-items',
  '/admin/food', '/admin/food/orders', '/admin/food/restaurants',
  '/admin/app', '/admin/app/users', '/admin/app/banners', '/admin/app/notifications', '/admin/app/updates', '/admin/app/status',
]
export function viewerMayOpen(path) {
  const p = path.replace(/\/+$/, '') || '/'
  return VIEWER_PAGES.includes(p) || /^\/admin\/orders\/[^/]+$/.test(p) || /^\/admin\/food\/orders\/[^/]+$/.test(p)
}
