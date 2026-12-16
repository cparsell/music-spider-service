import { readJsonFile, writeJsonFile, withLock } from './jsonStore.js'
import { sanitizeArtistName, parseArtistNames } from './artistNames.js'
import { normalizeArtistName } from './artistIdentityNames.js'
import { getArtistIdentities, identityForName, identityNames } from './artistIdentities.js'

function createArtistList(filename, defaultList = []) {
  return {
    async getAll() {
      return readJsonFile(filename, defaultList)
    },
    async add(name) {
      const clean = sanitizeArtistName(name)
      if (!clean) throw new Error('Artist name required')
      return withLock(filename, async () => {
        const list = await readJsonFile(filename, defaultList)
        if (!list.some(n => normalizeArtistName(n) === normalizeArtistName(clean))) list.push(clean)
        await writeJsonFile(filename, list)
        return list
      })
    },
    async addMany(names) {
      const clean = parseArtistNames(names || [])
      if (clean.length === 0) throw new Error('Artist name required')
      return withLock(filename, async () => {
        const list = await readJsonFile(filename, defaultList)
        for (const name of clean) {
          if (!list.some(n => normalizeArtistName(n) === normalizeArtistName(name))) list.push(name)
        }
        await writeJsonFile(filename, list)
        return list
      })
    },
    async remove(name) {
      // Matches the name as stored, or its cleaned form, so an entry saved
      // before names were sanitized can still be removed by clicking it.
      const clean = sanitizeArtistName(name)
      return withLock(filename, async () => {
        const list = (await readJsonFile(filename, defaultList)).filter(
          a => normalizeArtistName(a) !== normalizeArtistName(name) && normalizeArtistName(a) !== normalizeArtistName(clean)
        )
        await writeJsonFile(filename, list)
        return list
      })
    },
    async removeMany(names) {
      const nameSet = new Set(
        (names || []).map(normalizeArtistName).filter(Boolean)
      )
      return withLock(filename, async () => {
        const list = (await readJsonFile(filename, defaultList)).filter(
          a => !nameSet.has(normalizeArtistName(a))
        )
        await writeJsonFile(filename, list)
        return list
      })
    }
  }
}

// Artists the user has added by hand, in addition to whatever Tautulli surfaces.
export const manualArtists = createArtistList('manual-artists.json')

// Artists to exclude from searches (e.g. no longer living, so ticket
// searches for them would just be noise). "Various Artists" is seeded by
// default - it's a Tautulli/Plex compilation credit, not a real performer,
// so it's noise for basically every install rather than personal taste.
export const ignoredArtists = createArtistList('ignored-artists.json', [
  'Various Artists'
])

// The two lists are mutually exclusive - an artist shouldn't be able to sit
// on both at once (e.g. "Ignore" no longer removing a "Saved" custom entry
// left it lingering there while still correctly excluded from search, which
// was just a confusing dangling state). These wrap add/addMany to also pull
// the name off the other list.
export async function addManualArtist(name) {
  await ignoredArtists.removeMany(await relatedNames([name]))
  return manualArtists.add(name)
}

export async function addManualArtists(names) {
  await ignoredArtists.removeMany(await relatedNames(names))
  return manualArtists.addMany(names)
}

export async function addIgnoredArtist(name) {
  await manualArtists.removeMany(await relatedNames([name]))
  return ignoredArtists.add(name)
}

export async function addIgnoredArtists(names) {
  await manualArtists.removeMany(await relatedNames(names))
  return ignoredArtists.addMany(names)
}

async function relatedNames(names) {
  const identities = await getArtistIdentities()
  return names.flatMap(name => {
    const identity = identityForName(identities, name)
    return identity ? identityNames(identity) : [name]
  })
}
