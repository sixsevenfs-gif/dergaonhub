import { useEffect, useState } from 'react'
import { Plus, Smartphone } from 'lucide-react'
import { adminAddRestaurantLogin, adminRestaurantLogins, adminSetRestaurantLogin, timeText } from '../../../../lib/restaurant.js'
import { Button, Field, Section, Switch, Text } from './ui.jsx'

// Owner only (update 115): the phone numbers that log in to the restaurant app (jholzo.com/partner → Restaurant, or
// the Jholzo Partner app). That phone then rings for this restaurant's orders once the customer is confirmed.
// Hidden for the executive and before update 115.
export default function RestaurantLogins({ restaurantId, toast }) {
  const [list, setList] = useState(undefined)
  const [phone, setPhone] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const load = () => adminRestaurantLogins(restaurantId).then(setList)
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
    <Section title="Restaurant app" icon={Smartphone}
      hint="Numbers that can log in at jholzo.com/partner → Restaurant (or the Jholzo Partner app) with an OTP. Their phone rings for orders, they tap Accept / Food ready and turn dishes on or off.">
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
    </Section>
  )
}
