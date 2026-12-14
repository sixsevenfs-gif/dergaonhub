// Phone OTP. The site calls it with the customer's own login: { action: 'send', phone } sends a 4-digit
// SMS code, { action: 'verify', phone, code } checks it and marks the number verified for that phone
// browser (verified_phones). The SMS goes through MSG91's OTP widget (its own approved template, no DLT
// of ours) when MSG91_WIDGET_TOKEN is set, otherwise through Message Central VerifyNow.
//
// Credits (update 024): each SMS takes one off store_settings.otp_credits_left, and Telegram warns at
// otp_alert_at, 10 and 0. If sending fails 3 times within 15 minutes (balance over, service down), OTP
// switches itself off so customers can still order, and Telegram says so.
//
// Deploy:  npx supabase functions deploy phone-otp --project-ref <your project ref>
// Secrets (MSG91):  MSG91_WIDGET_TOKEN (widget token, "tokenAuth"), MSG91_AUTHKEY (server auth key),
//                   MSG91_WIDGET_ID (optional, defaults to the Jholzo widget below).
//   In MSG91 the widget's Captcha must be OFF (calls come from this server, not the browser), and the
//   token's throttle limit must allow the whole site (all calls come from Supabase's IP).
// Secrets (Message Central, used when MSG91_WIDGET_TOKEN is not set): MC_CUSTOMER_ID, MC_PASSWORD.
// App Review (iPhone app): Apple's reviewers can't get an SMS on an Indian number. While the secrets
//   REVIEW_PHONE and REVIEW_OTP are set, that one number logs in with that code and no SMS is sent.
//   Set them only while the app is in review:  npx supabase secrets unset REVIEW_PHONE REVIEW_OTP
// Owner login (update 095): each successful check also writes the time (verified_at), so Admin can tell a fresh OTP.
// WhatsApp OTP (update 101): { action: 'send', phone, channel: 'whatsapp' } sends the code with the approved WhatsApp
//   "Authentication" template named in WA_OTP_TEMPLATE (language WA_OTP_LANG, default 'en'), through the same WA_TOKEN /
//   WA_PHONE_ID as the order messages. The code is ours: 4 digits, kept as a hash, 10 minutes, 5 tries, used once.
//   While WA_OTP_TEMPLATE is set, every send reply says whatsapp: true, so the apps show the WhatsApp button.
//   The review number must never be the owner's number.
import { createClient } from 'npm:@supabase/supabase-js@2.75.0'

const API = 'https://cpaas.messagecentral.com'
const MSG91 = 'https://control.msg91.com/api/v5'
const MSG91_WIDGET_ID = Deno.env.get('MSG91_WIDGET_ID') || '366b61704230383430383031'
const useMsg91 = () => !!Deno.env.get('MSG91_WIDGET_TOKEN')
const provider = () => (useMsg91() ? 'MSG91' : 'Message Central')
const MAX_PER_HOUR = 5 // OTPs per phone browser and per number, so nobody can run up the bill

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

// The App Review number (see the top). With a code: is it the review code?
const isReview = (phone: string) => !!Deno.env.get('REVIEW_PHONE') && !!Deno.env.get('REVIEW_OTP') && phone === Deno.env.get('REVIEW_PHONE')
const reviewCodeOk = (code: unknown) => String(code) === Deno.env.get('REVIEW_OTP')

// Message Central login token (cached while this function instance is warm).
let token = ''
let tokenAt = 0
async function authToken(): Promise<string> {
  if (token && Date.now() - tokenAt < 30 * 60_000) return token
  const q = new URLSearchParams({
    customerId: Deno.env.get('MC_CUSTOMER_ID') ?? '',
    key: btoa(Deno.env.get('MC_PASSWORD') ?? ''),
    scope: 'NEW',
    country: '91',
  })
  const res = await fetch(`${API}/auth/v1/authentication/token?${q}`, { headers: { accept: '*/*' } })
  const body = await res.json().catch(() => ({}))
  if (!body?.token) throw new Error('OTP service login failed. Check MC_CUSTOMER_ID and MC_PASSWORD.')
  token = body.token
  tokenAt = Date.now()
  return token
}

// MSG91 OTP widget API (same calls the widget makes in a browser). Replies { type: 'success' | 'error', message, ... }.
async function msg91(path: string, body: Record<string, unknown>) {
  const tokenAuth = Deno.env.get('MSG91_WIDGET_TOKEN') ?? ''
  const res = await fetch(`${MSG91}/${path}`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', tokenAuth },
    body: JSON.stringify({ widgetId: MSG91_WIDGET_ID, tokenAuth, ...body }),
  })
  return (await res.json().catch(() => ({}))) as Record<string, any>
}

// The JWT from widget/verifyOtp, checked again with our server auth key (so a forged reply can't pass).
async function msg91TokenOk(accessToken: string) {
  const authkey = Deno.env.get('MSG91_AUTHKEY')
  if (!authkey) return true
  const res = await fetch(`${MSG91}/widget/verifyAccessToken`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ authkey, 'access-token': accessToken }),
  })
  const body = await res.json().catch(() => ({}))
  return body?.type === 'success'
}

// A message to the founder's Telegram (same bot and chat as the order alerts). Never throws.
async function telegram(text: string) {
  const bot = Deno.env.get('TELEGRAM_BOT_TOKEN')
  const chats = (Deno.env.get('TELEGRAM_CHAT_ID') ?? '').split(',').map((c) => c.trim()).filter(Boolean)
  if (!bot) return
  await Promise.all(chats.map((chat_id) =>
    fetch(`https://api.telegram.org/bot${bot}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id, text }),
    }).catch(() => null)))
}

type Db = ReturnType<typeof createClient>
const settings = async (db: Db) =>
  (await db.from('store_settings').select('otp_credits_left, otp_alert_at, otp_failures, otp_failed_at').eq('id', 1).maybeSingle()).data

// One SMS sent: one credit less, a warning when it gets low. Before update 024 there is nothing to count.
async function creditUsed(db: Db) {
  const s = await settings(db)
  if (!s || s.otp_credits_left == null) return
  const left = Math.max(0, s.otp_credits_left - 1)
  await db.from('store_settings').update({ otp_credits_left: left, otp_failures: 0 }).eq('id', 1)
  if (left === s.otp_alert_at || left === 10 || left === 0) {
    await telegram(left === 0
      ? `🔴 Jholzo OTP: credits khatam (0 left). ${provider()} me abhi recharge karo, phir Admin → Settings me "OTP credits left" update karo.`
      : `⚠️ Jholzo OTP: sirf ${left} OTP bache hain. ${provider()} me recharge kar lo, phir Admin → Settings me naya number daalo.`)
  }
}

// A refusal about one number (sent too often, retry limit, wrong or blocked number), not the SMS account.
const NUMBER_PROBLEM = /limit|retry|resend|wait|too many|frequent|already sent|blocked|invalid (mobile|number|phone)|mobile number|dnd/i

// Sending failed. Only failures for 3 different numbers within 15 minutes switch OTP off (so orders don't stop) and
// tell the founder. Before, any 3 failures did it: one customer tapping "Resend" 3 times (MSG91 refuses resends that
// come too fast) turned OTP off for everyone although the account had credit. Returns true when OTP is now off.
async function sendFailed(db: Db, reason: string, phone: string, userId: string) {
  const s = await settings(db)
  if (!s) return false
  if (NUMBER_PROBLEM.test(reason)) return false
  // Remember this failure (not a code: verify skips these rows), then count the different numbers that failed.
  await db.from('otp_requests').insert({ user_id: userId, phone, verification_id: 'failed' })
  const since = new Date(Date.now() - 15 * 60_000).toISOString()
  const { data: rows } = await db.from('otp_requests').select('phone').eq('verification_id', 'failed').gte('created_at', since)
  const numbers = new Set((rows ?? []).map((r: { phone: string }) => r.phone)).size
  const failures = Math.max(numbers, 1)
  const off = numbers >= 3
  await db.from('store_settings').update({
    otp_failures: off ? 0 : failures, otp_failed_at: new Date().toISOString(),
    ...(off ? { otp_required: false, otp_auto_off: true } : {}),
  }).eq('id', 1)
  if (off) {
    await telegram(`🔴 Jholzo OTP band ho gaya (SMS nahi ja raha: ${reason}). Customers ab bina OTP order kar sakte hain.\n${provider()} balance check / recharge karo, phir Admin → Settings me "Phone OTP" wapas ON karo.`)
  }
  return off
}


// WhatsApp OTP (update 101) ---------------------------------------------------------------------------------
const waOtpReady = () => !!Deno.env.get('WA_OTP_TEMPLATE') && !!Deno.env.get('WA_TOKEN') && !!Deno.env.get('WA_PHONE_ID')

async function sha256(text: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Sends the code with the WhatsApp authentication template (body {{1}} = code, "Copy code" button = code). */
async function sendWhatsAppCode(phone: string, code: string): Promise<{ ok: boolean; why: string }> {
  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${Deno.env.get('WA_PHONE_ID')}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${Deno.env.get('WA_TOKEN')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: `91${phone}`,
        type: 'template',
        template: {
          name: Deno.env.get('WA_OTP_TEMPLATE'),
          language: { code: Deno.env.get('WA_OTP_LANG') || 'en' },
          components: [
            { type: 'body', parameters: [{ type: 'text', text: code }] },
            { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
          ],
        },
      }),
    })
    if (res.ok) return { ok: true, why: '' }
    return { ok: false, why: (await res.text()).slice(0, 300) }
  } catch (e) {
    return { ok: false, why: e instanceof Error ? e.message : String(e) }
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const { action, phone, code, channel } = await req.json()
    if (!/^[6-9][0-9]{9}$/.test(String(phone ?? ''))) return json({ error: 'Enter a valid 10-digit mobile number.' }, 400)

    const url = Deno.env.get('SUPABASE_URL')!
    const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    })
    const { data: auth } = await caller.auth.getUser()
    if (!auth.user) return json({ error: 'Please reload the page and try again.' }, 401)
    const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const userId = auth.user.id

    if (action === 'send') {
      const since = new Date(Date.now() - 60 * 60_000).toISOString()
      const [{ count: byUser }, { count: byPhone }] = await Promise.all([
        db.from('otp_requests').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', since),
        db.from('otp_requests').select('id', { count: 'exact', head: true }).eq('phone', phone).gte('created_at', since),
      ])
      if ((byUser ?? 0) >= MAX_PER_HOUR || (byPhone ?? 0) >= MAX_PER_HOUR) {
        return json({ error: 'Too many OTPs. Please try again after some time, or call us.' }, 429)
      }
      if (isReview(phone)) {
        await db.from('otp_requests').insert({ user_id: userId, phone, verification_id: 'review' })
        return json({ sent: true, timeout: 30 })
      }
      // OTP switched itself off earlier (service down): let the customer through without an SMS.
      const { data: store } = await db.from('store_settings').select('otp_required').eq('id', 1).maybeSingle()
      if (store && !store.otp_required) return json({ skip: true })
      if (channel === 'whatsapp') {
        if (!waOtpReady()) return json({ error: 'WhatsApp code is not available right now. Please use SMS.' }, 400)
        const otp = String(crypto.getRandomValues(new Uint32Array(1))[0] % 10000).padStart(4, '0')
        const sent = await sendWhatsAppCode(phone, otp)
        if (!sent.ok) {
          console.error('WhatsApp OTP failed:', sent.why)
          return json({ error: 'Could not send the code on WhatsApp. Please use SMS.' }, 502)
        }
        await db.from('otp_requests').insert({ user_id: userId, phone, channel: 'whatsapp', verification_id: `wa:${await sha256(`${otp}|${phone}|${userId}`)}` })
        return json({ sent: true, channel: 'whatsapp', timeout: 30, whatsapp: true })
      }
      let body: Record<string, any> = {}
      let verificationId: unknown
      try {
        if (useMsg91()) {
          body = await msg91('widget/sendOtp', { identifier: `91${phone}` })
          if (body?.type === 'success') verificationId = body.reqId ?? body.message
        } else {
          const q = new URLSearchParams({ countryCode: '91', flowType: 'SMS', mobileNumber: phone, otpLength: '4' })
          const res = await fetch(`${API}/verification/v3/send?${q}`, { method: 'POST', headers: { authToken: await authToken() } })
          body = await res.json().catch(() => ({}))
          verificationId = body?.data?.verificationId
        }
      } catch (err) {
        body = { message: err instanceof Error ? err.message : String(err) }
      }
      if (!verificationId) {
        console.error(`OTP send failed (${provider()}):`, JSON.stringify(body).slice(0, 500)) // shows in Supabase → Functions → phone-otp → Logs
        if (await sendFailed(db, String(body?.message ?? body?.responseCode ?? 'no reply'), phone, userId)) return json({ skip: true })
        return json({ error: 'Could not send the OTP. Please try again.' }, 502)
      }
      await db.from('otp_requests').insert({ user_id: userId, phone, verification_id: String(verificationId) })
      await creditUsed(db)
      return json({ sent: true, timeout: Number(body?.data?.timeout) || (useMsg91() ? 30 : 60), whatsapp: waOtpReady() })
    }

    if (action === 'verify') {
      if (!/^[0-9]{4,8}$/.test(String(code ?? ''))) return json({ error: 'Enter the OTP from the SMS.' }, 400)
      const { data: last } = await db.from('otp_requests').select('*')
        .eq('user_id', userId).eq('phone', phone).gte('created_at', new Date(Date.now() - 15 * 60_000).toISOString())
        .neq('verification_id', 'failed')
        .order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (!last) return json({ error: 'The OTP has expired. Please send a new one.' }, 400)
      // Our own WhatsApp code (update 101): 10 minutes, 5 tries, used once.
      if (String(last.verification_id).startsWith('wa:')) {
        if (Date.now() - new Date(last.created_at).getTime() > 10 * 60_000) return json({ error: 'The OTP has expired. Please send a new one.' }, 400)
        if ((last.tries ?? 0) >= 5) return json({ error: 'Too many wrong tries. Please send a new code.' }, 400)
        const good = last.verification_id === `wa:${await sha256(`${String(code)}|${phone}|${userId}`)}`
        if (!good) {
          await db.from('otp_requests').update({ tries: (last.tries ?? 0) + 1 }).eq('id', last.id)
          return json({ verified: false, error: 'Wrong OTP. Please check and try again.' }, 400)
        }
        await db.from('otp_requests').update({ verification_id: 'used', tries: 99 }).eq('id', last.id)
        await db.from('verified_phones').upsert({ user_id: userId, phone, verified_at: new Date().toISOString() })
        return json({ verified: true })
      }
      if (last.verification_id === 'used') return json({ error: 'This code was used already. Please send a new one.' }, 400)
      if (last.verification_id === 'review' && isReview(phone)) {
        if (!reviewCodeOk(code)) return json({ verified: false, error: 'Wrong OTP. Please check and try again.' }, 400)
        await db.from('verified_phones').upsert({ user_id: userId, phone, verified_at: new Date().toISOString() })
        return json({ verified: true })
      }
      if (useMsg91()) {
        const body = await msg91('widget/verifyOtp', { reqId: last.verification_id, otp: String(code) })
        const accessToken = body?.['access-token'] ?? body?.message
        if (body?.type === 'success' && accessToken && await msg91TokenOk(String(accessToken))) {
          await db.from('verified_phones').upsert({ user_id: userId, phone, verified_at: new Date().toISOString() })
          return json({ verified: true })
        }
        const why = String(body?.message ?? '')
        console.error('OTP verify failed (MSG91):', JSON.stringify(body).slice(0, 300))
        const error = /expire/i.test(why) ? 'The OTP has expired. Please send a new one.'
          : /match|invalid|incorrect|wrong/i.test(why) ? 'Wrong OTP. Please check and try again.'
          : 'Could not verify the OTP. Please try again.'
        return json({ verified: false, error }, 400)
      }
      const q = new URLSearchParams({ verificationId: last.verification_id, code: String(code) })
      const res = await fetch(`${API}/verification/v3/validateOtp?${q}`, { headers: { authToken: await authToken() } })
      const body = await res.json().catch(() => ({}))
      const status = body?.data?.verificationStatus
      const rc = Number(body?.responseCode ?? body?.data?.responseCode)
      if (status === 'VERIFICATION_COMPLETED' || rc === 703) {
        await db.from('verified_phones').upsert({ user_id: userId, phone, verified_at: new Date().toISOString() })
        return json({ verified: true })
      }
      const error = rc === 702 ? 'Wrong OTP. Please check and try again.' : rc === 705 ? 'The OTP has expired. Please send a new one.' : 'Could not verify the OTP. Please try again.'
      return json({ verified: false, error }, 400)
    }

    // Restaurant app (update 115): after 'verify', this number's restaurant login gets a password login of its own,
    // so the Jholzo Partner app can keep ringing for it. The page signs in with the reply; nothing else keeps it.
    if (action === 'restaurant_login') {
      const { data: login } = await db.from('restaurant_logins').select('id, restaurant_id, name, user_id, active')
        .eq('phone', phone).eq('active', true).maybeSingle()
      if (!login) return json({ error: 'This number is not a restaurant login. Please call Jholzo.' }, 400)
      const { data: store } = await db.from('store_settings').select('name, otp_required').eq('id', 1).maybeSingle()
      const testNoOtp = store?.name === 'Jholzo TEST' && store?.otp_required === false // staging only: no SMS there
      if (!testNoOtp) {
        const { data: fresh } = await db.from('verified_phones').select('verified_at')
          .eq('user_id', userId).eq('phone', phone).gte('verified_at', new Date(Date.now() - 5 * 60_000).toISOString()).maybeSingle()
        if (!fresh) return json({ error: 'Verify the OTP first.' }, 400)
      }
      const email = `r${phone}@restaurants.jholzo.com`
      const bytes = crypto.getRandomValues(new Uint8Array(24))
      const password = btoa(String.fromCharCode(...bytes)).replace(/[^A-Za-z0-9]/g, '') + 'Aa1'
      let uid = ''
      const { data: found } = await db.rpc('restaurant_user_by_email', { p_email: email })
      if (found) {
        const { error } = await db.auth.admin.updateUserById(String(found), { password, email_confirm: true })
        if (error) throw error
        uid = String(found)
      } else {
        const { data: made, error } = await db.auth.admin.createUser({
          email, password, email_confirm: true, user_metadata: { name: login.name || 'Restaurant', restaurant: true },
        })
        if (error || !made.user) throw error ?? new Error('Could not make the login.')
        uid = made.user.id
      }
      await db.from('restaurant_logins').update({ user_id: uid, last_seen: new Date().toISOString() }).eq('id', login.id)
      // The same OTP can't be used again.
      await db.from('verified_phones').update({ verified_at: new Date(Date.now() - 86_400_000).toISOString() })
        .eq('user_id', userId).eq('phone', phone)
      return json({ email, password })
    }

    // Restaurant app, new restaurants (update 118): an OTP-verified number that is not a restaurant login yet gets a
    // login of its own (same kind as above) that can only fill its application. Approving the application in Admin
    // turns that same login into the restaurant's login.
    if (action === 'restaurant_apply_login') {
      const { data: login } = await db.from('restaurant_logins').select('id').eq('phone', phone).eq('active', true).maybeSingle()
      if (login) return json({ error: 'This number is already a Jholzo restaurant login. Tap "Log in" instead.' }, 400)
      const { data: store } = await db.from('store_settings').select('name, otp_required').eq('id', 1).maybeSingle()
      const testNoOtp = store?.name === 'Jholzo TEST' && store?.otp_required === false // staging only: no SMS there
      if (!testNoOtp) {
        const { data: fresh } = await db.from('verified_phones').select('verified_at')
          .eq('user_id', userId).eq('phone', phone).gte('verified_at', new Date(Date.now() - 5 * 60_000).toISOString()).maybeSingle()
        if (!fresh) return json({ error: 'Verify the OTP first.' }, 400)
      }
      const email = `r${phone}@restaurants.jholzo.com`
      const bytes = crypto.getRandomValues(new Uint8Array(24))
      const password = btoa(String.fromCharCode(...bytes)).replace(/[^A-Za-z0-9]/g, '') + 'Aa1'
      let uid = ''
      const { data: found } = await db.rpc('restaurant_user_by_email', { p_email: email })
      if (found) {
        const { error } = await db.auth.admin.updateUserById(String(found), { password, email_confirm: true })
        if (error) throw error
        uid = String(found)
      } else {
        const { data: made, error } = await db.auth.admin.createUser({
          email, password, email_confirm: true, user_metadata: { name: 'New restaurant', restaurant: true },
        })
        if (error || !made.user) throw error ?? new Error('Could not make the login.')
        uid = made.user.id
      }
      const { error: startError } = await db.rpc('restaurant_application_start', { p_phone: phone, p_user: uid })
      if (startError) return json({ error: /does not exist|Could not find/i.test(startError.message) ? 'Joining from the app is not open yet. Please call Jholzo.' : startError.message }, 400)
      await db.from('verified_phones').update({ verified_at: new Date(Date.now() - 86_400_000).toISOString() })
        .eq('user_id', userId).eq('phone', phone)
      return json({ email, password })
    }

    // Jholzo Partner iPhone app (update 119). rider_login: the number of an active rider (also old riders, who log in
    // with email + password elsewhere) is signed in to that same login; its password is never changed. A number that
    // only has a sign-up is signed in to the sign-up. rider_apply_login: a new number gets a login that can only fill
    // its own sign-up. Both answer with a session (access + refresh token), made through a one-time magic link.
    if (action === 'rider_login' || action === 'rider_apply_login') {
      const { data: store } = await db.from('store_settings').select('name, otp_required').eq('id', 1).maybeSingle()
      const testNoOtp = store?.name === 'Jholzo TEST' && store?.otp_required === false // staging only: no SMS there
      if (!testNoOtp) {
        const { data: fresh } = await db.from('verified_phones').select('verified_at')
          .eq('user_id', userId).eq('phone', phone).gte('verified_at', new Date(Date.now() - 5 * 60_000).toISOString()).maybeSingle()
        if (!fresh) return json({ error: 'Verify the OTP first.' }, 400)
      }
      const { data: riderUser } = await db.rpc('rider_user_by_phone', { p_phone: phone })
      let uid = riderUser ? String(riderUser) : ''
      let applying = false
      if (action === 'rider_apply_login' && uid) return json({ error: 'This number is already a Jholzo rider. Go back and tap Log in.' }, 400)
      if (!uid) {
        const { data: app } = await db.from('rider_applications').select('user_id').eq('phone', phone).maybeSingle()
        if (!app && action === 'rider_login') return json({ error: 'This number is not a Jholzo rider yet. Go back and tap "Become a Jholzo rider".' }, 400)
        const email = `p${phone}@riders.jholzo.com`
        const { data: found } = await db.rpc('restaurant_user_by_email', { p_email: email })
        if (found) uid = String(found)
        else {
          const { data: made, error } = await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { name: 'New rider', rider: true } })
          if (error || !made.user) throw error ?? new Error('Could not make the login.')
          uid = made.user.id
        }
        const { error: startError } = await db.rpc('rider_application_start', { p_phone: phone, p_user: uid })
        if (startError) return json({ error: /does not exist|Could not find/i.test(startError.message) ? 'Rider sign-up is not open yet. Please call Jholzo.' : startError.message }, 400)
        applying = true
      }
      const { data: u, error: ue } = await db.auth.admin.getUserById(uid)
      if (ue || !u.user?.email) return json({ error: 'This rider login has no email. Please call Jholzo.' }, 400)
      const { data: link, error: le } = await db.auth.admin.generateLink({ type: 'magiclink', email: u.user.email })
      if (le || !link?.properties?.hashed_token) throw le ?? new Error('Could not log in.')
      const res = await fetch(`${url}/auth/v1/verify`, {
        method: 'POST',
        headers: { apikey: Deno.env.get('SUPABASE_ANON_KEY')!, 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'magiclink', token_hash: link.properties.hashed_token }),
      })
      const session = await res.json()
      if (!res.ok || !session?.access_token) return json({ error: 'Could not log in. Please try again.' }, 400)
      await db.from('verified_phones').update({ verified_at: new Date(Date.now() - 86_400_000).toISOString() })
        .eq('user_id', userId).eq('phone', phone)
      return json({ session, applying })
    }

    return json({ error: 'Unknown action.' }, 400)
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 500)
  }
})
