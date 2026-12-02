import { useLocation } from 'react-router-dom'

// When jholzo.com/ shows the "Download Jholzo" page (pages/customer/Landing.jsx) and when it is the shop.

const LANDING_HOSTS = ['jholzo.com', 'www.jholzo.com', 'localhost', '127.0.0.1']

// The download page shows whenever jholzo.com/ is opened or reloaded (no ?p= product link, no ?all=1, not on
// jholzo.pages.dev). Moving around inside the shop (its "/" links, /shop) stays in the shop; a reload of jholzo.com/
// goes back to the download page, because the shop now lives at jholzo.com/shop and jholzo.pages.dev.
// The router's key for the page as it was loaded (a reload keeps the key the router saved, so compare with that):
// any move inside the site after loading has a new key.
const LOADED_KEY = (typeof window !== 'undefined' && window.history.state?.key) || 'default'

export function useShowLanding() {
  const { pathname, search, key } = useLocation()
  if (pathname !== '/' || search || key !== LOADED_KEY) return false
  if (typeof window === 'undefined' || !LANDING_HOSTS.includes(window.location.hostname)) return false
  return true
}
