import { useEffect } from 'react'

// Soft "tick" sounds for the Admin, made in the browser (Web Audio, no sound files): a short click on buttons and
// links, a deeper "tock" when switching part (Grocery / Food / …) and a higher one on switches and checkboxes.
// The owner can turn them off with the speaker button at the top; the choice is kept on this phone or laptop.

const KEY = 'jz-admin-sound'
let ctx = null
let noise = null

export function soundOn() {
  try {
    return localStorage.getItem(KEY) !== 'off'
  } catch {
    return true
  }
}

export function saveSoundOn(on) {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off')
  } catch {
    // Private mode: the sound simply stays on for this visit.
  }
}

function audio() {
  if (!ctx) {
    const A = window.AudioContext || window.webkitAudioContext
    if (!A) return null
    ctx = new A()
  }
  if (ctx.state === 'suspended') ctx.resume()
  return ctx
}

// One tick: a tiny burst of noise (the "click") over a short falling tone (the "body").
export function playClick(kind = 'tap') {
  const a = audio()
  if (!a) return
  const t = a.currentTime
  const tone = { nav: 560, toggle: 1500, tap: 1250 }[kind] ?? 1250
  const loud = { nav: 0.11, toggle: 0.06, tap: 0.07 }[kind] ?? 0.07

  const o = a.createOscillator()
  const g = a.createGain()
  o.type = 'triangle'
  o.frequency.setValueAtTime(tone, t)
  o.frequency.exponentialRampToValueAtTime(tone * 0.55, t + 0.06)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(loud, t + 0.004)
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08)
  o.connect(g).connect(a.destination)
  o.start(t)
  o.stop(t + 0.09)

  if (!noise) {
    const len = Math.floor(a.sampleRate * 0.012)
    noise = a.createBuffer(1, len, a.sampleRate)
    const d = noise.getChannelData(0)
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3
  }
  const n = a.createBufferSource()
  n.buffer = noise
  const hp = a.createBiquadFilter()
  hp.type = 'highpass'
  hp.frequency.value = kind === 'nav' ? 1800 : 2600
  const ng = a.createGain()
  ng.gain.value = kind === 'nav' ? 0.16 : 0.12
  n.connect(hp).connect(ng).connect(a.destination)
  n.start(t)
}

const CLICKABLE = 'button, a[href], [role="tab"], [role="button"], summary, select, input[type="checkbox"], input[type="radio"], label'

// Plays the tick for every press inside the Admin while `on` is true.
export function useClickSounds(on) {
  useEffect(() => {
    if (!on) return undefined
    const press = (e) => {
      if (e.button !== undefined && e.button !== 0) return
      const el = e.target instanceof Element ? e.target.closest(CLICKABLE) : null
      if (!el || !el.closest('.tsl') || el.disabled || el.getAttribute('aria-disabled') === 'true') return
      const kind = el.closest('[data-sound]')?.getAttribute('data-sound')
        ?? (el.matches('input[type="checkbox"], input[type="radio"], [role="switch"]') ? 'toggle' : 'tap')
      playClick(kind)
    }
    document.addEventListener('pointerdown', press, true)
    return () => document.removeEventListener('pointerdown', press, true)
  }, [on])
}
