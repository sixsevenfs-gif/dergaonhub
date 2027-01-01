import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronRight, HelpCircle, LogOut, Monitor, Search } from 'lucide-react'
import { adminSignOut } from '../../lib/store.js'
import { setPhoneView } from '../../lib/manager.js'
import { BOOKS_ON, DEMO_MODE } from '../../config.js'
import { box, input, plain } from './bits.jsx'

// Every other page of the Admin, by what you want to do. [address, name, what it is for]
const GROUPS = [
  ['Orders and riders', [
    ['/admin/riders', 'Riders', 'Who is online, where they are, call or block'],
    ['/admin/summary', 'Cash and riders', 'Cash each rider holds, given back today'],
    ['/admin/riders/pay', 'Rider pay', 'What each rider earned and is owed'],
    ['/admin/riders/times', 'Delivery times', 'How many minutes each order took, and which were late'],
    ['/admin/history', 'Order history', 'Every food and grocery order: items, removed, cancelled, times'],
    ['/admin/delivery', 'Shopping list', 'What to buy for the day’s grocery orders'],
  ]],
  ['Food', [
    ['/admin/food/restaurants', 'Edit restaurants', 'Menu, photos, prices, which one shows first'],
    ['/admin/food/coupons', 'Food coupons', 'Make or stop a discount code'],
    ['/admin/food/requests', 'Dish requests', 'Dishes customers asked for'],
  ]],
  ['Grocery', [
    ['/admin/products', 'Products', 'Name, buying price, selling price, margin, stock'],
    ['/admin/products-full', 'Add a product', 'New items, photos, offers, popular items'],
    ['/admin/top-items', 'Top items', 'What sells most'],
    ['/admin/sabzi', 'Sabzi supplier', 'Vegetable rates and stock'],
    ['/admin/shop/ranjit', 'Ranjit Store', 'Its prices and new items'],
  ]],
  ['Customers', [
    ['/admin/support', 'Help requests', 'Problems customers wrote in the app'],
    ['/admin/complaints', 'Website complaints', 'Wrong, missing or late items'],
    ['/admin/customers', 'Customers', 'Find a customer, block or unblock'],
    ['/admin/money', 'Jholzo Money', 'Give a customer money for a mistake'],
  ]],
  ['Money', [
    ['/admin/food/payouts', 'Pay restaurants', 'What each restaurant is owed'],
    ['/admin/books', 'Hisaab', 'Profit, expenses, company balance, delivery boys'],
    ['/admin/books/day', 'Day book', 'Tick the orders of a day, write what they earned'],
    ['/admin/books/notes', 'Notes', 'Who took or gave money, anything to remember'],
    ...(BOOKS_ON ? [['/admin/books/bills', 'Bills to pay', 'Supabase, SMS, WhatsApp, with their dates']] : []),
  ]],
  ['Settings', [
    ['/admin/settings', 'Settings', 'Phone numbers, login SMS, riders'],
    ['/admin/activity', 'Who changed what', 'Every change, with its time'],
  ]],
]
export const PAGE_NAMES = Object.fromEntries(GROUPS.flatMap(([, list]) => list.map(([to, name]) => [to, name])))

export default function More({ manager }) {
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const s = q.trim().toLowerCase()
  const groups = GROUPS.map(([g, list]) => [g, list.filter(([, name, text]) => !s || `${g} ${name} ${text}`.toLowerCase().includes(s))]).filter(([, list]) => list.length)
  return (
    <div className="space-y-5">
      <label className="relative block">
        <Search size={19} className="absolute left-4 top-1/2 -translate-y-1/2 text-neutral-500" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a page: coupon, salary, bill…" aria-label="Find a page" className={`${input} pl-12`} />
      </label>
      {!s && <Link to="/admin/guide" className="flex min-h-16 items-center gap-3 rounded-3xl bg-[#1f6b3a] px-4 py-3 text-white"><HelpCircle size={22} /><span className="flex-1"><span className="block text-[17px] font-bold">How to run Jholzo</span><span className="text-[14px]">Every day, and when something goes wrong</span></span><ChevronRight size={19} /></Link>}
      {groups.map(([g, list]) => (
        <section key={g} className="space-y-2">
          <h2 className="px-1 text-[17px] font-bold">{g}</h2>
          <ul className={`${box} divide-y divide-black/5`}>
            {list.map(([to, name, text]) => (
              <li key={to}><Link to={to} className="flex min-h-16 items-center gap-3 px-4 py-2">
                <span className="min-w-0 flex-1"><span className="block text-[16px] font-semibold">{name}</span><span className="block text-[13px] text-neutral-600">{text}</span></span>
                <ChevronRight size={18} className="shrink-0 text-neutral-400" />
              </Link></li>
            ))}
          </ul>
        </section>
      ))}
      {!groups.length && <p className={`${box} p-6 text-center text-neutral-600`}>No page matches “{q}”.</p>}
      {!manager && <button type="button" onClick={() => { setPhoneView(false); navigate('/admintc/manager') }} className={plain}><Monitor size={18} /> Back to my Admin</button>}
      {!DEMO_MODE && <button type="button" onClick={() => window.confirm('Log out? You need a new OTP to come back.') && adminSignOut()} className={`${plain} text-red-700`}><LogOut size={18} /> Log out</button>}
    </div>
  )
}
