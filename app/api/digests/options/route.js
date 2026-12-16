import { getUpcomingEvents } from '@/lib/eventsStore.js'
import { getCombinedArtistList } from '@/lib/combinedArtistList.js'
import { getResolvedConfig } from '@/lib/settings.js'
import { getStoredTokens } from '@/lib/googleTokens.js'
import { normalizeCity } from '@/lib/digestFilters.js'

// One entry per key, keeping the first spelling seen, sorted for a picker
function unique(values, keyOf = v => v.toLowerCase()) {
  const seen = new Map()
  for (const value of values) {
    if (value && !seen.has(keyOf(value))) seen.set(keyOf(value), value)
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b))
}

// What the digest form offers as suggestions, plus how email would be sent.
export async function GET() {
  try {
    const [events, listed, config, googleTokens] = await Promise.all([
      getUpcomingEvents(),
      getCombinedArtistList(),
      getResolvedConfig(),
      getStoredTokens()
    ])

    return Response.json({
      artists: unique([...listed, ...events.flatMap(e => e.acts || [])]),
      cities: unique(
        events.map(e => e.city),
        normalizeCity
      ),
      venues: unique(events.map(e => e.venue)),
      emailReady: !!(config.smtpHost || googleTokens),
      recipients: {
        smtp: (config.smtpHost && config.smtpRecipient) || '',
        gmail: config.googleEmailRecipient || ''
      }
    })
  } catch (err) {
    return Response.json({ error: err.message }, { status: 500 })
  }
}
