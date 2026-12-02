import { useEffect, useRef, useState } from 'react'
import { Ban, Check, ImagePlus, Megaphone, MessageCircle, Send, Trash2, Users, X } from 'lucide-react'
import { lbtn, lbtnDanger, lbtnOutline, lcard, lfield } from '../../../components/ui.js'
import Toggle from '../../../components/Toggle.jsx'
import { useData } from '../../../lib/useData.js'
import { fmtDateTime, rupee } from '../../../lib/format.js'
import { shrunkNote, uploadAppMedia } from '../../../lib/appAdmin.js'
import {
  AUDIENCE, PRESETS, PRICE, WA_KINDS, saveWaKinds, waAddOptouts, waAudience, waCampaigns, waCreateCampaign, waFailures,
  waAudiencePeople, waKinds, waOptouts, waRemoveOptout, waRun, waTest,
} from '../../../lib/waAdmin.js'
import AppHeader from './AppHeader.jsx'

const money = (n) => rupee(Math.round(n * 100) / 100)

// Admin → App → WhatsApp (update 092). WhatsApp costs money per message and the app's notifications are free, so:
// order messages only where they matter, and broadcasts only to people without the app.
export default function AdminWhatsApp() {
  return (
    <div className="space-y-4">
      <AppHeader title="WhatsApp" text="WhatsApp costs money for every message; app notifications are free. Use WhatsApp only where it matters, and for people without the app." />
      <OrderMessages />
      <Broadcast />
      <Optouts />
    </div>
  )
}

function OrderMessages() {
  const { data, error, reload } = useData(waKinds)
  const [kinds, setKinds] = useState(null)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => { if (data?.kinds) setKinds(data.kinds) }, [data])
  if (error) return <p className={`${lcard} p-4 text-sm text-red-600`}>{error.message}</p>
  if (!data) return null
  const before = data.kinds === null
  const dirty = kinds && data.kinds && [...kinds].sort().join() !== [...data.kinds].sort().join()
  const save = async () => {
    setErr('')
    setMsg('')
    try {
      await saveWaKinds(kinds)
      setMsg('Saved. New orders follow this right away.')
      reload()
    } catch (e) {
      setErr(e.message)
    }
  }
  return (
    <section className={`${lcard} p-4`}>
      <h2 className="flex items-center gap-2 font-bold"><MessageCircle size={18} /> Automatic order messages</h2>
      <p className="mt-1 text-sm text-neutral-500">
        Each one costs about {money(PRICE.utility)}. The app sends a free notification for every step anyway, so keep only what a customer must
        have on WhatsApp. {data.auto ? '' : <b className="text-orange-700">Automatic WhatsApp is off in Settings, so none of these go now.</b>}
      </p>
      {before ? (
        <p className="mt-3 rounded-xl bg-orange-50 p-3 text-sm text-orange-800">Run update 092 in the Supabase SQL Editor to choose the messages. Until then all of them go.</p>
      ) : (
        <>
          <ul className="mt-3 divide-y divide-neutral-100">
            {WA_KINDS.map(([k, label, template, why]) => (
              <li key={k} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{label} <span className="text-xs font-normal text-neutral-400">{template}</span></div>
                  <div className="text-xs text-neutral-500">{why}</div>
                </div>
                <Toggle checked={!!kinds?.includes(k)} onChange={(on) => setKinds(on ? [...kinds, k] : kinds.filter((x) => x !== k))} label={label} />
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-neutral-500">With {kinds?.length ?? 0} on: about {money((kinds?.length ?? 0) * PRICE.utility)} an order at most (cancelled goes only when Jholzo cancels).</p>
          {msg && <p className="mt-2 text-sm font-semibold text-green-700">{msg}</p>}
          {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
          <button type="button" disabled={!dirty} onClick={save} className={`${lbtn} mt-3 bg-neutral-900 text-white`}>Save</button>
        </>
      )}
    </section>
  )
}

function Broadcast() {
  const [preset, setPreset] = useState(PRESETS[0])
  const [template, setTemplate] = useState(PRESETS[0].template)
  const [category, setCategory] = useState('marketing')
  const [lang, setLang] = useState('en')
  const [nameParam, setNameParam] = useState(true)
  const [values, setValues] = useState([])
  const [extra, setExtra] = useState(0)
  const [photo, setPhoto] = useState('')
  const [shrunk, setShrunk] = useState(null)
  const [kind, setKind] = useState('logins')
  const [days, setDays] = useState(30)
  const [skipApp, setSkipApp] = useState(true)
  const [count, setCount] = useState(null)
  const [testPhone, setTestPhone] = useState('')
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [progress, setProgress] = useState(null)
  const file = useRef(null)
  const { data: past, reload } = useData(waCampaigns)

  const pick = (p) => {
    setPreset(p)
    setTemplate(p.template)
    setCategory(p.category)
    setNameParam(p.name_param)
    setValues(p.fields.map(() => ''))
    setExtra(0)
    setMsg('')
    setErr('')
  }
  const fieldNames = preset.key === 'custom' ? Array.from({ length: extra }, (_, i) => [`{{${i + (nameParam ? 2 : 1)}}}`, '']) : preset.fields
  const params = fieldNames.map((_, i) => (values[i] ?? '').trim())
  // App launch and ₹1 deal templates have an Image header: WhatsApp refuses them without a photo.
  const needsPhoto = preset.photo && !photo
  const ready = /^[a-z0-9_]+$/.test(template) && params.every(Boolean) && !needsPhoto

  // The count changes with the choice; look it up again (a short pause so typing days doesn't ask every key).
  useEffect(() => {
    let on = true
    setCount(null)
    const t = setTimeout(() => waAudience(kind, days, skipApp).then((n) => on && setCount(n)).catch((e) => on && setErr(e.message)), 300)
    return () => {
      on = false
      clearTimeout(t)
    }
  }, [kind, days, skipApp])

  const upload = async (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setBusy('photo')
    try {
      setPhoto(await uploadAppMedia(f, 'whatsapp', 1200, 300, setShrunk))
    } catch (x) {
      setErr(x.message)
    }
    setBusy('')
  }
  const body = () => ({ template, lang, category, header_image: photo, name_param: nameParam, params })

  const test = async () => {
    setErr('')
    setMsg('')
    setBusy('test')
    try {
      const r = await waTest({ ...body(), phone: testPhone })
      if (r.sent) setMsg(r.demo ? 'Demo: nothing is really sent.' : `Test sent to ${testPhone}. Check your WhatsApp.`)
      else setErr(/expected IMAGE/i.test(r.error) ? 'This template has a photo on top: tap "Add photo" first, then send again.' : /not exist|does not exist in/i.test(r.error) ? `WhatsApp said: ${r.error}. Check the template is Active in WhatsApp Manager and the name and language match.` : `WhatsApp said: ${r.error}`)
    } catch (e) {
      setErr(e.message)
    }
    setBusy('')
  }

  const sendAll = async () => {
    const cost = (count ?? 0) * PRICE[category]
    if (!window.confirm(`Send "${template}" to ${count} people on WhatsApp? It costs about ${money(cost)}. This cannot be stopped once it has gone out.`)) return
    setErr('')
    setMsg('')
    setBusy('send')
    try {
      const c = await waCreateCampaign({ ...body(), kind, days, skipApp })
      setProgress({ total: c.total, sent: 0, failed: 0 })
      await runAll(c.id, c.total)
    } catch (e) {
      setErr(e.message)
    }
    setBusy('')
    reload()
  }
  const runAll = async (id, total) => {
    for (let i = 0; i < 200; i++) {
      const t = await waRun(id)
      setProgress({ total, sent: t.sent, failed: t.failed })
      if (!t.left) break
    }
    setMsg('Broadcast finished. Delivered numbers show in WhatsApp Manager → Insights in a while.')
  }

  return (
    <section className={`${lcard} p-4`}>
      <h2 className="flex items-center gap-2 font-bold"><Megaphone size={18} /> Broadcast</h2>
      <p className="mt-1 text-sm text-neutral-500">
        One approved template to many people. First create the template in WhatsApp Manager → Manage templates (approval takes 1–2 days), with the
        same name. Offer messages are <b>Marketing</b>, about {money(PRICE.marketing)} each. For people with the app, send a free notification instead
        (App → Notifications). Not more than once a week.
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        {PRESETS.map((p) => (
          <button key={p.key} type="button" onClick={() => pick(p)} className={`h-9 rounded-full border px-3.5 text-sm font-semibold ${preset.key === p.key ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300 bg-white'}`}>{p.label}</button>
        ))}
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className="block sm:col-span-2">
          <span className="text-xs font-semibold text-neutral-600">Template name (as in WhatsApp Manager)</span>
          <input value={template} onChange={(e) => setTemplate(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))} placeholder="jholzo_app_launch" className={`${lfield} mt-1`} />
        </label>
        <label className="block">
          <span className="text-xs font-semibold text-neutral-600">Category</span>
          <select value={category} onChange={(e) => setCategory(e.target.value)} className={`${lfield} mt-1`}>
            <option value="marketing">Marketing (~{money(PRICE.marketing)})</option>
            <option value="utility">Utility (~{money(PRICE.utility)})</option>
          </select>
        </label>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={nameParam} onChange={(e) => setNameParam(e.target.checked)} className="h-4 w-4 accent-neutral-900" /> {'{{1}}'} is the customer's first name</label>
        <label className="flex items-center gap-2">Language code <input value={lang} onChange={(e) => setLang(e.target.value.replace(/[^a-zA-Z_]/g, ''))} className="h-9 w-20 rounded-lg border border-neutral-300 px-2" /></label>
        {preset.key === 'custom' && (
          <label className="flex items-center gap-2">Other values <input type="number" min="0" max="5" value={extra} onChange={(e) => setExtra(Math.max(0, Math.min(5, Number(e.target.value) || 0)))} className="h-9 w-16 rounded-lg border border-neutral-300 px-2" /></label>
        )}
      </div>
      {fieldNames.length > 0 && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {fieldNames.map(([label, hint], i) => (
            <label key={label} className="block">
              <span className="text-xs font-semibold text-neutral-600">{label}</span>
              <input value={values[i] ?? ''} onChange={(e) => setValues(Object.assign([...values], { [i]: e.target.value }))} placeholder={hint} className={`${lfield} mt-1`} />
            </label>
          ))}
        </div>
      )}

      <div className="mt-3">
        <span className="text-xs font-semibold text-neutral-600">Photo on top <span className="font-normal text-neutral-400">(only if the template has an Image header)</span></span>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {photo && <img src={photo} alt="" className="h-16 w-16 rounded-xl border border-neutral-200 object-cover" />}
          <input ref={file} type="file" accept="image/*" onChange={upload} className="hidden" />
          <button type="button" disabled={busy === 'photo'} onClick={() => file.current?.click()} className={`${lbtnOutline} min-h-9 px-3 text-sm`}><ImagePlus size={15} /> {busy === 'photo' ? 'Uploading…' : photo ? 'Change' : 'Add photo'}</button>
          {photo && <button type="button" onClick={() => setPhoto('')} className={`${lbtnDanger} min-h-9 px-3 text-sm`}><X size={15} /> Remove</button>}
          {shrunk && photo && <span className="text-xs text-neutral-500">{shrunkNote(shrunk)}</span>}
        </div>
      </div>

      <div className="mt-4 rounded-2xl bg-neutral-50 p-3">
        <h3 className="flex items-center gap-2 text-sm font-bold"><Users size={16} /> Who gets it</h3>
        <div className="mt-2 flex flex-wrap gap-2">
          {AUDIENCE.map(([k, l]) => (
            <button key={k} type="button" onClick={() => setKind(k)} className={`h-9 rounded-full border px-3 text-sm font-semibold ${kind === k ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300 bg-white'}`}>{l}</button>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          {kind === 'inactive' && <label className="flex items-center gap-2">No order in the last <input type="number" min="1" value={days} onChange={(e) => setDays(e.target.value)} className="h-9 w-16 rounded-lg border border-neutral-300 px-2" /> days</label>}
          <label className="flex items-center gap-2"><input type="checkbox" checked={skipApp} onChange={(e) => setSkipApp(e.target.checked)} className="h-4 w-4 accent-neutral-900" /> Leave out people who have the app <span className="text-neutral-400">(send them a free notification)</span></label>
        </div>
        <p className="mt-3 text-lg font-black">
          {count == null ? '…' : `${count} people`}{' '}
          <span className="text-sm font-semibold text-neutral-600">{count == null ? '' : `· about ${money(count * PRICE[category])}`}</span>
        </p>
        <p className="text-xs text-neutral-500">The do-not-send list and blocked customers are always left out. Each number gets it once.</p>
        {count > 0 && <People kind={kind} days={days} skipApp={skipApp} />}
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-2">
        <label className="block">
          <span className="text-xs font-semibold text-neutral-600">Test on your own number first</span>
          <input inputMode="numeric" value={testPhone} onChange={(e) => setTestPhone(e.target.value.replace(/\D/g, '').slice(0, 10))} placeholder="10-digit number" className={`${lfield} mt-1 w-44`} />
        </label>
        <button type="button" disabled={!ready || testPhone.length !== 10 || !!busy} onClick={test} className={lbtnOutline}><Send size={16} /> {busy === 'test' ? 'Sending…' : 'Send test'}</button>
        <button type="button" disabled={!ready || !count || !!busy} onClick={sendAll} className={`${lbtn} ml-auto bg-green-700 text-white`}>
          <Megaphone size={16} /> {busy === 'send' ? 'Sending…' : `Send to ${count ?? 0}`}
        </button>
      </div>
      {needsPhoto ? <p className="mt-2 text-xs font-semibold text-orange-700">Add the photo first: this template has a photo on top, and WhatsApp won't send it without one.</p>
        : !ready && <p className="mt-2 text-xs text-neutral-500">Write the template name and fill every value to send.</p>}
      {progress && (
        <div className="mt-3">
          <div className="h-2 overflow-hidden rounded-full bg-neutral-200"><div className="h-full rounded-full bg-green-600 transition-all" style={{ width: `${((progress.sent + progress.failed) / Math.max(progress.total, 1)) * 100}%` }} /></div>
          <p className="mt-1 text-sm">{progress.sent} sent · {progress.failed} failed · of {progress.total}</p>
        </div>
      )}
      {msg && <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-green-700"><Check size={16} /> {msg}</p>}
      {err && <p className="mt-2 rounded-xl bg-red-50 p-3 text-sm text-red-700">{err}</p>}

      {past?.length > 0 && <Past list={past} onRun={async (c) => { setBusy('send'); setProgress({ total: c.total, sent: c.sent, failed: c.failed }); try { await runAll(c.id, c.total) } catch (e) { setErr(e.message) } setBusy(''); reload() }} busy={!!busy} />}
    </section>
  )
}

// The names and numbers a choice reaches, to check before sending.
function People({ kind, days, skipApp }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const { data: people, error } = useData(() => (open ? waAudiencePeople(kind, days, skipApp) : Promise.resolve(null)), [open, kind, days, skipApp])
  const shown = (people ?? []).filter((p) => !q.trim() || `${p.name} ${p.phone}`.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <div className="mt-2">
      <button type="button" onClick={() => setOpen(!open)} className="text-sm font-semibold underline">{open ? 'Hide the list' : 'See who gets it'}</button>
      {open && (
        <div className="mt-2 rounded-xl border border-neutral-200 bg-white p-2">
          {error && <p className="p-2 text-sm text-red-600">{error.message}</p>}
          {!people && !error && <p className="p-2 text-sm text-neutral-500">Loading…</p>}
          {people && (
            <>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or number" className={`${lfield} h-9 text-sm`} />
              <ul className="mt-2 max-h-72 divide-y divide-neutral-100 overflow-y-auto text-sm">
                {shown.map((p, i) => (
                  <li key={p.phone} className="flex items-center gap-3 py-1.5">
                    <span className="w-8 text-right text-xs text-neutral-400">{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate">{p.name || <span className="text-neutral-400">No name ({'{{1}}'} = "there")</span>}</span>
                    <span className="font-mono text-neutral-600">{p.phone}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-xs text-neutral-500">{people.length} people{q.trim() ? ` · ${shown.length} match` : ''}</p>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function Past({ list, onRun, busy }) {
  const [open, setOpen] = useState(null)
  const { data: fails } = useData(() => (open ? waFailures(open) : Promise.resolve([])), [open])
  return (
    <div className="mt-5 border-t border-neutral-100 pt-3">
      <h3 className="text-sm font-bold">Sent before</h3>
      <ul className="mt-1 divide-y divide-neutral-100 text-sm">
        {list.map((c) => {
          const left = c.total - c.sent - c.failed
          return (
            <li key={c.id} className="py-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="w-32 shrink-0 text-xs text-neutral-500">{fmtDateTime(c.created_at)}</span>
                <b>{c.template}</b>
                <span className="text-neutral-600">{c.sent} sent{c.failed ? ` · ${c.failed} failed` : ''} of {c.total}</span>
                <span className="text-xs text-neutral-400">≈ {money(c.sent * (PRICE[c.category] ?? PRICE.marketing))}</span>
                {left > 0 && <button type="button" disabled={busy} onClick={() => onRun(c)} className={`${lbtnOutline} ml-auto min-h-8 px-3 text-xs`}>Send the {left} left</button>}
                {c.failed > 0 && <button type="button" onClick={() => setOpen(open === c.id ? null : c.id)} className="text-xs font-semibold underline">Why failed</button>}
              </div>
              {open === c.id && (
                <ul className="mt-1 space-y-0.5 rounded-lg bg-red-50 p-2 text-xs text-red-800">
                  {(fails ?? []).map((f) => <li key={f.phone}>{f.phone} {f.name && `(${f.name})`}: {f.error}</li>)}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

// People who said no: never in a broadcast. Add them when they tap "Stop promotions" or ask.
function Optouts() {
  const { data: list = [], reload } = useData(waOptouts)
  const [text, setText] = useState('')
  const [err, setErr] = useState('')
  const add = async () => {
    setErr('')
    try {
      await waAddOptouts(text.split(/[\s,]+/), 'Asked to stop')
      setText('')
      reload()
    } catch (e) {
      setErr(e.message)
    }
  }
  return (
    <section className={`${lcard} p-4`}>
      <h2 className="flex items-center gap-2 font-bold"><Ban size={18} /> Do not send ({(list ?? []).length})</h2>
      <p className="mt-1 text-sm text-neutral-500">Numbers here never get a broadcast. Add anyone who replies STOP or taps "Stop promotions". Order messages still go to them.</p>
      <div className="mt-2 flex gap-2">
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Numbers, separated by commas" className={`${lfield}`} />
        <button type="button" disabled={!text.trim()} onClick={add} className={`${lbtn} shrink-0 bg-neutral-900 text-white`}>Add</button>
      </div>
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
      {(list ?? []).length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2">
          {list.map((o) => (
            <li key={o.phone} className="flex items-center gap-1 rounded-full bg-neutral-100 py-1 pl-3 pr-1 text-sm">
              {o.phone}
              <button type="button" aria-label={`Remove ${o.phone}`} onClick={() => waRemoveOptout(o.phone).then(reload)} className="flex h-6 w-6 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-200"><Trash2 size={13} /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
