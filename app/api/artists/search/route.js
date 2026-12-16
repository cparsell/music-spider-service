import { getResolvedConfig } from '../../../../lib/settings.js'
import { searchTicketmasterArtists } from '../../../../lib/ticketmasterArtists.js'

export async function GET(req) {
  try {
    const query = new URL(req.url).searchParams.get('q')
    const config = await getResolvedConfig()
    return Response.json(await searchTicketmasterArtists(query, config.ticketmasterApiKey))
  } catch (err) {
    return Response.json({ error: err.message }, { status: err.stopRun ? 429 : 400 })
  }
}
