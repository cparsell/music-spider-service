import { getDigest } from '@/lib/digests.js'
import { buildDigestEmail } from '@/lib/digestSender.js'

// JSON {count, subject, html} by default; ?format=html renders the email
// itself, for viewing in a browser
export async function GET(req, { params }) {
  const { id } = await params
  const digest = await getDigest(id)
  if (!digest) {
    return Response.json({ error: 'Digest not found' }, { status: 404 })
  }

  try {
    const email = await buildDigestEmail(digest)
    if (new URL(req.url).searchParams.get('format') === 'html') {
      // Event text comes from outside sources, so don't let anything in it
      // run as this app.
      return new Response(email.html, {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': 'sandbox'
        }
      })
    }
    return Response.json(email)
  } catch (err) {
    return Response.json({ error: err.message }, { status: 500 })
  }
}
