import { useLocation } from 'react-router-dom'

// When jholzo.com/ shows the "Download Jholzo" page (pages/customer/Landing.jsx) and when it is the shop.

const SHOP_KEY = 'jz_shop'
const LANDING_HOSTS = ['jholzo.com', 'www.jholzo.com', 'localhost', '127.0.0.1']

// Remembers, for this browser tab, that the visitor wants the shop (after /shop, a product link, any shop page).
export function wantShop() {
  try { sessionStorage.setItem(SHOP_KEY, '1') } catch { /* private mode */ }
}

// The download page shows only for a fresh visit to exactly jholzo.com/ (no ?p= product link, no ?all=1, not
// after moving around the shop, not on jholzo.pages.dev). Everything else at "/" is the shop as before.
export function useShowLanding() {
  const { pathname, search, key } = useLocation()
  if (pathname !== '/' || search || key !== 'default') return false
  if (typeof window === 'undefined' || !LANDING_HOSTS.includes(window.location.hostname)) return false
  try { if (sessionStorage.getItem(SHOP_KEY)) return false } catch { /* private mode */ }
  return true
}
