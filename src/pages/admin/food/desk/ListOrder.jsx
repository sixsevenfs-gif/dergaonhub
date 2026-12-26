import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ListOrdered } from 'lucide-react'
import { lbtnDark, lcard } from '../../../../components/ui.js'
import { moveEnd, moveOne, orderParts, partsWithout } from '../../../../lib/listOrder.js'
import { store } from './store.js'
import { Button, SaveBadge, Sheet, useToast } from './ui.jsx'

// Which restaurant shows first in the app (update 148). Moves save by themselves, a moment after the last tap.
// rows: every restaurant (names and photos). version: changes when a restaurant was switched on or off.
export default function ListOrder({ rows, version, canChange }) {
  const toast = useToast()
  const [list, setList] = useState(null)
  const [open, setOpen] = useState(false)
  const [state, setState] = useState('')
  const waiting = useRef(null) // what still has to be saved
  const timer = useRef(null)
  const busy = useRef(false)

  const load = useCallback(() => {
    if (waiting.current || busy.current) return
    store.listOrder().then((l) => { if (!waiting.current && !busy.current) setList(l) }).catch(toast)
  }, [toast])
  useEffect(() => { load() }, [load, version])

  // One save at a time, always the newest order.
  const save = useCallback(async () => {
    clearTimeout(timer.current)
    if (busy.current || !waiting.current) return
    busy.current = true
    setState('saving')
    try {
      while (waiting.current) {
        const parts = waiting.current
        waiting.current = null
        try {
          const l = await store.saveListOrder(parts)
          if (!waiting.current) setList(l)
        } catch (e) {
          waiting.current ??= parts
          throw e
        }
      }
      setState('saved')
    } catch (e) {
      setState('error')
      toast(e)
    }
    busy.current = false
  }, [toast])
  useEffect(() => () => { save() }, [save])

  function change(next, parts = orderParts(next)) {
    if (next === list) return
    setList(next)
    waiting.current = parts
    setState('saving')
    clearTimeout(timer.current)
    timer.current = setTimeout(save, 700)
  }
  // Back to A to Z: only the database knows the place, so it is asked at once.
  function toAz(parts) {
    waiting.current = parts
    save()
  }

  const byId = new Map((rows ?? []).map((r) => [r.id, r]))
  const shown = (list ?? []).filter((r) => byId.has(r.id))
  if (shown.length < 2) return null
  const nameOf = (r) => byId.get(r.id).name?.trim() || 'No name yet'
  const moved = shown.some((r) => r.part !== 'az')
  const small = 'press inline-flex h-9 flex-1 items-center justify-center rounded-xl border border-line bg-white px-2 text-[13px] font-semibold text-ink disabled:opacity-30'

  return (
    <div className={`${lcard} flex items-center gap-3 p-3`}>
      <ListOrdered size={20} className="shrink-0 text-neutral-500" />
      <p className="min-w-0 flex-1 text-sm text-neutral-600">
        <b className="block text-neutral-900">Order in the app</b>
        <span className="line-clamp-2">{shown.slice(0, 3).map((r, i) => `${i + 1}. ${nameOf(r)}`).join('  ')}{shown.length > 3 ? ' …' : ''}</span>
      </p>
      <button type="button" onClick={() => { setState(''); setOpen(true); load() }} className={`${lbtnDark} shrink-0 px-3 text-sm`}>{canChange ? 'Change' : 'See'}</button>

      <Sheet
        open={open}
        onClose={() => { setOpen(false); save() }}
        title={<span className="flex items-center justify-between gap-2">Order in the app <SaveBadge state={state} onRetry={save} /></span>}
        footer={canChange && moved && <Button variant="white" className="w-full" onClick={() => toAz({ top: [], bottom: [] })}>Put all back to A–Z</Button>}
      >
        <p className="mb-3 text-[13px] leading-snug text-muted">
          Open restaurants show first, closed ones go below them. Customers see a change in about 2 minutes.
        </p>
        <ol className="space-y-2.5">
          {shown.map((r, i) => {
            const x = byId.get(r.id)
            const cover = x.cover_photos?.[0] || x.cover_photo
            return (
              <li key={r.id} data-name={nameOf(r)} className="card p-3">
                <div className="flex items-center gap-3">
                  <span className="w-5 shrink-0 text-center text-[15px] font-bold text-muted">{i + 1}</span>
                  {cover
                    ? <img src={store.photoUrl(cover)} alt="" className="h-11 w-11 shrink-0 rounded-xl object-cover" />
                    : <span className="h-11 w-11 shrink-0 rounded-xl bg-stone-100" />}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold">{nameOf(r)}</p>
                    <p className="text-[12px] text-muted">{x.opens_at && x.closes_at ? `${x.opens_at.slice(0, 5)}–${x.closes_at.slice(0, 5)}` : 'No timings'}</p>
                  </div>
                  {r.part !== 'az' && (
                    <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${r.part === 'top' ? 'bg-emerald-50 text-emerald-700' : 'bg-stone-100 text-stone-600'}`}>
                      {r.part === 'top' ? 'Top' : 'Bottom'}
                    </span>
                  )}
                </div>
                {canChange && (
                  <div className="mt-2.5 flex gap-1.5">
                    <button type="button" className={small} disabled={i === 0 && r.part === 'top'} onClick={() => change(moveEnd(list, r.id, 'top'))}>Top</button>
                    <button type="button" className={small} disabled={i === 0} onClick={() => change(moveOne(list, r.id, -1))} aria-label={`Move ${nameOf(r)} up`}><ArrowUp size={16} /></button>
                    <button type="button" className={small} disabled={i === shown.length - 1} onClick={() => change(moveOne(list, r.id, 1))} aria-label={`Move ${nameOf(r)} down`}><ArrowDown size={16} /></button>
                    <button type="button" className={small} disabled={i === shown.length - 1 && r.part === 'bottom'} onClick={() => change(moveEnd(list, r.id, 'bottom'))}>Bottom</button>
                    {r.part !== 'az' && <button type="button" className={small} onClick={() => toAz(partsWithout(list, r.id))}>A–Z</button>}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      </Sheet>
    </div>
  )
}
