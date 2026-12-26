import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Lock, Phone } from 'lucide-react'
import { adminListRiders, getStore, saveStorePart, setRiderActive } from '../../lib/store.js'
import { foodSettings } from '../../lib/foodAdmin.js'
import { useData } from '../../lib/useData.js'
import { cleanPhone, rupee } from '../../lib/format.js'
import { DEMO_MODE } from '../../config.js'
import { ErrorNote, Sheet, Switch, Title, box, green, input, plain, red, toast, useRun } from './bits.jsx'

// A manager's settings: what they may change, each part saved on its own, and below it what is locked.
export default function ManageSettings() {
  const { data: store, reload } = useData(getStore)
  const { data: food } = useData(foodSettings)
  if (!store) return <div className={`${box} h-64 animate-pulse`} />
  return (
    <div className="space-y-6">
      <Numbers store={store} done={reload} />
      <LoginSms store={store} done={reload} />
      <Team store={store} done={reload} />
      <section className="space-y-2">
        <Title><span className="flex items-center gap-2"><Lock size={17} /> Locked</span></Title>
        <div className={`${box} p-4`}>
          <p className="text-[14px] text-neutral-700">These stay as they are. Only the owner can change them.</p>
          <dl className="mt-2 divide-y divide-black/5 text-[15px]">
            {[
              ['Payment', 'Cash on delivery only'],
              ['Grocery delivery', `${rupee(store.small_order_fee ?? 0)} below ${rupee(store.small_order_below ?? 0)}, then ${rupee(store.mid_order_fee ?? 0)}, FREE from ${rupee(store.free_delivery_above ?? 0)}`],
              food && ['Food delivery', `${rupee(food.food_delivery_fee)}, FREE from ${rupee(food.food_free_delivery_above)}`],
              food && ['Food platform fee', rupee(food.food_platform_fee)],
              food && ['GST on food', `${Number(food.food_gst_percent)}%`],
              ['Packing on grocery', `${rupee(store.pack_fee_low)} to ${rupee(store.pack_fee_high)}`],
              ['We deliver up to', `${Number(store.max_delivery_km)} km`],
            ].filter(Boolean).map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-2.5"><dt className="text-neutral-700">{k}</dt><dd className="text-right font-semibold">{v}</dd></div>)}
          </dl>
        </div>
      </section>
    </div>
  )
}

function Part({ title, text, children, run, busy, error, changed, onSave }) {
  return (
    <section className="space-y-2">
      <Title>{title}</Title>
      <div className={`${box} space-y-3 p-4`}>
        {text && <p className="text-[14px] text-neutral-700">{text}</p>}
        {children}
        <ErrorNote text={error} />
        {onSave && <button type="button" disabled={busy || !changed} onClick={() => run(onSave)} className={green}>{busy ? 'Saving…' : changed ? 'Save' : 'Saved'}</button>}
      </div>
    </section>
  )
}
const Text = ({ label, ...rest }) => <label className="block"><span className="text-[14px] font-semibold text-neutral-700">{label}</span><input {...rest} className={`${input} mt-1`} /></label>

function Numbers({ store, done }) {
  const start = { phone: cleanPhone(store.phone), whatsapp: cleanPhone(store.whatsapp) }
  const [v, setV] = useState(start)
  const r = useRun()
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value.replace(/\D/g, '').slice(0, 10) })
  return (
    <Part {...r} title="Numbers customers call" text="Shown in the app and on the website." changed={v.phone !== start.phone || v.whatsapp !== start.whatsapp}
      onSave={async () => {
        if (v.phone.length !== 10 || v.whatsapp.length !== 10) throw new Error('Write a 10-digit number.')
        await saveStorePart({ phone: v.phone, whatsapp: `91${v.whatsapp}` }); await done(); toast('Numbers saved')
      }}>
      <Text label="Phone" inputMode="numeric" value={v.phone} onChange={set('phone')} />
      <Text label="WhatsApp" inputMode="numeric" value={v.whatsapp} onChange={set('whatsapp')} />
    </Part>
  )
}

function LoginSms({ store, done }) {
  const start = String(store.otp_credits_left ?? '')
  const [left, setLeft] = useState(start)
  const r = useRun()
  if (store.otp_required === undefined && !DEMO_MODE) return null
  return (
    <Part {...r} title="Login SMS (OTP)" changed={left !== start && left !== ''}
      onSave={async () => { await saveStorePart({ otp_credits_left: Number(left) }); await done(); toast('SMS balance saved') }}>
      <div className="flex items-center justify-between gap-3"><span><b className="block text-[16px]">{store.otp_required ? 'On' : 'Off'}</b><span className="text-[14px] text-neutral-700">{store.otp_required ? 'New customers get a code by SMS.' : 'Customers order without a code, and nobody can log in here with an OTP.'}</span></span>
        <Switch on={!!store.otp_required} label="Login SMS" busy={r.busy}
          onChange={(on) => (!on && !window.confirm('Turn off login SMS? If you log out, you cannot log in again until it is on.') ? undefined : r.run(async () => { await saveStorePart({ otp_required: on, otp_auto_off: false }); await done(); toast(on ? 'Login SMS is on' : 'Login SMS is off') }))} /></div>
      <Text label="SMS left (type the new number after a recharge)" inputMode="numeric" value={left} onChange={(e) => setLeft(e.target.value.replace(/\D/g, ''))} />
    </Part>
  )
}

function Team({ store, done }) {
  const { data: riders, reload } = useData(adminListRiders)
  const [stop, setStop] = useState(null)
  const r = useRun()
  const list = (riders ?? []).filter((x) => (x.role ?? 'rider') === 'rider').sort((a, b) => b.active - a.active || a.name.localeCompare(b.name))
  const flip = (x, on) => r.run(async () => { await setRiderActive(x.user_id, on); await reload(); setStop(null); toast(on ? `${x.name} can work` : `${x.name} is stopped`) })
  return (
    <Part {...r} title="Riders" text="Turn a rider off and their login stops at once. Turn it on to let them work again.">
      <ul className="-mx-4 divide-y divide-black/5 border-y border-black/5">
        {list.map((x) => (
          <li key={x.user_id} className="flex items-center gap-3 px-4 py-3">
            <span className="min-w-0 flex-1"><b className="block truncate text-[16px]">{x.name}</b><span className="text-[14px] text-neutral-700">{x.active ? 'Working' : 'Stopped'}</span></span>
            {x.phone && <a href={`tel:+91${cleanPhone(x.phone)}`} aria-label={`Call ${x.name}`} className="grid size-11 place-items-center rounded-xl border border-black/10"><Phone size={17} /></a>}
            <Switch on={x.active} label={`${x.name} may work`} busy={r.busy} onChange={(on) => (on ? flip(x, true) : setStop(x))} />
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-between gap-3"><span><b className="block text-[16px]">Riders can confirm grocery orders</b><span className="text-[14px] text-neutral-700">When you can't call each customer yourself.</span></span>
        <Switch on={!!store.riders_confirm} label="Riders can confirm grocery orders" busy={r.busy} onChange={(on) => r.run(async () => { await saveStorePart({ riders_confirm: on }); await done(); toast('Saved') })} /></div>
      <Link to="/admin/riders" className={plain}>Where the riders are now</Link>
      {stop && (
        <Sheet title={`Stop ${stop.name}?`} text="They can't take or finish orders until you turn them on again." onClose={() => setStop(null)}>
          <div className="space-y-2"><ErrorNote text={r.error} /><button type="button" disabled={r.busy} onClick={() => flip(stop, false)} className={red}>{r.busy ? 'Stopping…' : `Stop ${stop.name}`}</button><button type="button" onClick={() => setStop(null)} className={plain}>Keep working</button></div>
        </Sheet>
      )}
    </Part>
  )
}
