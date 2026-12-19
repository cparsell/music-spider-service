// Used by the combobox and exercised without a browser. Cleanup both aborts
// transport and discards late results from transports that ignore AbortSignal.
export function scheduleArtistLookup(query, onResult, {
  fetchImpl = (...args) => fetch(...args), setTimer = setTimeout, clearTimer = clearTimeout
} = {}) {
  const term = query.trim()
  if (term.length < 2 || term.length > 120) return () => {}
  const controller = new AbortController()
  let stale = false
  const timer = setTimer(async () => {
    try {
      const res = await fetchImpl(`/api/artists/search?q=${encodeURIComponent(term)}`, { signal: controller.signal })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Artist search failed')
      if (!stale) onResult({ ...data, query: term })
    } catch (err) {
      if (!stale && err.name !== 'AbortError') onResult({ query: term, candidates: [], error: err.message })
    }
  }, 350)
  return () => { stale = true; clearTimer(timer); controller.abort() }
}
