import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { formatAddress } from '../lib/formatAddress.js'

test('leaves out missing address parts', () => {
  assert.equal(formatAddress('Via Sample 1', 'Milan', undefined), 'Via Sample 1, Milan')
  assert.equal(formatAddress(undefined, undefined, undefined), '')
  assert.equal(formatAddress('1 Main St', 'New York', 'New York'), '1 Main St, New York, New York')
})

test('a rediscovered event has its saved "undefined" address cleaned', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'address-'))
  process.env.DATA_DIR = dir
  try {
    const { upsertEvent, getEvents } = await import('../lib/eventsStore.js')
    const event = { eName: 'Show', venue: 'Hall', acts: ['A'], date: new Date('2027-06-12T20:00:00Z'), urls: [{ name: 'Ticketmaster', url: 'https://example.test/1' }] }
    await upsertEvent({ ...event, address: 'Via Sample 1, Milan, undefined' })
    await upsertEvent({ ...event, address: 'Via Sample 1, Milan' })
    assert.equal((await getEvents())[0].address, 'Via Sample 1, Milan')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
