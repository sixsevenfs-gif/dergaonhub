import { useMemo, useRef, useState } from 'react'
import { AlarmClock, Bell, ImagePlus, Send, Smartphone, X } from 'lucide-react'
import { lbtnDark, lbtnOutline, lcard, lfield } from '../../../components/ui.js'
import { useData } from '../../../lib/useData.js'
import { useAutoRefresh } from '../../../lib/useAutoRefresh.js'
import { AUDIENCES, MAX_SCHEDULED, NAME, hasName, withName, pushAudience, pushCampaigns, pushTimer, schedulePush, sendPush, shrunkNote, uploadAppMedia } from '../../../lib/appAdmin.js'
import ScheduledPushes from './ScheduledPushes.jsx'
import { QUICK_TIMES, nextAt, whenText } from '../../../lib/schedule.js'
import { NeedsUpdate } from '../food/FoodBits.jsx'
import LinkPicker from './LinkPicker.jsx'
import AppHeader from './AppHeader.jsx'
import { LockScreenPreview, PhoneFrame } from './AppPreview.jsx'

// "maintenance" is sent from App status (the people who opened the app during a maintenance, update 071).
const AUDIENCE_LABEL = { ...Object.fromEntries(AUDIENCES), maintenance: 'Opened during maintenance' }
const phonesIn = (text) => [...new Set((text.match(/[6-9][0-9]{9}/g) ?? []))]

// Owner: send an offer or news to the apps (Android and iPhone). Order updates go out by themselves.
export default function AdminNotifications() {
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [titlePlain, setTitlePlain] = useState('')
  const [bodyPlain, setBodyPlain] = useState('')
  const [image, setImage] = useState('')
  const [shrunk, setShrunk] = useState(null)
  const [link, setLink] = useState('')
  const [audience, setAudience] = useState('all')
  const [numbers, setNumbers] = useState('')
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState(null)
  const [confirm, setConfirm] = useState(false)
  const [later, setLater] = useState(false) // schedule instead of now (update 078)
  const [sendAt, setSendAt] = useState(() => nextAt(12, 30))
  const file = useRef(null)
  const phones = useMemo(() => phonesIn(numbers), [numbers])
  const { data: reach } = useData(() => pushAudience(audience, phones), [audience, phones.join()])
  const { data: history, reload, refresh } = useData(pushCampaigns)
  const { data: timer } = useData(pushTimer)
  // Live: a notification being sent moves to "sent to N" by itself.
  useAutoRefresh(refresh, 15_000)

  if (reach === null || history === null) return <NeedsUpdate n="065" what="notifications to the apps" />

  const waiting = (history ?? []).filter((c) => c.status === 'scheduled').sort((a, b) => a.send_at.localeCompare(b.send_at))
  const full = waiting.length >= MAX_SCHEDULED
  const personal = hasName(title, body)
  const problem = !title.trim() ? 'Write a title.' : !body.trim() ? 'Write the message.'
    : personal && (!titlePlain.trim() || !bodyPlain.trim()) ? 'Write it without the name too.'
    : personal && hasName(titlePlain, bodyPlain) ? 'The wording without a name still has {name} in it.'
    : !link ? 'Choose what it opens (a website link must start with https://).'
    : audience === 'phones' && !phones.length ? 'Add at least one 10-digit number.'
    : later && full ? `${MAX_SCHEDULED} are already scheduled. Cancel one, or wait until one is sent.`
    : later && !(new Date(sendAt) > new Date(Date.now() + 2 * 60_000)) ? 'Choose a time at least 2 minutes from now.' : ''

  async function pick(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setBusy('photo')
    setMsg(null)
    try {
      setImage(await uploadAppMedia(f, 'push', 1000, 100, setShrunk)) // a notification shows ~1000 px; 100 KB loads fast on slow data
    } catch (err) {
      setMsg({ error: err.message })
    } finally {
      setBusy('')
    }
  }

  async function send() {
    setConfirm(false)
    setBusy('send')
    setMsg(null)
    try {
      if (later) {
        const s = await schedulePush({ title, body, titlePlain, bodyPlain, image, link, audience, phones, sendAt: new Date(sendAt) })
        if (s?.pending) setMsg({ ok: 'Sent to the owner for approval ✓' })
        else setMsg({ ok: `Scheduled for ${whenText(new Date(sendAt).toISOString())}. It goes out by itself, even if this page is closed.` })
      } else {
        const r = await sendPush({ title, body, titlePlain, bodyPlain, image, link, audience, phones })
        if (r?.pending) setMsg({ ok: 'Sent to the owner for approval ✓' })
        else setMsg({ ok: `Sent to ${r.sent ?? 0} phone${r.sent === 1 ? '' : 's'}${r.failed ? ` (${r.failed} could not be reached)` : ''}.` })
      }
      setTitle('')
      setBody('')
      setTitlePlain('')
      setBodyPlain('')
      setImage('')
      setShrunk(null)
      reload()
    } catch (err) {
      setMsg({ error: err.message })
      reload()
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="space-y-4">
      <AppHeader title="Notifications" text="Send an offer or news to every phone with the app, Android and iPhone together, now or at a time you pick. Order updates (received, on the way, delivered) go out by themselves." />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="space-y-4">
      {reach && (
        <div className="grid grid-cols-3 gap-2 text-center">
          {[['Android', reach.android], ['iPhone', reach.ios], ['Logged in', reach.logged_in]].map(([l, n]) => (
            <div key={l} className={`${lcard} p-3`}><p className="text-xl font-bold">{n}</p><p className="text-xs text-neutral-500">{l}</p></div>
          ))}
        </div>
      )}

      <div className={`${lcard} space-y-4 p-4`}>
        <label className="block">
          <span className="flex justify-between text-sm font-semibold"><span>Title</span><span className="font-normal text-neutral-400">{title.length}/60</span></span>
          <input className={`${lfield} mt-1`} maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Weekend offer 🎉" />
        </label>
        <label className="block">
          <span className="flex justify-between text-sm font-semibold"><span>Message</span><span className="font-normal text-neutral-400">{body.length}/180</span></span>
          <textarea className={`${lfield} mt-1 h-24 py-2`} maxLength={180} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Flat 10% off on fruits and vegetables today. Order now!" />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setTitle(`${NAME}, ${title}`.slice(0, 60))} className={`${lbtnOutline} min-h-10 px-3 text-sm`}>+ Name in title</button>
          <button type="button" onClick={() => setBody(`${body.trimEnd()} ${NAME}`.trim().slice(0, 180))} className={`${lbtnOutline} min-h-10 px-3 text-sm`}>+ Name in message</button>
          <span className="text-xs text-neutral-500">{NAME} becomes each customer's first name.</span>
        </div>
        {personal && (
          <div className="space-y-2 rounded-xl bg-neutral-50 p-3">
            <p className="text-sm font-semibold">For phones whose name we don't know</p>
            <input className={lfield} maxLength={60} value={titlePlain} onChange={(e) => setTitlePlain(e.target.value)} placeholder="Title without the name" aria-label="Title without the name" />
            <textarea className={`${lfield} h-20 py-2`} maxLength={180} value={bodyPlain} onChange={(e) => setBodyPlain(e.target.value)} placeholder="Message without the name" aria-label="Message without the name" />
          </div>
        )}

        <div>
          <span className="text-sm font-semibold">Picture (optional)</span>
          <p className="text-xs text-neutral-500">Shows big on Android and iPhone (iPhone from the next app version). Any photo is fine: it is made small (under 100 KB) before it is sent.</p>
          {image ? (
            <div className="relative mt-2 w-fit">
              <img src={image} alt="" className="h-28 rounded-xl object-cover" />
              <button type="button" aria-label="Remove picture" onClick={() => { setImage(''); setShrunk(null) }} className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full bg-neutral-900 text-white"><X size={14} /></button>
              {shrunk && <p className="mt-1 text-xs font-semibold text-emerald-700">{shrunkNote(shrunk)}</p>}
            </div>
          ) : (
            <button type="button" disabled={busy === 'photo'} onClick={() => file.current?.click()} className={`${lbtnOutline} mt-2 min-h-10 px-3 text-sm`}>
              <ImagePlus size={16} /> {busy === 'photo' ? 'Uploading…' : 'Add a picture'}
            </button>
          )}
          <input ref={file} type="file" accept="image/*" className="hidden" onChange={pick} />
        </div>

        <div>
          <span className="text-sm font-semibold">When they tap it, open</span>
          <div className="mt-2"><LinkPicker onChange={setLink} /></div>
        </div>

        <div>
          <span className="text-sm font-semibold">Send to</span>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {AUDIENCES.map(([k, l]) => (
              <label key={k} className={`flex cursor-pointer items-center gap-2 rounded-xl border p-3 text-sm ${audience === k ? 'border-neutral-900 bg-neutral-50 font-semibold' : 'border-neutral-200'}`}>
                <input type="radio" name="audience" checked={audience === k} onChange={() => setAudience(k)} /> {l}
              </label>
            ))}
          </div>
          {audience === 'phones' && (
            <textarea className={`${lfield} mt-2 h-20 py-2`} value={numbers} onChange={(e) => setNumbers(e.target.value)} placeholder="10-digit numbers, separated by commas or new lines" />
          )}
          {reach && <p className="mt-2 text-sm"><Smartphone size={14} className="mr-1 inline" />Goes to <b>{reach.audience}</b> phone{reach.audience === 1 ? '' : 's'}.</p>}
        </div>
      </div>

      <div className={`${lcard} space-y-3 p-4`}>
        <span className="text-sm font-semibold">When</span>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setLater(false)} className={`flex items-center justify-center gap-2 rounded-xl border p-3 text-sm ${!later ? 'border-neutral-900 bg-neutral-50 font-semibold' : 'border-neutral-200'}`}><Send size={15} /> Send now</button>
          <button type="button" onClick={() => setLater(true)} className={`flex items-center justify-center gap-2 rounded-xl border p-3 text-sm ${later ? 'border-neutral-900 bg-neutral-50 font-semibold' : 'border-neutral-200'}`}><AlarmClock size={15} /> Schedule</button>
        </div>
        {later && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {QUICK_TIMES.map(([label, h, m]) => (
                <button key={label} type="button" onClick={() => setSendAt(nextAt(h, m))}
                  className={`h-8 rounded-full border px-3 text-xs font-semibold ${sendAt === nextAt(h, m) ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300 bg-white'}`}>
                  {label} {new Date(2000, 0, 1, h, m).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}
                </button>
              ))}
            </div>
            <input type="datetime-local" value={sendAt} onChange={(e) => setSendAt(e.target.value)} className={lfield} />
            <p className="text-xs text-neutral-500">
              {sendAt ? `Goes out ${whenText(new Date(sendAt).toISOString())}. ` : ''}Up to {MAX_SCHEDULED} can wait at once ({waiting.length} now), up to 60 days ahead. It is sent by the server: this page and your phone can be off.
            </p>
          </div>
        )}
      </div>

      {msg?.error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{msg.error}</p>}
      {msg?.ok && <p className="rounded-xl bg-green-50 p-3 text-sm text-green-800">{msg.ok}</p>}
      {problem && (title || body) && <p className="text-sm text-amber-700">{problem}</p>}

      {confirm ? (
        <div className={`${lcard} space-y-3 border-neutral-900 p-4`}>
          <p className="font-bold">{later ? `Send "${title.trim()}" on ${whenText(new Date(sendAt).toISOString())}?` : `Send "${title.trim()}" to ${reach?.audience ?? '?'} phones now?`}</p>
          <p className="text-sm text-neutral-500">{later ? 'It goes to everyone in this group who has the app at that time. You can cancel it until then.' : "It can't be taken back once it is sent."}</p>
          <div className="flex gap-2">
            <button type="button" onClick={send} className={lbtnDark}>{later ? <AlarmClock size={16} /> : <Send size={16} />} {later ? 'Yes, schedule' : 'Yes, send'}</button>
            <button type="button" onClick={() => setConfirm(false)} className={lbtnOutline}>Not now</button>
          </div>
        </div>
      ) : (
        <button type="button" disabled={!!problem || busy === 'send' || (!later && reach?.audience === 0)} onClick={() => setConfirm(true)} className={`${lbtnDark} w-full`}>
          {later ? <AlarmClock size={16} /> : <Send size={16} />} {busy === 'send' ? 'Saving…' : later ? 'Schedule notification' : 'Send notification'}
        </button>
      )}

      <ScheduledPushes list={waiting} timer={timer} labels={AUDIENCE_LABEL} onChanged={reload} />

      <div className={`${lcard} p-4`}>
        <h3 className="flex items-center gap-2 font-bold"><Bell size={16} /> Sent before</h3>
        {(history ?? []).filter((c) => c.status !== 'scheduled').length === 0 ? (
          <p className="mt-2 text-sm text-neutral-500">Nothing sent yet.</p>
        ) : (
          <div className="mt-2 divide-y divide-neutral-100">
            {history.filter((c) => c.status !== 'scheduled').map((c) => (
              <div key={c.id} className="py-2 text-sm">
                <div className="flex justify-between gap-2"><b className="truncate">{c.title}</b><span className="shrink-0 text-xs text-neutral-500">{c.send_at ? '⏰ ' : ''}{new Date(c.send_at || c.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span></div>
                <p className="line-clamp-2 text-neutral-600">{c.body}</p>
                <p className="text-xs text-neutral-500">
                  {AUDIENCE_LABEL[c.audience] ?? c.audience} · {c.status === 'sent' ? `sent to ${c.sent}${c.failed ? `, ${c.failed} failed` : ''}` : c.status}{c.error ? ` · ${c.error}` : ''}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
      </div>
      <aside className="lg:sticky lg:top-36 lg:self-start">
        <PhoneFrame label="On the lock screen"><LockScreenPreview title={withName(title)} body={withName(body)} image={image} /></PhoneFrame>
      </aside>
      </div>
    </div>
  )
}
