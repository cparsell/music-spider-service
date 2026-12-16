import { getDigest } from '@/lib/digests.js'
import { sendDigest } from '@/lib/digestSender.js'

// "Send now" - doesn't affect the digest's schedule
export async function POST(req, { params }) {
  const { id } = await params
  const digest = await getDigest(id)
  if (!digest) {
    return Response.json({ error: 'Digest not found' }, { status: 404 })
  }

  try {
    const result = await sendDigest(digest)
    if (!result.sent) {
      return Response.json(
        { error: 'No matching upcoming events to send' },
        { status: 400 }
      )
    }
    return Response.json(result)
  } catch (err) {
    return Response.json({ error: err.message }, { status: 500 })
  }
}
