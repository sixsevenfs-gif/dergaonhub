import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, ShoppingBasket, UtensilsCrossed } from 'lucide-react'
import { deskNumbers } from '../../lib/managerBook.js'
import { inPanel } from '../../lib/manager.js'
import { useData } from '../../lib/useData.js'
import { useAutoRefresh } from '../../lib/useAutoRefresh.js'
import { addDays, dateStr, rupee } from '../../lib/format.js'
import { ErrorNote, box } from './bits.jsx'

const DAYS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', '7 days'], ['month', 'This month'], ['day', 'Pick a day']]
export function DayPicker({ value, onChange, day, setDay, options = DAYS }) {
  return (
    <div className="space-y-2">
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]" role="tablist" aria-label="Which days">
        {options.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={value === k} onClick={() => onChange(k)} className={`min-h-11 shrink-0 rounded-full px-4 text-[14px] font-semibold ${value === k ? 'bg-[#14201a] text-[#fff]' : 'border border-black/10 bg-[#fff] text-neutral-700'}`}>{label}</button>)}
      </div>
      {value === 'day' && <input type="date" aria-label="Day" max={dateStr()} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} className="h-13 w-full rounded-2xl border border-black/15 bg-[#fff] px-4 text-[17px]" />}
    </div>
  )
}
export function daysOf(key, day) {
  const t = dateStr()
  return key === 'day' ? [day, day] : key === 'yesterday' ? [addDays(t, -1), addDays(t, -1)] : key === 'week' ? [addDays(t, -6), t] : key === 'month' ? [`${t.slice(0, 7)}-01`, t] : [t, t]
}

const n = (v) => Number(v) || 0
const money = (v) => (n(v) < 0 ? `−${rupee(-n(v))}` : rupee(v))

// Food and grocery side by side: how many orders came, and what is inside the sales. Counted by the day the order came;
// the money is of delivered orders only. The final sum is the manager's to write (Hisaab).
export default function Numbers() {
  const [key, setKey] = useState('today')
  const [day, setDay] = useState(dateStr())
  const [from, to] = daysOf(key, day)
  const { data, error, refresh } = useData(() => deskNumbers(from, to), [from, to])
  useAutoRefresh(refresh, 60_000)
  const f = data?.food, g = data?.grocery
  // What is left of the sales, and the part of it the named lines do not cover (drinks, packing, GST; express, gifts).
  const fLeft = f && n(f.sales) - n(f.cost), gLeft = g && n(g.sales) - n(g.cost)
  const fRest = f && Math.round((fLeft - n(f.markup) - n(f.delivery) - n(f.platform)) * 100) / 100
  const gNoPrice = g && Math.round((n(g.items) - n(g.cost) - n(g.margin)) * 100) / 100
  return (
    <section className="space-y-3">
      <DayPicker value={key} onChange={setKey} day={day} setDay={setDay} />
      <ErrorNote text={error?.message} />
      {!data && !error && <div className={`${box} h-56 animate-pulse`} />}
      {data && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Count icon={UtensilsCrossed} color="bg-[#d0211c]" name="Food" p={f} to="/admin/history?kind=food" />
            <Count icon={ShoppingBasket} color="bg-[#1f6b3a]" name="Grocery" p={g} to="/admin/history?kind=grocery" />
          </div>
          <p className={`${box} flex items-center justify-between px-4 py-3 text-[16px]`}><span><b>{n(f.came) + n(g.came)} orders</b> in all</span><b className="text-[20px] tabular-nums">{rupee(n(f.sales) + n(g.sales))}</b></p>
          <Lines title="Food money" icon={UtensilsCrossed} color="text-[#d0211c]" rows={[
            ['Sales (delivered)', f.sales, 'b'], ['Restaurants get', -n(f.cost)], ['Left with you', fLeft, 'b'],
            ['Markup on dishes', f.markup, 'in'], ['Delivery charge', f.delivery, 'in'], ['Platform fee', f.platform, 'in'], fRest !== 0 && ['Drinks, packing and GST', fRest, 'in'],
          ]} foot="Rider pay and other costs are not taken off here." />
          <Lines title="Grocery money" icon={ShoppingBasket} color="text-[#1f6b3a]" rows={[
            ['Sales (delivered)', g.sales, 'b'], ['Goods cost you', -n(g.cost)], ['Left with you', gLeft, 'b'],
            ['Margin on goods', g.margin, 'in'], ['Delivery charge', g.delivery, 'in'], ['Packaging charge', g.packaging, 'in'],
            n(g.extra) !== 0 && ['Express and gift packing', g.extra, 'in'], n(g.jholzo_money) !== 0 && ['Jholzo Money used', -n(g.jholzo_money), 'in'],
            n(g.no_cost) > 0 && [`${g.no_cost} item${n(g.no_cost) > 1 ? 's' : ''} with no buying price`, gNoPrice, 'in'],
          ]} foot={n(g.no_cost) > 0 ? 'Take the cost of the items with no buying price off yourself, or write their price in Grocery.' : 'Rider pay and other costs are not taken off here.'} />
        </>
      )}
    </section>
  )
}

function Count({ icon: Icon, color, name, p, to }) {
  // In the owner's Admin the history is already below these numbers.
  const link = inPanel()
  const Tag = link ? Link : 'div'
  return (
    <Tag {...(link ? { to } : {})} className={`${box} block p-4`}>
      <span className="flex items-center justify-between"><span className="flex items-center gap-2 text-[16px] font-bold"><span className={`grid size-8 place-items-center rounded-xl text-white ${color}`}><Icon size={16} /></span>{name}</span>{link && <ChevronRight size={17} className="text-neutral-400" />}</span>
      <b className="mt-2 block text-[38px] leading-none tabular-nums">{p.came}</b>
      <span className="text-[14px] text-neutral-700">order{p.came === 1 ? '' : 's'} came</span>
      <span className="mt-2 block text-[13px] leading-relaxed text-neutral-700">{p.delivered} delivered<br />{p.cancelled} cancelled{p.open > 0 && <><br /><b className="text-red-700">{p.open} still open</b></>}</span>
    </Tag>
  )
}

function Lines({ title, icon: Icon, color, rows, foot }) {
  return (
    <div className={`${box} p-4`}>
      <h3 className="flex items-center gap-2 text-[16px] font-bold"><Icon size={17} className={color} /> {title}</h3>
      <dl className="mt-2 text-[15px] tabular-nums">
        {rows.filter(Boolean).map(([k, v, how]) => (
          <div key={k} className={`flex justify-between gap-3 py-1.5 ${how === 'b' ? 'font-bold' : ''} ${how === 'in' ? 'pl-4 text-neutral-700' : ''}`}><dt>{k}</dt><dd>{money(v)}</dd></div>
        ))}
      </dl>
      <p className="mt-1 text-[13px] text-neutral-700">{foot}</p>
    </div>
  )
}
