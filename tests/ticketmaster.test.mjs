import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const dataDir = await mkdtemp(path.join(os.tmpdir(), 'music-spider-ticketmaster-'))
process.env.DATA_DIR = dataDir
// Tests never read the developer's configuration or contact a provider.
for (const key of ['LAT_LONG', 'RADIUS', 'UNITS', 'TICKETMASTER_CONSUMER_KEY']) delete process.env[key]
const { writeJsonFile, readJsonFile } = await import('../lib/jsonStore.js')
const { searchTMLoop } = await import('../app/api/events/ticketmaster/route.js')
const { getSettings, getResolvedConfig, updateSettings } = await import('../lib/settings.js')
const { upsertEvent, setDateCalendarEventId, setDateCalDavEventId, getEvents } = await import('../lib/eventsStore.js')
const { setProgress } = await import('../lib/searchProgress.js')

const artist = 'blink-182'
const attractionId = 'K8vZ9171pNf'
const originalFetch = globalThis.fetch
const settings = {
  ticketmasterApiKey: 'mock-key-never-use-live',
  latLong: '46.0569, 14.5058', radius: '1000', units: 'km'
}
const requests = []

function milan(overrides = {}) {
  return {
    id: 'milan-2027', name: 'BLINK 182 | I-Days Milano 2027',
    url: 'https://example.test/events/milan-2027',
    dates: { start: { localDate: '2027-06-13', timeTBA: true }, status: { code: 'onsale' } },
    _embedded: {
      attractions: [{ id: attractionId, name: artist }, { id: 'festival', name: 'I-Days' }],
      venues: [{ name: 'Ippodromo SNAI San Siro', city: { name: 'Milano' },
        country: { name: 'Italy', countryCode: 'IT' },
        location: { longitude: '0.000000', latitude: '0.000000' } }]
    },
    ...overrides
  }
}

function mockEvents(handler = () => ({ _embedded: { events: [milan()] }, page: { totalPages: 1 } })) {
  globalThis.fetch = async url => {
    const parsed = new URL(url)
    requests.push(parsed)
    const result = handler(parsed)
    return result instanceof Response ? result : Response.json(result)
  }
}

beforeEach(async () => {
  requests.length = 0
  setProgress({ cancelRequested: false })
  await writeJsonFile('settings.json', settings)
  await writeJsonFile('events.json', [])
  await writeJsonFile('artist-identities.json', { version: 1, artists: [] })
  await writeJsonFile('artist-discovery-cache.json', {})
  await writeJsonFile('ticketmaster-attraction-ids.json', {
    [artist]: { attractionId, cachedAt: Date.now() }
  })
  mockEvents()
})

after(async () => {
  globalThis.fetch = originalFetch
  await rm(dataDir, { recursive: true, force: true })
})

test('legacy settings keep geographic-only search and existing request parameters', async () => {
  assert.equal((await getSettings()).ticketmasterSearchMode, 'geographic')
  assert.deepEqual((await getSettings()).ticketmasterCountries, [])
  assert.equal((await searchTMLoop([artist])).length, 1)
  assert.equal(requests.length, 1)
  const params = requests[0].searchParams
  assert.equal(params.get('latlong'), '46.0569,14.5058')
  assert.equal(params.get('radius'), '1000')
  assert.equal(params.get('unit'), 'km')
  assert.equal(params.get('locale'), '*')
  assert.equal(params.get('attractionId'), attractionId)
  assert.equal(params.has('countryCode'), false)
})

test('legacy blank location still performs its existing unbounded search', async () => {
  await updateSettings({ latLong: '' })
  await searchTMLoop([artist])
  assert.equal(requests.length, 1)
  assert.equal(requests[0].searchParams.has('latlong'), false)
})

test('country-only discovery retains the reproduced Milan concert with 0,0 coordinates', async () => {
  await updateSettings({ ticketmasterSearchMode: 'country', ticketmasterCountries: ['IT'], latLong: '' })
  const events = await searchTMLoop([artist])
  assert.equal(events.length, 1)
  assert.equal(events[0].eName, 'BLINK 182 | I-Days Milano 2027')
  assert.equal(events[0].city, 'Milano')
  assert.equal(events[0].date.toISOString().slice(0, 10), '2027-06-13')
  const params = requests[0].searchParams
  assert.equal(params.get('countryCode'), 'IT')
  for (const key of ['latlong', 'radius', 'unit']) assert.equal(params.has(key), false)
})

test('events without venue coordinates remain eligible for country discovery', async () => {
  const event = milan()
  delete event._embedded.venues[0].location
  mockEvents(() => ({ _embedded: { events: [event] }, page: { totalPages: 1 } }))
  await updateSettings({ ticketmasterSearchMode: 'country', ticketmasterCountries: ['IT'] })
  assert.equal((await searchTMLoop([artist])).length, 1)
})

test('combined searches multiple unique countries and locations and removes stable-ID duplicates', async () => {
  await updateSettings({ ticketmasterSearchMode: 'combined', ticketmasterCountries: ['IT', 'BE', 'IT'],
    latLong: '46.0569, 14.5058\n46.0569 / 14.5058' })
  const progress = []
  const events = await searchTMLoop([artist], (...args) => progress.push(args))
  assert.equal(events.length, 1)
  assert.equal(requests.length, 3)
  assert.deepEqual(requests.map(r => r.searchParams.get('countryCode')), [null, 'IT', 'BE'])
  assert.deepEqual(progress.at(-1), [3, 3, 'search'])
  for (const request of requests.slice(1)) assert.equal(request.searchParams.has('radius'), false)
})

test('multiple countries include non-European countries without extra requests', async () => {
  await updateSettings({ ticketmasterSearchMode: 'country', ticketmasterCountries: ['US', 'AU'] })
  await searchTMLoop([artist])
  assert.deepEqual(requests.map(r => r.searchParams.get('countryCode')), ['US', 'AU'])
})

test('pagination visits each available page and deduplicates repeated event IDs', async () => {
  mockEvents(url => {
    const page = Number(url.searchParams.get('page'))
    return { _embedded: { events: [milan({ id: `page-${page}` }), milan()] }, page: { totalPages: 3 } }
  })
  assert.equal((await searchTMLoop([artist])).length, 4)
  assert.deepEqual(requests.map(r => r.searchParams.get('page')), ['0', '1', '2'])
})

test('dense attraction batches split before the deep-paging ceiling', async () => {
  await writeJsonFile('ticketmaster-attraction-ids.json', {
    [artist]: { attractionId, cachedAt: Date.now() },
    'Other artist': { attractionId: 'other-id', cachedAt: Date.now() }
  })
  mockEvents(url => ({ _embedded: { events: [milan()] },
    page: { totalPages: url.searchParams.get('attractionId').includes(',') ? 6 : 1 } }))
  assert.equal((await searchTMLoop([artist, 'Other artist'])).length, 1)
  assert.equal(requests.length, 3)
  assert.ok(requests.slice(1).every(r => !r.searchParams.get('attractionId').includes(',')))
})

test('a single oversized search reports incomplete results and never requests inaccessible pages', async () => {
  mockEvents(() => ({ _embedded: { events: [milan()] }, page: { totalPages: 9 } }))
  const errors = []
  assert.equal((await searchTMLoop([artist], null, e => errors.push(e))).length, 1)
  assert.equal(requests.length, 5)
  assert.match(errors[0].message, /incomplete/)
  assert.ok(requests.every(r => Number(r.searchParams.get('page')) * Number(r.searchParams.get('size')) < 1000))
})

test('dense batch failures retain the first page and stop sibling queries on authentication errors', async () => {
  await writeJsonFile('ticketmaster-attraction-ids.json', {
    [artist]: { attractionId, cachedAt: Date.now() },
    'Other artist': { attractionId: 'other-id', cachedAt: Date.now() }
  })
  mockEvents(url => url.searchParams.get('attractionId').includes(',')
    ? { _embedded: { events: [milan()] }, page: { totalPages: 6 } }
    : new Response('', { status: 401 }))
  const errors = []
  assert.equal((await searchTMLoop([artist, 'Other artist'], null, e => errors.push(e))).length, 1)
  assert.equal(requests.length, 2)
  assert.equal(errors.length, 1)
  assert.ok(errors[0].stopRun)
})

test('later page errors preserve earlier results and report a safe diagnostic', async () => {
  mockEvents(url => url.searchParams.get('page') === '0'
    ? { _embedded: { events: [milan()] }, page: { totalPages: 2 } }
    : new Response('mock-key-never-use-live', { status: 500 }))
  const errors = []
  assert.equal((await searchTMLoop([artist], null, e => errors.push(e))).length, 1)
  assert.match(errors[0].message, /HTTP 500/)
  assert.equal(errors[0].message.includes(settings.ticketmasterApiKey), false)
})

test('lookup failures are not cached as negative matches and use keyword fallback', async () => {
  await writeJsonFile('ticketmaster-attraction-ids.json', {})
  mockEvents(url => url.pathname.includes('attractions') ? new Response('', { status: 503 })
    : { _embedded: { events: [milan()] }, page: { totalPages: 1 } })
  const errors = []
  assert.equal((await searchTMLoop([artist], null, e => errors.push(e))).length, 1)
  assert.equal(errors.length, 1)
  assert.equal(requests[1].searchParams.get('keyword'), artist)
  assert.deepEqual(await readJsonFile('ticketmaster-attraction-ids.json', {}), {})
})

test('festival titles need no artist name when exact attraction metadata matches', async () => {
  mockEvents(() => ({ _embedded: { events: ['Graspop Metal Meeting 2027', 'Pinkpop 2027', 'Download 2027']
    .map((name, i) => milan({ id: `festival-${i}`, name })) }, page: { totalPages: 1 } }))
  assert.equal((await searchTMLoop([artist])).length, 3)
})

test('unrelated tribute attractions do not pass merely because the title contains the artist', async () => {
  const event = milan()
  event._embedded.attractions = [{ id: 'tribute', name: 'A Tribute to blink-182' }]
  mockEvents(() => ({ _embedded: { events: [event] }, page: { totalPages: 1 } }))
  assert.equal((await searchTMLoop([artist])).length, 0)
})

test('case differences in structured festival attractions are accepted', async () => {
  const event = milan({ name: 'Pinkpop 2027' })
  event._embedded.attractions = [{ id: attractionId, name: 'Blink-182' }]
  mockEvents(() => ({ _embedded: { events: [event] }, page: { totalPages: 1 } }))
  assert.equal((await searchTMLoop([artist])).length, 1)
})

test('existing VIP policy applies after merging geographic and country results', async () => {
  await updateSettings({ ticketmasterSearchMode: 'combined', ticketmasterCountries: ['IT'] })
  mockEvents(() => ({ _embedded: { events: [milan(), milan({ id: 'vip', name: 'blink-182 VIP Packages' })] }, page: { totalPages: 1 } }))
  assert.equal((await searchTMLoop([artist])).length, 1)
  await updateSettings({ includeTicketPackages: true })
  assert.equal((await searchTMLoop([artist])).length, 2)
})

test('date-only listings are accepted even when Ticketmaster omits time flags', async () => {
  mockEvents(() => ({ _embedded: { events: [milan({ dates: { start: { localDate: '2027-06-13' } } })] }, page: { totalPages: 1 } }))
  assert.equal((await searchTMLoop([artist])).length, 1)
})

test('malformed dates are filtered instead of persisting an invalid date', async () => {
  mockEvents(() => ({ _embedded: { events: [milan({ dates: {} })] }, page: { totalPages: 1 } }))
  assert.equal((await searchTMLoop([artist])).length, 0)
})

test('country configuration persists and unrelated setting updates preserve it', async () => {
  await updateSettings({ ticketmasterSearchMode: 'country', ticketmasterCountries: [' it ', 'US', 'IT'] })
  await updateSettings({ theme: 'catppuccin-mocha' })
  const stored = await readJsonFile('settings.json', {})
  assert.equal(stored.ticketmasterSearchMode, 'country')
  assert.deepEqual(stored.ticketmasterCountries, ['IT', 'US'])
  assert.deepEqual((await getResolvedConfig()).ticketmasterCountries, ['IT', 'US'])
})

test('invalid configurations cannot overwrite saved settings or trigger a global search', async () => {
  for (const patch of [
    { ticketmasterSearchMode: 'all' },
    { ticketmasterSearchMode: 'country', ticketmasterCountries: [] },
    { ticketmasterCountries: ['ZZ'] },
    { ticketmasterCountries: 'IT' },
    { ticketmasterSearchMode: 'combined', ticketmasterCountries: ['IT'], latLong: '' }
  ]) await assert.rejects(updateSettings(patch))
  assert.equal((await getSettings()).ticketmasterSearchMode, 'geographic')
  await writeJsonFile('settings.json', { ...settings, ticketmasterSearchMode: 'country' })
  const errors = []
  assert.deepEqual(await searchTMLoop([artist], null, e => errors.push(e)), [])
  assert.equal(requests.length, 0)
  assert.equal(errors.length, 1)
})

test('rediscovery preserves notification/calendar history and cross-provider merging', async () => {
  const [event] = await searchTMLoop([artist])
  const first = await upsertEvent(event)
  assert.equal(first.isNewDate, true)
  const date = event.date.toISOString()
  await setDateCalendarEventId(first.eventId, date, 'existing-google-id')
  await setDateCalDavEventId(first.eventId, date, 'existing-caldav-id')
  const before = (await getEvents())[0]
  await updateSettings({ ticketmasterSearchMode: 'combined', ticketmasterCountries: ['IT'] })
  const newDatesForNotifications = []
  for (const rediscovered of await searchTMLoop([artist])) {
    const result = await upsertEvent(rediscovered)
    if (result.isNewDate) newDatesForNotifications.push(result)
  }
  assert.deepEqual(newDatesForNotifications, [])
  const fromOtherProvider = await upsertEvent({ ...event, eName: 'blink-182 in Milano',
    urls: [{ name: 'JamBase', url: 'https://example.test/jambase/milan' }] })
  assert.equal(fromOtherProvider.isNewDate, false)
  const [stored] = await getEvents()
  assert.equal(stored.id, before.id)
  assert.equal(stored.createdAt, before.createdAt)
  assert.equal(stored.dates.length, 1)
  assert.equal(stored.dates[0].calendarEventId, 'existing-google-id')
  assert.equal(stored.dates[0].caldavEventId, 'existing-caldav-id')
  assert.equal(stored.dates[0].urls.length, 2)
})

// Last: the production requester intentionally retains the provider cooldown.
async function seedVerified(originalName = 'Blink 182', ids = [attractionId]) {
  await writeJsonFile('artist-identities.json', { version: 1, artists: [{
    id: 'verified-artist', originalName, name: artist, aliases: [], providerIds: { ticketmaster: ids },
    status: 'verified', sources: ['manual'], candidates: []
  }] })
}

test('verified provider IDs drive geographic, country and combined queries despite different attraction names', async () => {
  await seedVerified()
  const event = milan({ name: 'I-Days Milano 2027' })
  event._embedded.attractions = [{ id: attractionId, name: 'An alternate market spelling' }]
  mockEvents(() => ({ _embedded: { events: [event] }, page: { totalPages: 1 } }))
  for (const mode of ['geographic', 'country', 'combined']) {
    requests.length = 0
    await updateSettings({ ticketmasterSearchMode: mode, ticketmasterCountries: ['IT'] })
    assert.equal((await searchTMLoop(['Blink 182'])).length, 1)
    assert.equal(requests.length, mode === 'combined' ? 2 : 1)
    for (const req of requests) {
      assert.equal(req.searchParams.get('attractionId'), attractionId)
      assert.equal(req.searchParams.has('keyword'), false)
    }
  }
})

test('same canonical name with a different provider ID cannot match a verified artist', async () => {
  await seedVerified()
  const event = milan()
  event._embedded.attractions = [{ id: 'unrelated-id', name: artist }]
  mockEvents(() => ({ _embedded: { events: [event] }, page: { totalPages: 1 } }))
  assert.equal((await searchTMLoop(['Blink 182'])).length, 0)
})

test('verified identities match normalized structured names when attraction IDs are omitted', async () => {
  await seedVerified()
  const event = milan({ name: 'Download Festival' })
  event._embedded.attractions = [{ name: 'BLINK–182' }]
  mockEvents(() => ({ _embedded: { events: [event] }, page: { totalPages: 1 } }))
  assert.equal((await searchTMLoop(['Blink 182'])).length, 1)
})

test('only the festival day with artist evidence is accepted, even in an ID query', async () => {
  await seedVerified()
  const unrelatedDay = milan({ id: 'day-two', name: 'Download Festival - Sunday' })
  unrelatedDay._embedded.attractions = [{ id: 'festival', name: 'Download Festival' }]
  const metadataMissing = milan({ id: 'weekend-pass', name: 'Download Festival - Weekend' })
  metadataMissing._embedded.attractions = []
  mockEvents(() => ({ _embedded: { events: [milan({ name: 'Download Festival - Saturday' }), unrelatedDay, metadataMissing] }, page: { totalPages: 1 } }))
  const events = await searchTMLoop(['Blink 182'])
  assert.equal(events.length, 1)
  assert.equal(events[0].eName, 'Download Festival - Saturday')
})

test('unresolved keyword fallback accepts a leading artist title but rejects tribute and cover shows', async () => {
  await writeJsonFile('ticketmaster-attraction-ids.json', {})
  mockEvents(url => {
    if (url.pathname.includes('attractions')) return { page: { totalPages: 0 } }
    return { _embedded: { events: ['blink-182 - Live', 'BLINK\u2013182 \u2014 Live', 'blink-182: Tribute Night', 'blink-182 Cover Band', 'Festival with blink-182']
      .map((name, i) => { const event = milan({ id: `title-${i}`, name }); event._embedded.attractions = []; return event }) }, page: { totalPages: 1 } }
  })
  const events = await searchTMLoop([artist])
  assert.deepEqual(events.map(event => event.eName), ['blink-182 - Live', 'BLINK\u2013182 \u2014 Live'])
  assert.equal(requests[1].searchParams.get('keyword'), artist)
})

test('ambiguous resolution keeps keyword discovery but cannot confirm same-name metadata or titles', async () => {
  await writeJsonFile('ticketmaster-attraction-ids.json', {})
  mockEvents(url => url.pathname.includes('attractions') ?
    { _embedded: { attractions: [{ id: 'one', name: artist }, { id: 'two', name: artist }] }, page: { totalPages: 1 } } :
    { _embedded: { events: [milan()] }, page: { totalPages: 1 } })
  assert.equal((await searchTMLoop([artist])).length, 0)
  assert.equal(requests[1].searchParams.get('keyword'), artist)
  assert.equal((await readJsonFile('artist-identities.json')).artists[0].status, 'needs_review')
})

test('multiple provider IDs are deduplicated and searched once per area', async () => {
  await seedVerified('Blink 182', [attractionId, 'alternate-id', attractionId])
  await searchTMLoop(['Blink 182', 'BLINK-182'])
  assert.equal(requests.length, 1)
  assert.equal(requests[0].searchParams.get('attractionId'), `${attractionId},alternate-id`)
})

test('cold-library resolution is capped at ten and cached misses do not repeat next run', async () => {
  await writeJsonFile('ticketmaster-attraction-ids.json', {})
  const names = Array.from({ length: 12 }, (_, i) => `Test artist ${i}`)
  mockEvents(url => url.pathname.includes('attractions') ? { page: { totalPages: 0 } } : { page: { totalPages: 0 } })
  await searchTMLoop(names)
  assert.equal(requests.filter(r => r.pathname.includes('attractions')).length, 10)
  assert.equal(requests.filter(r => r.pathname.includes('events')).length, 12)
  requests.length = 0
  await searchTMLoop(names)
  assert.equal(requests.filter(r => r.pathname.includes('attractions')).length, 2)
})

test('quota exhaustion preserves earlier pages and stops further country queries', async () => {
  await updateSettings({ ticketmasterSearchMode: 'country', ticketmasterCountries: ['IT', 'BE'] })
  mockEvents(url => url.searchParams.get('page') === '0'
    ? { _embedded: { events: [milan()] }, page: { totalPages: 2 } }
    : new Response('', { status: 429, headers: { 'Retry-After': '300' } }))
  const errors = []
  assert.equal((await searchTMLoop([artist], null, e => errors.push(e))).length, 1)
  assert.equal(requests.length, 2)
  assert.ok(errors[0].stopRun)
  assert.ok(requests.every(r => r.searchParams.get('countryCode') === 'IT'))
})
