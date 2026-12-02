import { useEffect, useRef } from 'react'
import html from './landing.html?raw'
import { LEGAL, showGroup } from '../../config.js'
import { getStore } from '../../lib/store.js'
import { useData } from '../../lib/useData.js'
import './landing.css'

// jholzo.com home: the "Download Jholzo" page for the posters' QR code (Google Play and App Store buttons).
// The shop itself stays on the website: jholzo.com/shop, or https://jholzo.pages.dev (the same website on its
// Cloudflare address, which the Android app does not catch, so the apps' Coming soon "Shop on Website" button
// opens it in the browser). The page is made from download-page/index.html (landing.html + landing.css).

export default function Landing() {
  const root = useRef(null)
  const { data: store } = useData(getStore)
  // The group's name only when Admin → Settings shows it (else the brand).
  useEffect(() => {
    const co = root.current?.querySelector('#lp-co')
    if (co) co.textContent = `© 2026 ${showGroup(store) ? LEGAL.COMPANY : LEGAL.BRAND}`
  }, [store])
  useEffect(() => {
    const el = root.current
    const title = document.title
    document.title = 'Download Jholzo · Food & Grocery in 30 Minutes'
    // The visitor's own store button: Android sees Google Play first (with a ring), iPhone the App Store first.
    const ua = navigator.userAgent || ''
    const android = /Android/i.test(ua)
    const ios = !android && (/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))
    const mine = android ? el.querySelector('#android') : ios ? el.querySelector('#ios') : null
    if (mine) {
      mine.classList.add('mine')
      if (ios) el.querySelector('#stores')?.prepend(mine)
    }
    // "#how" / "#why" / "#download" links scroll on this page without changing the address (a changed address
    // would turn this into the shop).
    const onClick = (e) => {
      const a = e.target.closest('a[href^="#"]')
      if (!a || !el.contains(a)) return
      e.preventDefault()
      const id = a.getAttribute('href').slice(1)
      const to = id ? el.querySelector(`#${CSS.escape(id)}`) : null
      if (to) to.scrollIntoView({ block: 'start' })
      else window.scrollTo({ top: 0 })
    }
    el.addEventListener('click', onClick)
    return () => {
      el.removeEventListener('click', onClick)
      document.title = title
    }
  }, [])
  // Our own fixed page (landing.html), not anything a visitor typed.
  return <div ref={root} className="lp" dangerouslySetInnerHTML={{ __html: html }} />
}
