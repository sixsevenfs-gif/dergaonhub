import { useEffect, useState } from 'react'
import { Copy, MessageCircle, Plus, Smartphone } from 'lucide-react'
import { adminAddRestaurantLogin, adminRestaurantLogins, adminSetRestaurantLogin, timeText } from '../../../../lib/restaurant.js'
import { adminRestaurantApp, adminSetRestaurantOrders } from '../../../../lib/restaurantStock.js'
import { Button, Field, Section, Switch, Text } from './ui.jsx'

// Owner only (update 115): the phone numbers that log in to the restaurant app (jholzo.com/partner → Restaurant, or
// the Jholzo Partner app). Update 141: they log in at jholzo.com/restaurant to open / close the shop and mark dishes
// finished. Orders show (and the phone rings) only when "Orders in the app" is on; off, our rider calls them.
// Hidden for the executive and before update 115.
export default function RestaurantLogins({ restaurantId, toast }) {
  const [list, setList] = useState(undefined)
  const [phone, setPhone] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [app, setApp] = useState(null)
  const load = () => {
    adminRestaurantApp(restaurantId).then(setApp)
    return adminRestaurantLogins(restaurantId).then(setList)
  }
  const link = `${window.location.origin}/restaurant`
  const orders = async () => {
    if (!app.app_orders && !window.confirm('Switch on orders in their app? Our rider will then NOT call this restaurant: they must see and accept every order on their phone.')) return
    try {
      await adminSetRestaurantOrders(restaurantId, !app.app_orders)
      await load()
    } catch (e) {
      toast(e)
    }
  }
  useEffect(() => {
    load()
  }, [restaurantId]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!list) return null

  const add = async () => {
    setBusy(true)
    try {
      await adminAddRestaurantLogin(restaurantId, phone, name)
      setPhone('')
      setName('')
      await load()
      toast('Number added. They can log in now.')
    } catch (e) {
      toast(e)
    }
    setBusy(false)
  }
  const flip = async (l) => {
    if (l.active && !window.confirm(`Switch off ${l.phone}? That phone is logged out and stops ringing.`)) return
    try {
      await adminSetRestaurantLogin(l.id, !l.active)
      await load()
    } catch (e) {
      toast(e)
    }
  }
  return (
    <Section title="Restaurant's own page" icon={Smartphone}
      hint="Their call number can log in already. Send them the link; add a number only for someone else there. They log in once with an OTP and can open or close the shop and mark dishes finished. They can't change prices or see customers.">
      {app && (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => navigator.clipboard.writeText(link).then(() => toast('Link copied.'), () => toast(link))} className="press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line bg-white px-3.5 text-[12.5px] font-semibold"><Copy size={14} /> Copy link</button>
          <a href={`https://wa.me/?text=${encodeURIComponent(`Open or close your shop on Jholzo, and mark dishes that are finished: ${link}`)}`} target="_blank" rel="noreferrer" className="press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line bg-white px-3.5 text-[12.5px] font-semibold"><MessageCircle size={14} /> Send on WhatsApp</a>
        </div>
      )}
      {list.map((l) => (
        <div key={l.id} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <p className={`font-semibold tabular-nums ${l.active ? '' : 'text-muted line-through'}`}>{l.phone}{l.name ? <span className="font-normal text-muted"> · {l.name}</span> : null}</p>
            <p className="text-[12px] text-muted">
              {!l.active ? 'Switched off' : l.logged_in ? `Logged in${l.last_seen ? ` · seen ${new Date(l.last_seen).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} ${timeText(l.last_seen)}` : ''}` : 'Not logged in yet'}
            </p>
          </div>
          <Switch checked={l.active} onClick={() => flip(l)} small />
        </div>
      ))}
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <Field label="Mobile number">
          <Text value={phone} onChange={setPhone} inputMode="numeric" placeholder="10 digits" maxLength={14} />
        </Field>
        <Field label="Who (optional)">
          <Text value={name} onChange={setName} placeholder="Owner, counter ..." maxLength={60} />
        </Field>
      </div>
      <Button variant="soft" className="w-full" busy={busy} disabled={phone.replace(/\D/g, '').length < 10} onClick={add}>
        <Plus size={16} /> Add number
      </Button>
      {app && (
        <div className="flex items-center gap-3 rounded-xl border border-line px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="font-semibold">Orders in the app</p>
            <p className="text-[12px] text-muted">{app.app_orders ? 'ON: they must accept orders on their phone. Our rider does not call them.' : 'OFF: our rider calls them for each order, as usual.'}</p>
          </div>
          <Switch checked={app.app_orders} onClick={orders} small />
        </div>
      )}
      {app?.changes?.length > 0 && (
        <div>
          <p className="text-[13px] font-semibold">What they changed</p>
          <ul className="mt-1 space-y-1 text-[12.5px] text-muted">
            {app.changes.map((c, i) => <li key={i}>{new Date(c.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} {timeText(c.at)} · {c.what}</li>)}
          </ul>
        </div>
      )}
    </Section>
  )
}
