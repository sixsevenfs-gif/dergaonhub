import { useEffect, useState } from 'react'
import { lateMin, minText } from './liveOrders.js'

/** The time now, again every 15 seconds, so "minutes late" counts on by itself. */
export function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(t)
  }, [])
  return now
}

/** "12 min late" in red, "8 min left" in green; the last ten minutes in yellow. Nothing when no time was promised. */
export function LateChip({ o, now }) {
  const m = lateMin(o, now)
  if (m == null) return null
  const done = o.group === 'done'
  const [text, look] = m > 0 ? [`${minText(m)} late`, done ? 'bg-red-50 text-red-700' : 'bg-[#d0211c] text-white']
    : done ? ['On time', 'bg-emerald-100 text-emerald-800']
    : [m === 0 ? 'Due now' : `${minText(-m)} left`, m > -10 ? 'bg-[#ffd34d] text-[#14201a]' : 'bg-emerald-100 text-emerald-800']
  return <span className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[14px] font-bold tabular-nums ${look}`}>{text}</span>
}
