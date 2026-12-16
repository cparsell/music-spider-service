import { randomUUID } from 'node:crypto'
import { readJsonFile, writeJsonFile, withLock } from './jsonStore.js'
import { sanitizeArtistName } from './artistNames.js'
import { normalizeArtistName, isTributeName } from './artistIdentityNames.js'
import { searchTicketmasterArtists, getTicketmasterArtist } from './ticketmasterArtists.js'

const FILE = 'artist-identities.json'
const DAY = 86400000
const empty = () => ({ version: 1, artists: [] })

async function readStore() {
  const store = await readJsonFile(FILE, empty())
  if (store.version !== 1 || !Array.isArray(store.artists)) throw new Error('Unsupported artist identity file; original lists are unchanged')
  return store
}

export const identityNames = artist => [...new Set([artist.originalName, artist.name, ...artist.aliases])]
export const identityForName = (artists, name) => {
  const key = normalizeArtistName(name)
  const matches = artists.filter(a => identityNames(a).some(n => normalizeArtistName(n) === key))
  return matches.length === 1 ? matches[0] : null
}

// Name-only callers cannot choose between homonyms. Search only their known
// provider IDs and suppress name fallback until a specific record is resolved.
export function searchIdentityForName(artists, name) {
  const found = identityForName(artists, name)
  if (found) return found
  const key = normalizeArtistName(name)
  const matches = artists.filter(a => identityNames(a).some(n => normalizeArtistName(n) === key))
  if (!matches.length) return null
  return { originalName: name, name, aliases: [], status: 'needs_review',
    providerIds: { ticketmaster: [...new Set(matches.flatMap(a => a.providerIds.ticketmaster || []))] } }
}

export async function getArtistIdentities() { return (await readStore()).artists }

// Additive, idempotent migration. Never edits the original lists/cache/history.
// Imported provider IDs stay attached to their source record; name coincidence
// alone cannot merge two distinct Spotify identities.
export async function registerArtists(records, source = 'manual') {
  return withLock(FILE, async () => {
    const store = await readStore()
    let changed = false
    for (const value of records) {
      const record = typeof value === 'string' ? { artist: value } : value
      const name = sanitizeArtistName(record.artist)
      if (!name) continue
      const spotify = record.providerIds?.spotify || []
      let existing = identityForName(store.artists, name)
      if (spotify.length && existing?.providerIds.spotify?.length && !spotify.some(id => existing.providerIds.spotify.includes(id))) existing = null
      // Re-importing two same-name artists uses their source identifier.
      if (spotify.length) existing = store.artists.find(a => spotify.some(id => a.providerIds.spotify?.includes(id))) || existing
      if (!existing && !spotify.length && store.artists.some(a => identityNames(a).some(n => normalizeArtistName(n) === normalizeArtistName(name)))) continue
      if (!existing) {
        existing = { id: randomUUID(), originalName: name, name, aliases: [], providerIds: {}, sources: [], status: 'unresolved', candidates: [], updatedAt: new Date().toISOString() }
        store.artists.push(existing)
        changed = true
      }
      if (!existing.sources.includes(source)) { existing.sources.push(source); changed = true }
      if (!identityNames(existing).includes(name)) { existing.aliases.push(name); changed = true }
      if (spotify.some(id => !existing.providerIds.spotify?.includes(id))) {
        existing.providerIds.spotify = [...new Set([...(existing.providerIds.spotify || []), ...spotify])]
        changed = true
      }
      if (!existing.image && record.image) { existing.image = record.image; changed = true }
    }
    if (changed) await writeJsonFile(FILE, store)
    return store.artists
  })
}

async function mutate(id, update) {
  return withLock(FILE, async () => {
    const store = await readStore()
    const artist = store.artists.find(a => a.id === id)
    if (!artist) throw new Error('Artist not found')
    await update(artist, store.artists)
    artist.revision = (artist.revision || 0) + 1
    artist.updatedAt = new Date().toISOString()
    await writeJsonFile(FILE, store)
    return artist
  })
}

function applyCandidate(artist, candidate, status) {
  if (!identityNames(artist).includes(candidate.name)) artist.aliases.push(candidate.name)
  artist.name = candidate.name
  artist.image = candidate.image
  artist.classification = candidate.classification
  artist.providerIds.ticketmaster = [candidate.id]
  artist.status = status
  artist.manualOnly = false
  delete artist.incomplete
  artist.candidates = []
  artist.checkedAt = Date.now()
  artist.retryAt = status === 'verified' ? null : Date.now() + 30 * DAY
}

export async function verifyArtist(id, providerId, apiKey, { additional = false } = {}) {
  // Validate against the provider, never trust client-supplied names/artwork.
  const candidate = await getTicketmasterArtist(providerId, apiKey)
  return mutate(id, (artist, artists) => {
    const other = artists.find(a => a.id !== id && a.providerIds.ticketmaster?.includes(candidate.id))
    if (other) throw new Error(`Already selected for ${other.originalName}. Keep that artist and remove the duplicate, or choose another candidate.`)
    const previous = artist.providerIds.ticketmaster || []
    // Correction replaces IDs and removes the old canonical alias. Original
    // source name remains intact for list/history compatibility.
    if (!additional && artist.name !== artist.originalName) artist.aliases = artist.aliases.filter(n => n !== artist.name)
    applyCandidate(artist, candidate, 'verified')
    if (additional) artist.providerIds.ticketmaster = [...new Set([...previous, candidate.id])]
  })
}

export async function editArtist(id, { alias, manual = false }) {
  return mutate(id, (artist, artists) => {
    if (alias !== undefined) {
      const clean = sanitizeArtistName(alias)
      if (!clean || clean.length > 120) throw new Error('Enter an alias between 1 and 120 characters')
      if (artists.some(a => a.id !== id && identityNames(a).some(n => normalizeArtistName(n) === normalizeArtistName(clean)))) throw new Error('That name already belongs to another artist')
      if (!identityNames(artist).includes(clean)) artist.aliases.push(clean)
    }
    if (manual) {
      delete artist.providerIds.ticketmaster
      artist.name = artist.originalName
      artist.aliases = []
      artist.status = 'unresolved'
      artist.manualOnly = true
      artist.candidates = []
      artist.retryAt = null
      delete artist.image
    }
  })
}

const resolving = new Map()
export async function resolveArtist(id, apiKey, { refresh = false } = {}) {
  if (resolving.has(id)) return resolving.get(id)
  const task = (async () => {
    const artist = (await getArtistIdentities()).find(a => a.id === id)
    if (!artist) throw new Error('Artist not found')
    if (artist.status === 'verified' || (!refresh && (artist.manualOnly || artist.retryAt > Date.now()))) return artist
    const result = await searchTicketmasterArtists(artist.originalName, apiKey, { refresh })
    const exact = result.candidates.filter(c => c.exact && (!isTributeName(c.name) || isTributeName(artist.originalName)))
    return mutate(id, (current, artists) => {
      // Any intervening manual edit wins a racing automatic lookup.
      if (current.status === 'verified' || current.revision !== artist.revision) return
      current.manualOnly = false
      current.checkedAt = Date.now()
      const homonym = artists.some(a => a.id !== id && identityNames(a).some(n => normalizeArtistName(n) === normalizeArtistName(artist.originalName)))
      const selected = exact.length === 1 && !result.incomplete && !homonym ? exact[0] : null
      const duplicate = selected && artists.some(a => a.id !== id && a.providerIds.ticketmaster?.includes(selected.id))
      if (selected && !duplicate) applyCandidate(current, selected, 'automatically_matched')
      else {
        // Expired automatic metadata must not become a lasting manual alias.
        if (current.status === 'automatically_matched') {
          current.aliases = current.aliases.filter(n => n !== current.name)
          current.name = current.originalName
          delete current.image
          delete current.classification
        }
        delete current.providerIds.ticketmaster
        current.status = result.candidates.length ? 'needs_review' : 'unresolved'
        current.candidates = result.candidates.slice(0, 10)
        current.incomplete = result.incomplete
        current.retryAt = Date.now() + (result.candidates.length ? 7 * DAY : DAY)
      }
    })
  })()
  resolving.set(id, task)
  try { return await task } finally { resolving.delete(id) }
}

export async function migrateArtistIdentities() {
  const [manual, cache] = await Promise.all([
    readJsonFile('manual-artists.json', []), readJsonFile('top-artists-cache.json', {})
  ])
  await registerArtists(manual, 'manual')
  for (const entry of Object.values(cache)) await registerArtists(entry.artists || [], 'library')
  return getArtistIdentities()
}
