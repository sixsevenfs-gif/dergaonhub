// WhatsApp broadcasts from Admin → App → WhatsApp (update 092): one approved template to many numbers.
// Owner only (checked with the caller's login). Two actions:
//   { action: 'test', template, lang, header_image, name_param, params, phone, name }  → one message to one number
//   { action: 'run', campaign_id }  → sends the next numbers of a broadcast (up to 40 per call); the admin page calls
//                                     again until nothing is left, so no call runs for long.
// Uses the same WA_TOKEN and WA_PHONE_ID secrets as notify-whatsapp.
//
// Deploy:  npx supabase functions deploy wa-broadcast --use-api --project-ref <your project ref>
import { createClient } from 'npm:@supabase/supabase-js@2.75.0'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

type Msg = { template: string; lang: string; header_image: string; name_param: boolean; params: string[] }

// One template message. Returns the WhatsApp message id, or throws with WhatsApp's reason.
async function send(m: Msg, phone: string, name: string) {
  const first = String(name || '').trim().split(/\s+/)[0] || 'there'
  const body = [...(m.name_param ? [first] : []), ...(m.params ?? []).map(String)]
  const components: unknown[] = []
  if (m.header_image) components.push({ type: 'header', parameters: [{ type: 'image', image: { link: m.header_image } }] })
  if (body.length) components.push({ type: 'body', parameters: body.map((text) => ({ type: 'text', text })) })
  const res = await fetch(`https://graph.facebook.com/v21.0/${Deno.env.get('WA_PHONE_ID')}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${Deno.env.get('WA_TOKEN')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: `91${phone}`,
      type: 'template',
      template: { name: m.template, language: { code: m.lang || 'en' }, ...(components.length ? { components } : {}) },
    }),
  })
  const out = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(out?.error?.error_data?.details || out?.error?.message || `WhatsApp error ${res.status}`)
  return String(out?.messages?.[0]?.id ?? '')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    })
    const { data: isAdmin } = await caller.rpc('is_admin')
    if (isAdmin !== true) return json({ error: 'Only the owner can send broadcasts.' }, 403)
    const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const input = await req.json()

    if (input.action === 'test') {
      const phone = String(input.phone ?? '').replace(/\D/g, '').slice(-10)
      if (!/^[6-9][0-9]{9}$/.test(phone)) return json({ error: 'Enter a 10-digit mobile number.' }, 400)
      if (!/^[a-z0-9_]+$/.test(String(input.template ?? ''))) return json({ error: 'Write the template name as in WhatsApp Manager.' }, 400)
      try {
        const id = await send({
          template: input.template, lang: input.lang || 'en', header_image: String(input.header_image ?? ''),
          name_param: input.name_param !== false, params: Array.isArray(input.params) ? input.params : [],
        }, phone, String(input.name ?? 'Jholzo'))
        return json({ sent: true, id })
      } catch (e) {
        return json({ sent: false, error: e instanceof Error ? e.message : String(e) })
      }
    }

    if (input.action === 'run') {
      const { data: c } = await db.from('wa_campaigns').select('*').eq('id', input.campaign_id).maybeSingle()
      if (!c) return json({ error: 'Broadcast not found.' }, 404)
      const { data: rows, error } = await db.rpc('wa_claim_sends', { p_campaign: c.id, p_limit: 40 })
      if (error) return json({ error: error.message }, 500)
      const m: Msg = { template: c.template, lang: c.lang, header_image: c.header_image, name_param: c.name_param, params: c.params ?? [] }
      for (const r of rows ?? []) {
        try {
          const id = await send(m, r.phone, r.name)
          await db.from('wa_sends').update({ status: 'sent', message_id: id, error: '', at: new Date().toISOString() })
            .eq('campaign_id', c.id).eq('phone', r.phone)
        } catch (e) {
          await db.from('wa_sends').update({ status: 'failed', error: (e instanceof Error ? e.message : String(e)).slice(0, 300), at: new Date().toISOString() })
            .eq('campaign_id', c.id).eq('phone', r.phone)
        }
        await new Promise((ok) => setTimeout(ok, 60))   // gentle on WhatsApp's per-second limit
      }
      const { data: tally } = await db.rpc('wa_campaign_tally', { p_campaign: c.id })
      return json(tally ?? {})
    }

    return json({ error: 'Unknown action.' }, 400)
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 500)
  }
})
