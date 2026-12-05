// jholzo.com/ (the posters' and cards' QR code): a phone goes straight to its app store, like other apps' QR
// codes do. Android → Google Play, iPhone / iPad → App Store. Computers, search engines and link previews
// (WhatsApp, Facebook…) still get the "Download Jholzo" page, and so does anyone with ?web (jholzo.com/?web).
// A phone with the Jholzo app already installed opens the app itself (app links), without reaching this.
// Only "/" runs this (Cloudflare Pages Function); every other page is served as before.
const PLAY = 'https://play.google.com/store/apps/details?id=com.jholzo.app'
const APP_STORE = 'https://apps.apple.com/in/app/jholzo/id6836980141'
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|twitter|discord|slack|lighthouse|headless/i

export function onRequestGet({ request, next }) {
  const url = new URL(request.url)
  const ua = request.headers.get('user-agent') || ''
  if (url.search || BOT.test(ua)) return next()
  const to = /Android/i.test(ua) ? PLAY : /iPhone|iPad|iPod/i.test(ua) ? APP_STORE : null
  if (!to) return next()
  return new Response(null, { status: 302, headers: { Location: to, 'Cache-Control': 'no-store', Vary: 'User-Agent' } })
}
