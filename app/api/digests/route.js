import { getDigests, createDigest } from '@/lib/digests.js'

export async function GET() {
  return Response.json({ digests: await getDigests() })
}

export async function POST(req) {
  try {
    const digest = await createDigest(await req.json())
    return Response.json({ digest }, { status: 201 })
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 })
  }
}
