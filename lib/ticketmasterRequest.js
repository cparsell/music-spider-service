import { sleep } from './common.js'

const MAX_WAIT_MS = 60_000
const REQUEST_INTERVAL_MS = 250 // below Discovery's documented 5 requests/second

function requestError(message, stopRun = false) {
  return Object.assign(new Error(message), { stopRun })
}

// One queue covers attraction lookups, event pages and retries. Pacing only
// between search groups misses pages and can exceed the provider's limit.
export function createTicketmasterRequester({
  fetchImpl = (...args) => fetch(...args),
  wait = sleep,
  now = Date.now
} = {}) {
  let queue = Promise.resolve()
  let nextRequestAt = 0

  const request = async (endpoint, params) => {
    for (let attempt = 0; attempt <= 2; attempt++) {
      const delay = Math.max(0, nextRequestAt - now())
      if (delay > MAX_WAIT_MS) {
        throw requestError('Ticketmaster quota cooldown is active; try again later.', true)
      }
      if (delay) await wait(delay)
      nextRequestAt = now() + REQUEST_INTERVAL_MS
      let response
      try {
        response = await fetchImpl(`${endpoint}?${params.toString()}`, {
          signal: AbortSignal.timeout(30_000)
        })
      } catch {
        // Fetch errors can include the full URL (and its API key).
        throw requestError('Ticketmaster network request failed or timed out.')
      }

      if (response.status === 429) {
        const retryAfter = response.headers.get('Retry-After')
        const reset = Number(response.headers.get('Rate-Limit-Reset'))
        const retryMs = retryAfter == null ? 0 : /^\d+(\.\d+)?$/.test(retryAfter)
          ? Number(retryAfter) * 1000
          : Date.parse(retryAfter) - now()
        // Ticketmaster documents Rate-Limit-Reset as an epoch in milliseconds.
        const resetMs = Number.isFinite(reset) ? reset - now() : 0
        const backoff = Math.max(1000 * 2 ** attempt, retryMs || 0, resetMs)
        nextRequestAt = Math.max(nextRequestAt, now() + backoff)
        console.warn(`[Ticketmaster] HTTP 429; retry in ${Math.ceil(backoff / 1000)}s`)
        if (attempt === 2 || backoff > MAX_WAIT_MS) {
          throw requestError('Ticketmaster rate limit reached; search stopped. Try again later.', true)
        }
        continue
      }
      if (!response.ok) {
        // Provider error bodies may echo request parameters; log status only.
        throw requestError(`Ticketmaster request failed (HTTP ${response.status}).`,
          response.status === 401 || response.status === 403)
      }
      let body
      try {
        body = await response.json()
      } catch {
        throw requestError('Ticketmaster returned an invalid JSON response.')
      }
      if (response.headers.get('Rate-Limit-Available') === '0') {
        const reset = Number(response.headers.get('Rate-Limit-Reset'))
        nextRequestAt = Math.max(nextRequestAt,
          Number.isFinite(reset) && reset > now() ? reset : now() + MAX_WAIT_MS + 1000)
      }
      return body
    }
  }

  return (endpoint, params) => {
    const result = queue.then(() => request(endpoint, params))
    queue = result.catch(() => {})
    return result
  }
}

export const requestTicketmaster = createTicketmasterRequester()
