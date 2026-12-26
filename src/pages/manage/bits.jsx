import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, X } from 'lucide-react'
import { noAnswer } from '../../lib/quickFetch.js'

// Small shared pieces of the phone panel (/manage): everything big enough for a thumb.

export const box = 'rounded-3xl border border-black/5 bg-[#fff] shadow-[0_2px_10px_rgb(20_40_30/0.05)]'
export const big = 'flex min-h-13 w-full items-center justify-center gap-2 rounded-2xl px-4 text-[16px] font-bold transition active:scale-[.98] disabled:opacity-50'
export const green = `${big} bg-[#1f6b3a] text-white`
export const red = `${big} bg-[#d0211c] text-white`
export const plain = `${big} border border-black/10 bg-[#fff] text-[#14201a]`
export const small = 'inline-flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-xl border border-black/10 bg-[#fff] px-1.5 text-[14px] [&_svg]:shrink-0 font-semibold text-[#14201a] active:scale-[.98] disabled:opacity-50'
export const input = 'h-13 w-full rounded-2xl border border-black/15 bg-[#fff] px-4 text-[17px] text-[#14201a] focus:border-[#1f6b3a] focus:outline-none'

/** A big on/off switch. It moves at once when tapped; `onChange` returns the promise of the saving, and the switch goes
    back by itself when that fails. */
export function Switch({ on: saved, onChange, label, busy }) {
  const [want, setWant] = useState(null)
  const on = want ?? !!saved
  const tap = async () => {
    if (want !== null) return
    const work = onChange(!on)
    if (!work?.then) return      // it asks first (a sheet): nothing has changed yet
    setWant(!on)
    await work
    setWant(null)
  }
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} aria-busy={want !== null} disabled={busy && want === null} onClick={tap}
      className={`relative h-10 w-[68px] shrink-0 rounded-full transition-colors disabled:opacity-50 ${on ? 'bg-[#1f8a47]' : 'bg-neutral-300'}`}>
      <span className={`absolute top-1 grid size-8 place-items-center rounded-full bg-[#fff] text-neutral-500 shadow transition-[left] ${on ? 'left-8' : 'left-1'}`}>{want !== null && <LoaderCircle size={18} className="animate-spin" />}</span>
    </button>
  )
}

/** A sheet from the bottom of the screen. Closed by the X, a tap outside or Escape. */
export function Sheet({ title, text, onClose, children }) {
  const ref = useRef(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const was = document.activeElement
    ref.current?.focus()
    const key = (e) => e.key === 'Escape' && close.current()
    document.addEventListener('keydown', key)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', key)
      document.body.style.overflow = overflow
      was?.focus?.()
    }
  }, [])
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} className="absolute inset-0 bg-black/45" />
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
        className="tsl-in relative max-h-[88vh] w-full max-w-xl overflow-y-auto rounded-t-[28px] bg-[#fff] px-4 pb-[calc(20px+env(safe-area-inset-bottom))] pt-4 outline-none">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[20px] font-bold leading-tight">{title}</h2>
            {text && <p className="mt-1 text-[14px] text-neutral-600">{text}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-11 shrink-0 place-items-center rounded-full bg-neutral-100"><X size={20} /></button>
        </div>
        {children}
      </div>
    </div>
  )
}

/** Runs a button's work: { busy, error, run }. When no answer comes (a phone that just woke up, a weak signal) it tries
    once more by itself, so one tap is enough. { once: true }: never sent twice (money, cancelling). */
export function useRun() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const working = useRef(false)
  const run = async (fn, { once = false } = {}) => {
    if (working.current) return false
    working.current = true
    setBusy(true)
    setError('')
    navigator.vibrate?.(15)
    try {
      try {
        await fn()
      } catch (e) {
        if (once || !noAnswer(e)) throw e
        await new Promise((r) => setTimeout(r, 700))
        await fn()
      }
      return true
    } catch (e) {
      setError(noAnswer(e) ? (once ? 'No answer from the internet. Look if it was saved before you try again.' : 'No internet right now. Nothing was changed. Please try again.') : e.message || 'That did not work. Please try again.')
      return false
    } finally {
      working.current = false
      setBusy(false)
    }
  }
  return { busy, error, run, setError }
}

export const ErrorNote = ({ text }) => (text ? <p role="alert" className="rounded-2xl bg-red-50 p-3 text-[14px] font-medium text-red-700">{text}</p> : null)
export const toast = (text) => window.dispatchEvent(new CustomEvent('jz-toast', { detail: text }))
export const Title = ({ children, right }) => (
  <div className="flex items-baseline justify-between gap-2 px-1"><h2 className="text-[17px] font-bold">{children}</h2>{right}</div>
)
