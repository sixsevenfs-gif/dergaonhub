import { Link } from 'react-router-dom'
import { box } from './bits.jsx'

const go = (to, text) => <Link to={to} className="font-semibold text-[#1f6b3a] underline underline-offset-2">{text}</Link>

const DAILY = [
  ['Before opening', <>On {go('/admin', 'Home')}, check that Grocery and Food are on. In {go('/admin/shops', 'Restaurants')}, turn off any place that is closed today. In {go('/admin/riders', 'Riders')}, see who is working.</>],
  ['While open', <>Keep this page open: a new order rings. Red means no rider has it. Wait 2 or 3 minutes, then tap “Give to a rider”, or call one.</>],
  ['At closing', <>In {go('/admin/board', 'Orders')}, New and Running should both be 0. In {go('/admin/summary', 'Cash and riders')}, take the cash from each rider and mark it received.</>],
  ['Same night', <>Pay {go('/admin/food/payouts', 'restaurants')} and {go('/admin/riders/pay', 'riders')} what is due, and mark it paid. Tick the day’s orders in {go('/admin/books/day', 'Day book')} and write the profit. Costs go in {go('/admin/books/expenses', 'Expenses')}.</>],
]
const TROUBLE = [
  ['No rider takes an order', <>Tap “Give to a rider” on the order. If nobody can go, call the customer and cancel it.</>],
  ['A restaurant is closed or a dish is finished', <>{go('/admin/shops', 'Restaurants')}: turn the place off for today, or open its Menu and switch the dish off. If an order came already, call the customer first, then cancel it.</>],
  ['An order is very late', <>Call the rider, then the customer. To say sorry with money, use {go('/admin/money', 'Jholzo Money')}.</>],
  ['Heavy rain, or too many orders', <>On {go('/admin', 'Home')}, turn on the rain message. If it is still too much, turn off Food or Grocery for a while.</>],
  ['How much did I earn', <>{go('/admin', 'Home')} shows the orders, markup, delivery and packaging charges of any day. {go('/admin/books/day', 'Day book')} shows each order: its bill, what the restaurant gets and what is left. Write the profit there. To add it to the company balance, write it in {go('/admin/books/balance', 'Balance')} → Profit instead, not in both.</>],
  ['Home says “Payments to make”', <>Talk to the owner once, pay it, then tap Open → “It is paid”. If Supabase is not paid, the whole app stops. All dates are in {go('/admin/books/bills', 'Bills to pay')}.</>],
  ['Customers do not get the login SMS', <>The SMS balance (MSG91) is over. Recharge it, then in {go('/admin/settings', 'Settings')} type the new count, save, and turn Login SMS on.</>],
  ['A name or a price is wrong, or the shop’s price went up', <>{go('/admin/products', 'Products')}: tap the item, correct its name, write what you buy and sell it at. You see what you earn before you save.</>],
  ['A rider leaves', <>{go('/admin/settings', 'Settings')}, Riders: turn them off. A new rider needs a login from the owner first.</>],
]

export default function Guide() {
  return (
    <div className="space-y-6">
      {[['Every day', DAILY], ['When something goes wrong', TROUBLE]].map(([title, list]) => (
        <section key={title} className="space-y-2">
          <h2 className="px-1 text-[20px] font-bold">{title}</h2>
          <dl className={`${box} divide-y divide-black/5`}>
            {list.map(([t, text]) => <div key={t} className="p-4"><dt className="text-[17px] font-bold">{t}</dt><dd className="mt-1 text-[15px] leading-relaxed text-neutral-700">{text}</dd></div>)}
          </dl>
        </section>
      ))}
    </div>
  )
}
