import { readJsonFile, writeJsonFile, withLock } from './jsonStore.js'
import { requestTicketmaster } from './ticketmasterRequest.js'
import { normalizeArtistName, rankArtistCandidates } from './artistIdentityNames.js'

const BASE = 'https://app.ticketmaster.com/discovery/v2/attractions'
const CACHE = 'artist-discovery-cache.json'
const DAY = 24 * 60 * 60 * 1000
const inFlight = new Map()

function safeUrl(value) {
  try { return new URL(value).protocol === 'https:' ? value : '' } catch { return '' }
}

export function attractionCandidate(item) {
  const classifications = (item.classifications || []).flatMap(c =>
    [c.segment?.name, c.genre?.name, c.subGenre?.name, c.type?.name]
  ).filter(n => n && n !== 'Undefined' && n !== 'Undefined Type')
  const images = [...(item.images || [])].sort((a, b) => (b.width || 0) - (a.width || 0))
  return {
    id: item.id, name: item.name, provider: 'ticketmaster',
    image: safeUrl(images[0]?.url), classification: [...new Set(classifications)],
    url: safeUrl(item.url), upcomingEvents: item.upcomingEvents?._total ?? null
  }
}

async function cached(key, refresh, load) {
  if (inFlight.has(key)) return inFlight.get(key)
  if (inFlight.size >= 12) throw new Error('Artist discovery is busy. Please try again shortly.')
  const task = (async () => {
    const cache = await readJsonFile(CACHE, {})
    if (!refresh && cache[key]?.expiresAt > Date.now()) return { ...cache[key].value, cached: true }
    const value = await load()
    await withLock(CACHE, async () => {
      const latest = await readJsonFile(CACHE, {})
      latest[key] = { value, expiresAt: Date.now() + (value.candidates?.length === 0 ? DAY : 7 * DAY) }
      const retained = Object.entries(latest).filter(([, v]) => v.expiresAt > Date.now())
        .sort((a, b) => b[1].expiresAt - a[1].expiresAt).slice(0, 1000)
      await writeJsonFile(CACHE, Object.fromEntries(retained))
    })
    return { ...value, cached: false }
  })()
  inFlight.set(key, task)
  try { return await task } finally { inFlight.delete(key) }
}

export async function searchTicketmasterArtists(query, apiKey, { refresh = false } = {}) {
  const name = String(query || '').trim()
  if (name.length < 2 || name.length > 120) throw new Error('Enter between 2 and 120 characters')
  if (!apiKey) throw new Error('Configure a Ticketmaster API key in Settings to search artists')
  return cached(`search:${normalizeArtistName(name)}`, refresh, async () => {
    // At most two pages, never silently auto-confirm a truncated candidate set.
    const candidates = new Map()
    let totalPages = 1
    for (let page = 0; page < Math.min(totalPages, 2); page++) {
      const params = new URLSearchParams({ apikey: apiKey, keyword: name, locale: '*', size: '20', page: String(page), includeSpellcheck: 'yes' })
      const body = await requestTicketmaster(`${BASE}.json`, params)
      totalPages = body.page?.totalPages || 1
      for (const item of body._embedded?.attractions || []) {
        if (item.id && item.name) candidates.set(item.id, attractionCandidate(item))
      }
    }
    return { candidates: rankArtistCandidates(name, [...candidates.values()]), incomplete: totalPages > 2 }
  })
}

export async function getTicketmasterArtist(id, apiKey, { refresh = false } = {}) {
  if (!/^[\w-]{1,100}$/.test(id || '')) throw new Error('Invalid artist selection')
  if (!apiKey) throw new Error('Configure a Ticketmaster API key in Settings to select artists')
  const result = await cached(`detail:${id}`, refresh, async () => {
    const body = await requestTicketmaster(`${BASE}/${encodeURIComponent(id)}.json`, new URLSearchParams({ apikey: apiKey, locale: '*' }))
    if (body.id !== id || !body.name) throw new Error('The selected artist is no longer available')
    return { candidate: attractionCandidate(body) }
  })
  return result.candidate
}
