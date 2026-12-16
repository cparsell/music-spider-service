import { draftDigest } from '@/lib/digests.js'
import { buildDigestEmail } from '@/lib/digestSender.js'

// Preview of a digest that hasn't been saved yet
export async function POST(req) {
  let digest
  try {
    digest = draftDigest(await req.json())
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 })
  }

  try {
    return Response.json(await buildDigestEmail(digest))
  } catch (err) {
    return Response.json({ error: err.message }, { status: 500 })
  }
}
