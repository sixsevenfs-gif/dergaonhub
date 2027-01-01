import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Bike, Check, ChevronRight, MapPin, MoreHorizontal, Phone, ShoppingBasket, Store, UtensilsCrossed } from 'lucide-react'
import { WhatsAppIcon } from '../../components/icons.jsx'
import { assignRider, cancelOrder, completeOrder, confirmOrder, getStore, listTeam, sendAutoMessage, setDispatch } from '../../lib/store.js'
import { assignFoodRider, foodRestaurants, setFoodStatus } from '../../lib/foodAdmin.js'
import { ridersBoard } from '../../lib/riderDesk.js'
import { useData } from '../../lib/useData.js'
import { fmtClock, rupee } from '../../lib/format.js'
import { toWa, waLink } from '../../lib/whatsapp.js'
import { CONFIG } from '../../config.js'
import { useManage } from './context.js'
import { agoText, isLate, mapLink } from './liveOrders.js'
import { LateChip, useNow } from './Late.jsx'
import { ErrorNote, Sheet, big, box, green, input, plain, red, small, toast, useRun } from './bits.jsx'

const TABS = [['todo', 'New'], ['running', 'Running'], ['done', 'Delivered'], ['cancelled', 'Cancelled']]
const KINDS = [['all', 'All'], ['food', 'Food'], ['grocery', 'Grocery']]
const FOOD_REASONS = ['Restaurant is closed', 'Dish not available', 'Customer asked to cancel', 'No-show', 'Fake or test order']
const EMPTY = { todo: 'No new orders. A new one rings here.', running: 'Nothing is on the way right now.', done: 'Nothing delivered yet today.', cancelled: 'Nothing cancelled today.' }

// Every order, food and grocery, on one page: what it needs next is the one big button on its card.
export default function Board() {
  const { orders, refresh, error } = useManage()
  const [tab, setTab] = useState('todo')
  const [kind, setKind] = useState('all')
  const { data: team = [] } = useData(listTeam)
  const { data: places } = useData(foodRestaurants)
  const { data: store } = useData(getStore)
  const of = (o) => kind === 'all' || o.kind === kind
  const list = (orders ?? []).filter((o) => o.group === tab && of(o))
  const count = (t) => (orders ?? []).filter((o) => o.group === t && of(o)).length
  const now = useNow()
  const late = (t) => (orders ?? []).filter((o) => o.group === t && of(o) && isLate(o, now)).length
  const nameOf = (o) => o.riderName || team.find((t) => t.user_id === o.rider)?.name || ''

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-4 gap-1 rounded-2xl bg-black/[0.06] p-1" role="tablist" aria-label="Which orders">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`flex min-h-12 flex-col items-center justify-center rounded-xl text-[13px] font-bold leading-tight ${tab === k ? 'bg-[#fff] text-[#14201a] shadow' : 'text-neutral-600'}`}>
            <span className={`text-[17px] ${k === 'todo' && count(k) ? 'text-[#d0211c]' : ''}`}>{count(k)}</span>{label}
            {late(k) > 0 && <span className="mt-0.5 rounded-full bg-[#d0211c] px-2 text-[12px] leading-[18px] text-white">{late(k)} late</span>}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        {KINDS.map(([k, label]) => (
          <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}
            className={`min-h-11 rounded-full px-5 text-[14px] font-semibold ${kind === k ? 'bg-[#14201a] text-white' : 'border border-black/10 bg-[#fff] text-neutral-700'}`}>{label}</button>
        ))}
      </div>
      <ErrorNote text={error?.message} />
      {!orders && !error && <p className="px-1 text-neutral-600">Loading…</p>}
      {orders && !list.length && <p className={`${box} p-8 text-center text-[15px] text-neutral-600`}>{EMPTY[tab]}</p>}
      <ul className="space-y-3">
        {list.map((o) => <Card key={o.key} o={o} now={now} rider={nameOf(o)} team={team} store={store} place={(places ?? []).find((p) => p.id === o.restaurantId)} done={refresh} />)}
      </ul>
      <Link to="/admin/history" className={plain}>Order history: every day, every order</Link>
    </div>
  )
}

function Card({ o, now, rider, team, store, place, done }) {
  const { busy, error, run } = useRun()
  const [sheet, setSheet] = useState('')      // '', 'rider', 'cancel', 'more', 'step', 'deliver'
  const food = o.kind === 'food'
  const open = o.group === 'todo' || o.group === 'running'
  const map = mapLink(o)
  const placePhone = String(place?.phone || place?.whatsapp || '').replace(/\D/g, '').slice(-10)
  // Whatever happens, the card then shows what is really saved.
  const act = async (fn, said) => { const ok = await run(fn); await done(); if (ok && said) toast(said) }

  // The one thing this order needs next.
  const next = !open ? null
    : o.unpaid ? { label: 'Check the UPI payment', to: o.page }
    : o.alone && (food || o.status !== 'placed') ? { label: 'Give to a rider', on: () => setSheet('rider') }
    : food && o.status === 'placed' ? { label: 'Restaurant has the order', on: () => act(() => setFoodStatus(o.id, 'confirmed'), `${o.no}: preparing`) }
    : !food && o.status === 'placed' ? { label: 'Confirm order', on: () => act(() => confirmOrder(o.id), `${o.no} confirmed`) }
    : null
  // What the rider does in the Partner app. Here only inside More, and asked once more, so a wrong tap changes nothing.
  const step = !open || next ? null
    : food && o.status === 'confirmed' ? { label: 'Mark as picked up', title: `${o.no} picked up?`, yes: 'Yes, picked up', go: () => setFoodStatus(o.id, 'picked') }
    : !food && o.group === 'todo' ? { label: 'Mark as on the way', title: `${o.no} on the way?`, yes: 'Yes, on the way', go: async () => {
        await setDispatch(o.id, 'on_the_way')
        if (store?.whatsapp_auto) await sendAutoMessage({ orderId: o.id, kind: 'on_the_way' }).catch(() => {})
      } }
    : { label: 'Mark as delivered', deliver: true }

  return (
    <li className={`${box} overflow-hidden ${o.alone ? 'ring-2 ring-[#d0211c]' : ''}`}>
      <Link to={o.page} className="block px-4 pt-4">
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2 text-[17px] font-bold">
            <span className={`grid size-8 shrink-0 place-items-center rounded-xl text-white ${food ? 'bg-[#d0211c]' : 'bg-[#1f6b3a]'}`}>{food ? <UtensilsCrossed size={16} /> : <ShoppingBasket size={16} />}</span>
            <span className="truncate">{o.no}</span>
          </span>
          <span className="shrink-0 text-[17px] font-bold tabular-nums">{rupee(o.total)} <span className="text-[13px] font-semibold text-neutral-500">{o.pay}</span></span>
        </div>
        <p className={`mt-2 rounded-xl px-3 py-2 text-[14px] font-semibold ${o.alone ? 'bg-red-50 text-red-700' : o.group === 'done' ? 'bg-emerald-50 text-emerald-800' : o.group === 'cancelled' ? 'bg-neutral-100 text-neutral-600' : 'bg-amber-50 text-amber-900'}`}>{o.stage}</p>
        <div className="mt-3 space-y-1 text-[15px]">
          {food && <p className="font-bold">{o.from}</p>}
          <p>{o.items}</p>
          <p className="text-neutral-700"><b>{o.name}</b> · {o.place}{o.km != null && ` · ${o.km} km`}</p>
          {o.note && <p className="rounded-xl bg-amber-50 px-3 py-2 text-[14px]">“{o.note}”</p>}
          <div className="flex items-end justify-between gap-2 pt-1">
            <p className="min-w-0 text-[14px] text-neutral-600">{open ? `Came ${agoText(o.at)}` : fmtClock(o.at)}{open && o.promiseAt && <> · deliver by <b>{fmtClock(o.promiseAt)}</b></>}{rider && <><br />Rider: {rider}</>}</p>
            <LateChip o={o} now={now} />
          </div>
        </div>
      </Link>
      <div className="space-y-2 p-4 pt-3">
        <ErrorNote text={error} />
        {next && (next.to
          ? <Link to={next.to} className={green}>{next.label} <ChevronRight size={18} /></Link>
          : <button type="button" disabled={busy} onClick={next.on} className={o.alone ? red : green}>{busy ? 'One moment…' : <>{next.label === 'Give to a rider' ? <Bike size={19} /> : <Check size={19} />} {next.label}</>}</button>)}
        <div className={`grid gap-2 ${open && food && placePhone ? 'grid-cols-4' : 'grid-cols-3'}`}>
          <a href={`tel:+91${o.phone}`} className={small}><Phone size={16} /> Call</a>
          {open && food && placePhone && <a href={`tel:+91${placePhone}`} className={small} aria-label={`Call ${o.from}`}><Store size={16} /> Shop</a>}
          {map ? <a href={map} target="_blank" rel="noreferrer" className={small}><MapPin size={16} /> Map</a> : <a href={waLink(toWa(o.phone))} target="_blank" rel="noreferrer" className={small}><WhatsAppIcon size={16} /> Chat</a>}
          <button type="button" onClick={() => setSheet('more')} className={small} aria-label={`More for ${o.no}`}><MoreHorizontal size={18} /> More</button>
        </div>
      </div>

      {sheet === 'more' && (
        <Sheet title={o.no} text={`${o.name} · ${o.phone}`} onClose={() => setSheet('')}>
          <div className="space-y-2">
            {open && <button type="button" onClick={() => setSheet('rider')} className={plain}><Bike size={18} /> {o.rider ? 'Change the rider' : 'Give to a rider'}</button>}
            <a href={waLink(toWa(o.phone))} target="_blank" rel="noreferrer" className={plain}><WhatsAppIcon size={18} /> WhatsApp the customer</a>
            <Link to={o.page} className={plain}>Open the whole order <ChevronRight size={18} /></Link>
            {step && <button type="button" onClick={() => setSheet(step.deliver ? 'deliver' : 'step')} className={plain}><Check size={18} /> {step.label}</button>}
            {open && <button type="button" onClick={() => setSheet('cancel')} className={`${big} border border-red-200 bg-[#fff] text-red-700`}>Cancel this order</button>}
          </div>
        </Sheet>
      )}
      {sheet === 'rider' && <RiderSheet o={o} team={team} onClose={() => setSheet('')} pick={async (id, name) => { setSheet(''); await act(() => (food ? assignFoodRider(o.id, id) : assignRider(o.id, id)), id ? `${o.no} given to ${name}` : `${o.no}: rider removed`) }} />}
      {sheet === 'cancel' && <CancelSheet o={o} onClose={() => setSheet('')} go={(reason) => (food ? setFoodStatus(o.id, 'cancelled', reason) : cancelOrder(o.id, reason))} done={async () => { setSheet(''); await done(); toast(`${o.no} cancelled`) }} />}
      {sheet === 'step' && step?.go && (
        <Sheet title={step.title} text={riderDoes(rider)} onClose={() => setSheet('')}>
          <div className="space-y-2">
            <button type="button" disabled={busy} onClick={() => { setSheet(''); act(step.go, `${o.no}: on the way`) }} className={green}><Check size={19} /> {step.yes}</button>
            <button type="button" onClick={() => setSheet('')} className={plain}>Not yet</button>
          </div>
        </Sheet>
      )}
      {sheet === 'deliver' && <DeliverSheet o={o} rider={rider} onClose={() => setSheet('')} go={async (cash) => {
        if (food) await setFoodStatus(o.id, 'delivered')
        else {
          await completeOrder(o.id, cash)
          if (store?.whatsapp_auto) await sendAutoMessage({ orderId: o.id, kind: 'delivered' }).catch(() => {})
        }
        setSheet('')
        await done()
        toast(`${o.no} delivered`)
      }} />}
    </li>
  )
}

const riderDoes = (rider) => (rider ? `${rider} does this in the Partner app. Do it here only when they can't.` : '')

function RiderSheet({ o, team, onClose, pick }) {
  const { data: live } = useData(() => ridersBoard().catch(() => []))
  const riders = team.filter((t) => t.active && (t.role ?? 'rider') === 'rider').map((t) => ({ ...t, live: (live ?? []).find((r) => r.id === t.user_id) }))
  return (
    <Sheet title="Who takes it?" text={`${o.no} · ${o.place}`} onClose={onClose}>
      <ul className="space-y-2">
        {riders.map((r) => {
          const n = r.live?.orders?.length ?? 0
          return (
            <li key={r.user_id} className="flex gap-2">
              <button type="button" onClick={() => pick(r.user_id, r.name)} className={`${plain} !justify-between ${o.rider === r.user_id ? 'border-2 border-[#1f6b3a]' : ''}`}>
                <span className="truncate">{r.name}</span>
                <span className="shrink-0 text-[13px] font-semibold text-neutral-600">{o.rider === r.user_id ? 'Has it now' : n ? `${n} order${n > 1 ? 's' : ''} now` : 'Free'}</span>
              </button>
              {r.phone && <a href={`tel:+91${r.phone.slice(-10)}`} aria-label={`Call ${r.name}`} className="grid size-13 shrink-0 place-items-center rounded-2xl border border-black/10"><Phone size={18} /></a>}
            </li>
          )
        })}
        {!riders.length && <p className="text-[15px] text-neutral-600">No riders yet. Add one in More → Settings → Team.</p>}
      </ul>
      {o.rider && <button type="button" onClick={() => pick('', '')} className={`${plain} mt-3`}>Take it back (rings every rider again)</button>}
    </Sheet>
  )
}

function CancelSheet({ o, onClose, go, done }) {
  const [reason, setReason] = useState('')
  const [other, setOther] = useState('')
  const { busy, error, run } = useRun()
  const food = o.kind === 'food'
  const reasons = food ? [...FOOD_REASONS, 'Other'] : CONFIG.CANCEL_REASONS
  const text = food && reason === 'Other' ? other.trim() : reason
  const paid = o.raw.payment_status === 'paid'
  return (
    <Sheet title={`Cancel ${o.no}?`} text="Call the customer first." onClose={onClose}>
      <div className="flex flex-wrap gap-2">
        {reasons.map((r) => (
          <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)}
            className={`min-h-11 rounded-full px-4 text-[14px] font-semibold ${reason === r ? 'bg-[#d0211c] text-white' : 'border border-black/15 bg-[#fff]'}`}>{r}</button>
        ))}
      </div>
      {food && reason === 'Other' && <input value={other} onChange={(e) => setOther(e.target.value)} placeholder="Write the reason" aria-label="Reason" className={`${input} mt-3`} />}
      {reason === 'No-show' && <p className="mt-3 rounded-2xl bg-amber-50 p-3 text-[14px] text-amber-900">Use No-show only when the customer did not take the order at the door. Two of these can block the number.</p>}
      {paid && <p className="mt-3 rounded-2xl bg-red-50 p-3 text-[14px] text-red-800">They paid {rupee(o.raw.paid_amount ?? o.total)} by UPI. Send it back after cancelling: Home → Money to give back.</p>}
      <div className="mt-4 space-y-2">
        <ErrorNote text={error} />
        <button type="button" disabled={!text || busy} onClick={async () => { if (await run(() => go(text), { once: true })) done() }} className={red}>{busy ? 'Cancelling…' : 'Cancel this order'}</button>
        <button type="button" onClick={onClose} className={plain}>Keep the order</button>
      </div>
    </Sheet>
  )
}

function DeliverSheet({ o, rider, onClose, go }) {
  const [cash, setCash] = useState(String(o.total))
  const { busy, error, run } = useRun()
  const askCash = o.kind === 'grocery' && o.pay === 'Cash'
  return (
    <Sheet title={`${o.no} delivered?`} text={riderDoes(rider) || 'Do this only after the customer has the order.'} onClose={onClose}>
      {askCash && (
        <label className="block">
          <span className="text-[14px] font-semibold text-neutral-700">Cash taken (₹)</span>
          <input inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value.replace(/[^0-9.]/g, ''))} className={`${input} mt-1`} />
        </label>
      )}
      <div className="mt-4 space-y-2">
        <ErrorNote text={error} />
        <button type="button" disabled={busy || (askCash && cash === '')} onClick={() => run(() => go(askCash ? Number(cash) : undefined))} className={green}><Check size={19} /> {busy ? 'Saving…' : 'Yes, delivered'}</button>
        <button type="button" onClick={onClose} className={plain}>Not yet</button>
      </div>
    </Sheet>
  )
}
