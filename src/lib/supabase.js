import { createClient } from '@supabase/supabase-js'
import { quickFetch } from './quickFetch.js'

// Keys come from the .env file (never pushed to GitHub). See .env.example.
const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

// A Viewer login (update 094) runs every request read-only; the database's "cannot execute UPDATE in a read-only
// transaction" becomes a plain sentence wherever a page shows the error.
const VIEW_ONLY = 'Only the owner can change this.'
async function viewOnlyFetch(input, init) {
  const res = await quickFetch(input, init)
  if (res.ok || res.status < 400) return res
  try {
    const text = await res.clone().text()
    if (!/read-only transaction/i.test(text)) return res
    const body = JSON.parse(text)
    return new Response(JSON.stringify({ ...body, message: VIEW_ONLY, details: null, hint: null }), { status: res.status, statusText: res.statusText, headers: res.headers })
  } catch {
    return res
  }
}

// null until the Supabase project is connected (build step 1).
export const supabase = url && anonKey ? createClient(url, anonKey, { global: { fetch: viewOnlyFetch } }) : null

// The same public values, for the few calls made without the client (lib/partnerApp.js).
export const SUPABASE_URL = url
export const SUPABASE_ANON_KEY = anonKey
