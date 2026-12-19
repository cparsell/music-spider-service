import { getResolvedConfig } from '../../../../lib/settings.js'
import { migrateArtistIdentities, verifyArtist, resolveArtist, editArtist } from '../../../../lib/artistIdentities.js'

export async function GET() {
  return Response.json({ identities: await migrateArtistIdentities() })
}

export async function POST(req) {
  try {
    const { action, id, selectionId, alias, additional = false } = await req.json()
    const config = await getResolvedConfig()
    let identity
    if (action === 'verify') identity = await verifyArtist(id, selectionId, config.ticketmasterApiKey, { additional })
    else if (action === 'resolve') identity = await resolveArtist(id, config.ticketmasterApiKey, { refresh: true })
    else if (action === 'manual') identity = await editArtist(id, { manual: true })
    else if (action === 'alias') identity = await editArtist(id, { alias })
    else if (action === 'bulk') {
      const identities = await migrateArtistIdentities()
      const pending = identities.filter(a => a.status !== 'verified' && !a.manualOnly && !(a.retryAt > Date.now()))
      const errors = []
      let completed = 0
      for (const artist of pending.slice(0, 10)) {
        try { await resolveArtist(artist.id, config.ticketmasterApiKey); completed++ }
        catch (err) { errors.push(err.message); if (err.stopRun) break }
      }
      return Response.json({ identities: await migrateArtistIdentities(), remaining: pending.length - completed, errors })
    } else throw new Error('Unknown artist action')
    return Response.json({ identity, identities: await migrateArtistIdentities() })
  } catch (err) {
    return Response.json({ error: err.message }, { status: err.stopRun ? 429 : 400 })
  }
}
