// Since 2026-12-22: where a customer is and when their order came, for the rider page's order cards.

// "7:42 pm · 23 min ago" (with the day when it is not today).
export function placedText(iso) {
  if (!iso) return ''
  const at = new Date(iso)
  const zone = { timeZone: 'Asia/Kolkata' }
  const sameDay = at.toLocaleDateString('en-CA', zone) === new Date().toLocaleDateString('en-CA', zone)
  const time = at.toLocaleTimeString('en-IN', { ...zone, hour: 'numeric', minute: '2-digit' })
  const mins = Math.max(0, Math.floor((Date.now() - at.getTime()) / 60000))
  const ago = mins < 60 ? `${mins} min ago` : mins < 24 * 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min ago` : ''
  return `${sameDay ? '' : `${at.toLocaleDateString('en-IN', { ...zone, day: 'numeric', month: 'short' })}, `}${time}${ago ? ` · ${ago}` : ''}`
}

// The customer's pin in Google Maps (the typed address when the order has no pin).
export function mapLink(lat, lng, address) {
  if (lat != null && lng != null) return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`
  return address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}` : ''
}
