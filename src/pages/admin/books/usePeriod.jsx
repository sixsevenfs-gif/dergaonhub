import { useState } from 'react'
import { lfield } from '../../../components/ui.js'
import { periodRange } from '../../../lib/books.js'
import { seesFrom } from '../../../lib/manager.js'

// The period chips of the Hisaab pages.

const PERIODS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', '7 days'], ['month', 'This month'], ['lastmonth', 'Last month'], ['all', 'All'], ['custom', 'Dates']]

/** Today / 7 days / This month / … / two dates. Returns [range, picker]. */
export function usePeriod(initial = 'month') {
  const [key, setKey] = useState(initial)
  const [custom, setCustom] = useState({ from: '', to: '' })
  const range = periodRange(key, custom)
  const picker = (
    <div className="space-y-2">
      <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
        {PERIODS.filter(([k]) => !['yesterday', 'lastmonth'].includes(k) || periodRange(k, custom).to >= seesFrom()).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setKey(k)}
            className={`h-9 shrink-0 rounded-full px-3 text-sm font-semibold ${key === k ? 'bg-neutral-900 text-white' : 'border border-neutral-300 bg-white text-neutral-700'}`}>
            {label}
          </button>
        ))}
      </div>
      {key === 'custom' && (
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs font-semibold text-neutral-600">From
            <input type="date" className={`${lfield} mt-1`} min={seesFrom() || undefined} value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
          </label>
          <label className="text-xs font-semibold text-neutral-600">To
            <input type="date" className={`${lfield} mt-1`} min={seesFrom() || undefined} value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
          </label>
        </div>
      )}
    </div>
  )
  return [range, picker, key]
}
