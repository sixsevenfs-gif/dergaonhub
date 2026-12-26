// Requests that never leave a page waiting for nothing. A phone that slept, or moved from Wi-Fi to mobile data, keeps a
// dead connection: the first request on it hangs, and a button seems not to work until it is tapped again.
//  * Reading (GET): given up after 8 seconds and asked again by itself, up to 3 times.
//  * Saving: never sent twice here. In the phone panel (/manage) it is given up after 20 seconds, so the page can say so
//    or try again (pages/manage/bits.jsx decides which ones are safe to repeat). Elsewhere it waits as before.
// Files (photos) are left alone: they may take long on a slow network.
let panel = false
export const setPanelRequests = (on) => { panel = !!on }

export const SLOW = 'The internet is slow.'
/** No answer came: no internet, a dropped connection or our own time limit. */
export const noAnswer = (e) => /failed to fetch|load failed|networkerror|network request failed|internet|aborted|timed? ?out/i.test(String(e?.message ?? e))

async function limited(input, init, ms) {
  const stop = new AbortController()
  const outer = init?.signal
  const pass = () => stop.abort(outer.reason)
  if (outer?.aborted) pass()
  outer?.addEventListener('abort', pass, { once: true })
  let late = false
  const t = setTimeout(() => { late = true; stop.abort() }, ms)
  try {
    return await fetch(input, { ...init, signal: stop.signal })
  } catch (e) {
    if (late) throw new TypeError(SLOW)
    throw e
  } finally {
    clearTimeout(t)
    outer?.removeEventListener('abort', pass)
  }
}

export async function quickFetch(input, init) {
  const url = typeof input === 'string' ? input : input?.url ?? String(input)
  if (!url.includes('/rest/v1/')) return fetch(input, init)
  const method = (init?.method ?? 'GET').toUpperCase()
  if (method !== 'GET' && method !== 'HEAD') return panel ? limited(input, init, 20_000) : fetch(input, init)
  for (const ms of [8000, 12_000]) {
    try {
      return await limited(input, init, ms)
    } catch (e) {
      if (init?.signal?.aborted || (typeof navigator !== 'undefined' && navigator.onLine === false)) throw e
    }
  }
  return limited(input, init, 25_000)
}
