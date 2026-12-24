// The history of notifications (Admin → App): by the time each one went out, not by the day it was written. One that
// was scheduled days ahead belongs on the day the phones got it.
// A cancelled one never went out: it stays on the day it was written, not on the later day it was meant for.
export const wentAt = (c) => (c.status === 'cancelled' ? c.created_at : c.send_at || c.created_at)
const at = (c) => new Date(wentAt(c)).getTime()

/** Every notification that is no longer waiting, the newest first. */
export const pastPushes = (list) => (list ?? []).filter((c) => c.status !== 'scheduled').sort((a, b) => at(b) - at(a))

/** What went out in the last days: how many notifications, phones reached and phones missed. Waiting ones don't count. */
export function pushTotals(list, days = 30, now = Date.now()) {
  const gone = pastPushes(list).filter((c) => c.status === 'sent' && at(c) > now - days * 86_400_000)
  return { count: gone.length, sent: gone.reduce((t, c) => t + (c.sent || 0), 0), failed: gone.reduce((t, c) => t + (c.failed || 0), 0) }
}

/** Why some phones were not reached. push-notify writes an error only when it was more than "the app is gone". */
export function whyMissed(c) {
  if (!c.failed) return ''
  if (!c.error) return 'app removed'
  // "Some did not go: 500 INTERNAL: Internal error occurred." → "500 INTERNAL"
  return `app removed, or an error (${c.error.replace(/^Some did not go: /, '').split(':')[0].slice(0, 60)})`
}

const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
/** "Today, 24 Dec", "Yesterday, 23 Dec" or "Tue, 22 Dec". */
export function dayName(iso, now = new Date()) {
  const d = new Date(iso)
  const ago = Math.round((day(now) - day(d)) / 86_400_000)
  const near = ago === 0 || ago === 1
  const text = d.toLocaleDateString('en-IN', { ...(near ? {} : { weekday: 'short' }), day: 'numeric', month: 'short', ...(ago < 300 ? {} : { year: 'numeric' }) })
  return ago === 0 ? `Today, ${text}` : ago === 1 ? `Yesterday, ${text}` : text
}
export const clock = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
