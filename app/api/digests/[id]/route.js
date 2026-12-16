import { getDigest, updateDigest, deleteDigest } from '@/lib/digests.js'

const notFound = () =>
  Response.json({ error: 'Digest not found' }, { status: 404 })

export async function GET(req, { params }) {
  const { id } = await params
  const digest = await getDigest(id)
  return digest ? Response.json({ digest }) : notFound()
}

export async function PATCH(req, { params }) {
  const { id } = await params
  try {
    const digest = await updateDigest(id, await req.json())
    return digest ? Response.json({ digest }) : notFound()
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 })
  }
}

export async function DELETE(req, { params }) {
  const { id } = await params
  return (await deleteDigest(id))
    ? Response.json({ deleted: true })
    : notFound()
}
