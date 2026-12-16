import { manualArtists, addManualArtist, addManualArtists } from './artistLists.js'
import { migrateArtistIdentities, registerArtists, identityForName, verifyArtist } from './artistIdentities.js'
import { getTicketmasterArtist } from './ticketmasterArtists.js'

export async function saveManualArtist({ name, names, selectionId }, apiKey) {
  if (!selectionId) {
    const identities = await migrateArtistIdentities()
    const input = Array.isArray(names) ? names : [name]
    const canonicalInputs = input.map(n => identityForName(identities, n)?.originalName || n)
    const artists = await addManualArtists(canonicalInputs)
    await registerArtists(artists, 'manual')
    return { artists }
  }
  const candidate = await getTicketmasterArtist(selectionId, apiKey)
  let identities = await migrateArtistIdentities()
  const duplicate = identities.find(a => a.providerIds.ticketmaster?.includes(candidate.id))
  if (duplicate) {
    const artists = await addManualArtist(duplicate.originalName)
    return { artists, identity: duplicate, duplicate: true }
  }
  const originalName = String(name || candidate.name).trim()
  identities = await registerArtists([originalName], 'manual')
  const identity = identityForName(identities, originalName)
  if (!identity) throw new Error('Several imported artists share this name. Review the specific artist instead.')
  const verified = await verifyArtist(identity.id, candidate.id, apiKey)
  const artists = await addManualArtist(identity.originalName)
  return { artists, identity: verified, duplicate: false }
}

export async function artistManagementData() {
  return { artists: await manualArtists.getAll(), identities: await migrateArtistIdentities() }
}
