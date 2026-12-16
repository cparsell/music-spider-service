import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTicketmasterRequester } from '../lib/ticketmasterRequest.js'
import { EUROPEAN_COUNTRY_CODES, TICKETMASTER_COUNTRIES, validateTicketmasterSearch } from '../lib/ticketmasterCountries.js'

const endpoint = 'https://example.test/events'
const params = new URLSearchParams({ apikey: 'secret-fixture-key' })

function harness(responses) {
  let time = 1_800_000_000_000
  const calls = []
  const waits = []
  const request = createTicketmasterRequester({
    now: () => time,
    wait: async delay => { waits.push(delay); time += delay },
    fetchImpl: async (url, options) => {
      calls.push({ time, url, options })
      const response = responses.shift()
      if (response instanceof Error) throw response
      return response
    }
  })
  return { request, calls, waits }
}

test('all concurrent requests share pacing, including different endpoints', async () => {
  const h = harness([Response.json({}), Response.json({}), Response.json({})])
  await Promise.all([h.request(endpoint, params), h.request(endpoint + '/attractions', params), h.request(endpoint, params)])
  assert.deepEqual(h.calls.map(c => c.time - h.calls[0].time), [0, 250, 500])
  assert.ok(h.calls.every(c => c.options.signal instanceof AbortSignal))
})

test('429 respects Retry-After seconds before retrying the same request', async () => {
  const h = harness([new Response('', { status: 429, headers: { 'Retry-After': '2' } }), Response.json({ ok: true })])
  assert.deepEqual(await h.request(endpoint, params), { ok: true })
  assert.equal(h.calls[1].time - h.calls[0].time, 2000)
  assert.equal(h.calls[0].url, h.calls[1].url)
})

test('429 respects an HTTP-date Retry-After', async () => {
  const h = harness([new Response('', { status: 429, headers: { 'Retry-After': new Date(1_800_000_003_000).toUTCString() } }), Response.json({})])
  await h.request(endpoint, params)
  assert.deepEqual(h.waits, [3000])
})

test('429 without retry headers uses bounded exponential backoff', async () => {
  const h = harness([new Response('', { status: 429 }), new Response('', { status: 429 }), Response.json({})])
  await h.request(endpoint, params)
  assert.deepEqual(h.waits, [1000, 2000])
})

test('persistent 429 stops after two retries', async () => {
  const h = harness(Array.from({ length: 3 }, () => new Response('', { status: 429 })))
  await assert.rejects(h.request(endpoint, params), error => error.stopRun && /rate limit/.test(error.message))
  assert.equal(h.calls.length, 3)
})

test('long quota reset stops promptly and blocks further calls during cooldown', async () => {
  const h = harness([new Response('', { status: 429,
    headers: { 'Rate-Limit-Reset': String(1_800_000_300_000) } })])
  await assert.rejects(h.request(endpoint, params), error => error.stopRun)
  await assert.rejects(h.request(endpoint, params), /cooldown/)
  assert.equal(h.calls.length, 1)
  assert.deepEqual(h.waits, [])
})

test('successful last-quota response is returned, then remaining calls are deferred', async () => {
  const h = harness([Response.json({ events: ['last-page'] }, { headers: {
    'Rate-Limit-Available': '0', 'Rate-Limit-Reset': String(1_800_000_300_000)
  } })])
  assert.deepEqual(await h.request(endpoint, params), { events: ['last-page'] })
  await assert.rejects(h.request(endpoint, params), /cooldown/)
  assert.equal(h.calls.length, 1)
})

test('provider failures and network errors cannot leak URL credentials', async () => {
  for (const response of [new Error(`${endpoint}?apikey=secret-fixture-key`),
    new Response('secret-fixture-key', { status: 500 }),
    new Response('secret-fixture-key', { status: 401 }), new Response('bad json')]) {
    const h = harness([response])
    await assert.rejects(h.request(endpoint, params), error => {
      assert.equal(error.message.includes('secret-fixture-key'), false)
      return true
    })
    assert.equal(h.calls.length, 1)
  }
})

test('a failed request does not break the shared queue', async () => {
  const h = harness([new Response('', { status: 500 }), Response.json({ ok: true })])
  await assert.rejects(h.request(endpoint, params))
  assert.deepEqual(await h.request(endpoint, params), { ok: true })
  assert.deepEqual(h.waits, [250])
})

test('European preset uses supported codes, includes UK, and retains global choices', () => {
  const codes = new Set(TICKETMASTER_COUNTRIES.map(c => c.code))
  assert.equal(codes.size, TICKETMASTER_COUNTRIES.length)
  assert.equal(new Set(EUROPEAN_COUNTRY_CODES).size, EUROPEAN_COUNTRY_CODES.length)
  assert.ok(EUROPEAN_COUNTRY_CODES.every(c => codes.has(c)))
  for (const code of ['GB', 'ND', 'IT', 'SI']) assert.ok(EUROPEAN_COUNTRY_CODES.includes(code))
  for (const code of ['AL', 'BA']) assert.equal(codes.has(code), false)
  for (const code of ['US', 'AU', 'JP', 'ZA']) assert.ok(codes.has(code))
})

test('configuration validation accepts default geographic and rejects invalid combined settings', () => {
  assert.deepEqual(validateTicketmasterSearch({}), { mode: 'geographic', countries: [] })
  for (const latLong of ['', '91,15', '46,181', 'not a location', '46,15,12']) {
    assert.throws(() => validateTicketmasterSearch({ ticketmasterSearchMode: 'combined',
      ticketmasterCountries: ['IT'], latLong, radius: '30', units: 'km' }))
  }
  for (const radius of ['0', '-1', 'invalid', 'Infinity']) {
    assert.throws(() => validateTicketmasterSearch({ ticketmasterSearchMode: 'combined',
      ticketmasterCountries: ['IT'], latLong: '46,15', radius, units: 'km' }))
  }
})
