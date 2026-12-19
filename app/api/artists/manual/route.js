import { manualArtists } from '../../../../lib/artistLists.js'
import { getResolvedConfig } from '../../../../lib/settings.js'
import { saveManualArtist, artistManagementData } from '../../../../lib/artistManagement.js'

export async function GET() {
  return Response.json(await artistManagementData())
}

export async function POST(req) {
  try {
    const input = await req.json()
    const config = await getResolvedConfig()
    return Response.json(await saveManualArtist(input, config.ticketmasterApiKey))
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 })
  }
}

export async function DELETE(req) {
  try {
    const { name } = await req.json()
    const artists = await manualArtists.remove(name)
    return Response.json({ artists })
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 })
  }
}
