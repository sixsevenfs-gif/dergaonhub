import { useCallback, useEffect, useRef, useState } from 'react'

// Rings while an order waits that nobody on this phone has seen: a two-tone bell every 2 seconds and a vibration, for
// up to 90 seconds or until "Seen". A phone allows sound only after one tap on the page: `blocked` says so.
let ctx = null
function context() {
  ctx ??= new (window.AudioContext || window.webkitAudioContext)()
  return ctx
}
function bell() {
  const c = context()
  for (const [i, f] of [880, 1175, 880].entries()) {
    const osc = c.createOscillator()
    const gain = c.createGain()
    osc.type = 'triangle'
    osc.frequency.value = f
    const t = c.currentTime + i * 0.22
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(0.7, t + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.21)
    osc.connect(gain).connect(c.destination)
    osc.start(t)
    osc.stop(t + 0.22)
  }
  navigator.vibrate?.([250, 120, 250])
}

export function useRing(orders) {
  const seen = useRef(null)
  const [fresh, setFresh] = useState([])
  const [blocked, setBlocked] = useState(false)

  useEffect(() => {
    if (!orders) return
    const todo = orders.filter((o) => o.group === 'todo')
    // What was already waiting when the page opened does not ring; it is on the screen.
    if (!seen.current) { seen.current = new Set(todo.map((o) => o.key)); return }
    const news = todo.filter((o) => !seen.current.has(o.key))
    news.forEach((o) => seen.current.add(o.key))
    // Taken or cancelled meanwhile: no need to ring for it any more.
    setFresh((was) => {
      const still = was.map((w) => todo.find((o) => o.key === w.key)).filter(Boolean)
      return news.length || still.length !== was.length ? [...still, ...news] : was
    })
  }, [orders])

  const ringing = fresh.length > 0
  const newest = fresh.at(-1)?.key
  useEffect(() => {
    if (!ringing) return undefined
    let n = 0
    const once = () => {
      try {
        const c = context()
        if (c.state === 'suspended') { c.resume().catch(() => {}); setBlocked(true) } else setBlocked(false)
        bell()
      } catch { setBlocked(true) }
      if (++n >= 45) clearInterval(t)
    }
    const t = setInterval(once, 2000)
    once()
    return () => { clearInterval(t); navigator.vibrate?.(0) }
  }, [ringing, newest])

  // Any tap on the page allows the sound from then on.
  useEffect(() => {
    const allow = () => { try { const c = context(); if (c.state === 'suspended') c.resume().then(() => setBlocked(false)).catch(() => {}) } catch { /* no sound on this phone */ } }
    document.addEventListener('pointerdown', allow)
    return () => document.removeEventListener('pointerdown', allow)
  }, [])

  return { fresh, blocked, stop: useCallback(() => setFresh([]), []), test: bell }
}

// Keeps the screen on while the panel is open (where the phone allows it), so an order can ring.
const KEY = 'jz_manage_awake'
export function useAwake() {
  const can = typeof navigator !== 'undefined' && 'wakeLock' in navigator
  const [on, setOnState] = useState(() => { try { return can && localStorage.getItem(KEY) === '1' } catch { return false } })
  useEffect(() => {
    if (!on || !can) return undefined
    let lock = null
    let gone = false
    const ask = async () => {
      if (document.visibilityState !== 'visible') return
      try { lock = await navigator.wakeLock.request('screen'); if (gone) lock.release() } catch { /* low battery: the phone says no */ }
    }
    ask()
    document.addEventListener('visibilitychange', ask)
    return () => { gone = true; document.removeEventListener('visibilitychange', ask); lock?.release().catch(() => {}) }
  }, [on, can])
  const setOn = (v) => { setOnState(v); try { localStorage.setItem(KEY, v ? '1' : '0') } catch { /* private mode */ } }
  return { can, on, setOn }
}
