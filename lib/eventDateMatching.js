// Keep date matching independent of the server's local timezone.
// A source's venue-local calendar date takes precedence over UTC timestamps.
export function venueDay(entry) {
  if (entry.presentation?.localDate) return entry.presentation.localDate
  if (!entry.date) return null
  const date = new Date(entry.date)
  if (Number.isNaN(date.getTime())) return null
  const zone = entry.presentation?.timeZone
  if (zone && entry.presentation?.absoluteTime) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'
      }).formatToParts(date)
      const part = name => parts.find(p => p.type === name)?.value
      return `${part('year')}-${part('month')}-${part('day')}`
    } catch { /* Invalid legacy zone; fall back to UTC. */ }
  }
  return date.toISOString().slice(0, 10)
}

export function findMatchingEventDate(dates, incoming) {
  const incomingDay = venueDay(incoming)
  const incomingUrls = new Set((incoming.urls || []).map(u => u.url).filter(Boolean))
  const candidates = (dates || []).filter(existing => {
    const existingDay = venueDay(existing)
    const oldExplicit = !!existing.presentation?.localDate
    const newExplicit = !!incoming.presentation?.localDate
    // A UTC calendar day is not a trustworthy venue day for a legacy record.
    // Mixed metadata can only match if the legacy record has an absolute
    // timestamp and a real venue timezone from which to derive its local day.
    if (oldExplicit !== newExplicit) {
      const legacy = oldExplicit ? incoming : existing
      if (!legacy.presentation?.absoluteTime || !legacy.presentation?.timeZone) return false
    }
    if (!existingDay || existingDay !== incomingDay) return false
    const sameUrl = (existing.urls || []).some(u => incomingUrls.has(u.url))
    const distance = Math.abs(new Date(existing.date) - new Date(incoming.date))
    // When both sides have explicit venue dates, same-day cross-provider
    // matches remain valid. For legacy data, require the same ticket URL
    // and a short time window to avoid merging separate performances.
    if (oldExplicit && newExplicit) return true
    return sameUrl && Number.isFinite(distance) && distance <= 12 * 60 * 60 * 1000
  })
  // Prefer a URL match over a generic same-day match, then nearest instant.
  return candidates.sort((a, b) => {
    const urlMatch = d => (d.urls || []).some(u => incomingUrls.has(u.url)) ? 0 : 1
    return urlMatch(a) - urlMatch(b) ||
      Math.abs(new Date(a.date) - new Date(incoming.date)) -
      Math.abs(new Date(b.date) - new Date(incoming.date))
  })[0]
}
