import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const dataDir = await mkdtemp(path.join(os.tmpdir(), 'music-spider-identities-'))
process.env.DATA_DIR = dataDir
delete process.env.TICKETMASTER_CONSUMER_KEY
const { writeJsonFile, readJsonFile } = await import('../lib/jsonStore.js')
const { registerArtists, getArtistIdentities, migrateArtistIdentities, identityForName, searchIdentityForName,
  resolveArtist, verifyArtist, editArtist } = await import('../lib/artistIdentities.js')
const { normalizeArtistName, artistSearchKey, rankArtistCandidates } = await import('../lib/artistIdentityNames.js')
const { searchTicketmasterArtists } = await import('../lib/ticketmasterArtists.js')
const { saveManualArtist } = await import('../lib/artistManagement.js')
const { manualArtists, addManualArtist, addIgnoredArtist, ignoredArtists } = await import('../lib/artistLists.js')
const { getSpotifyTopArtists } = await import('../lib/spotify.js')
const { GET: searchApi } = await import('../app/api/artists/search/route.js')
const { POST: identityApi } = await import('../app/api/artists/identities/route.js')
const { POST: manualApi } = await import('../app/api/artists/manual/route.js')
const { scheduleArtistLookup } = await import('../lib/artistAutocomplete.js')
const { getCombinedArtistList } = await import('../lib/combinedArtistList.js')
const originalFetch = globalThis.fetch
const requests = []
const key = 'mock-key'
const candidate = (id = 'blink-id', name = 'blink-182') => ({ id, name,
  images: [{ url: 'https://example.test/artist.jpg', width: 100 }],
  classifications: [{ segment: { name: 'Music' }, genre: { name: 'Rock' } }],
  url: `https://example.test/artists/${id}`, upcomingEvents: { _total: 7 } })
function mock(candidates = [candidate()]) {
  globalThis.fetch = async url => {
    const parsed = new URL(url)
    requests.push(parsed)
    const detail = parsed.pathname.match(/attractions\/([^/]+)\.json$/)
    return Response.json(detail ? candidates.find(c => c.id === detail[1]) || {} :
      { _embedded: { attractions: candidates }, page: { totalPages: 1 } })
  }
}
async function one(name = 'blink-182') { return (await registerArtists([name]))[0] }
beforeEach(async () => {
  requests.length = 0
  await writeJsonFile('artist-identities.json', { version: 1, artists: [] })
  await writeJsonFile('artist-discovery-cache.json', {})
  await writeJsonFile('manual-artists.json', [])
  await writeJsonFile('ignored-artists.json', ['Various Artists'])
  await writeJsonFile('top-artists-cache.json', {})
  await writeJsonFile('settings.json', { ticketmasterApiKey: key })
  mock()
})
after(async () => { globalThis.fetch = originalFetch; await rm(dataDir, { recursive: true, force: true }) })

test('normalization handles Unicode spaces, NFC/NFKC, apostrophes, hyphens and case without equating Pink and P!NK', () => {
  assert.equal(normalizeArtistName('  BEYONCE\u0301\u00a0  LIVE '), normalizeArtistName('Beyoncé Live'))
  assert.equal(normalizeArtistName('Guns N’ Roses'), normalizeArtistName("Guns N' Roses"))
  assert.equal(normalizeArtistName('BLINK – 182'), normalizeArtistName('blink-182'))
  assert.equal(normalizeArtistName('ＦＯＵＲ TET'), 'four tet')
  assert.notEqual(normalizeArtistName('Pink'), normalizeArtistName('P!NK'))
  assert.equal(artistSearchKey('Blink 182'), artistSearchKey('blink-182'))
})

test('candidate ranking handles requested spelling scenarios without asserting identity', () => {
  for (const [query, expected] of [['Blink 182', 'blink-182'], ['Pink', 'P!NK'], ['Red Hot Chilli Peppers', 'Red Hot Chili Peppers'], ['Metalica', 'Metallica']]) {
    const ranked = rankArtistCandidates(query, [{ id: 'target', name: expected }, { id: 'other', name: 'Unrelated orchestra' }])
    assert.equal(ranked[0].name, expected)
    assert.equal(ranked[0].exact, false)
    assert.ok(ranked[0].score < 1)
  }
})

test('migration is idempotent and preserves manual/cache/history and source identifiers', async () => {
  const manual = ['Blink 182', 'Oasis']
  const cache = { long_term: { artists: [{ artist: 'Coldplay', providerIds: { spotify: ['sp-coldplay'] } }] } }
  await writeJsonFile('manual-artists.json', manual)
  await writeJsonFile('top-artists-cache.json', cache)
  await writeJsonFile('events.json', [{ id: 'history', calendarEventId: 'untouched' }])
  const first = await migrateArtistIdentities()
  const second = await migrateArtistIdentities()
  assert.deepEqual(second, first)
  assert.equal(first.length, 3)
  assert.deepEqual(first.find(a => a.name === 'Coldplay').providerIds.spotify, ['sp-coldplay'])
  assert.deepEqual(await readJsonFile('manual-artists.json'), manual)
  assert.deepEqual(await readJsonFile('top-artists-cache.json'), cache)
  assert.equal((await readJsonFile('events.json'))[0].calendarEventId, 'untouched')
})

test('unsupported identity schema fails safely without overwriting original data', async () => {
  await writeJsonFile('artist-identities.json', { version: 99, artists: [] })
  await assert.rejects(migrateArtistIdentities(), /Unsupported/)
  assert.equal((await readJsonFile('artist-identities.json')).version, 99)
})

test('same-name imported artists with different Spotify IDs remain separate and name lookup is ambiguous', async () => {
  const records = [{ artist: 'Oasis', providerIds: { spotify: ['one'] } }, { artist: 'Oasis', providerIds: { spotify: ['two'] } }]
  await registerArtists(records, 'spotify')
  const artists = await registerArtists(records, 'spotify')
  assert.equal(artists.length, 2)
  assert.equal(identityForName(artists, 'Oasis'), null)
  assert.equal(searchIdentityForName(artists, 'Oasis').status, 'needs_review')
  await registerArtists(['Oasis'], 'search')
  assert.equal((await getArtistIdentities()).length, 2)
  mock([candidate('oasis', 'Oasis')])
  assert.equal((await resolveArtist(artists[0].id, key)).status, 'needs_review')
})

test('selection validates provider detail and persists canonical name, original name, aliases and ID', async () => {
  const result = await saveManualArtist({ name: 'Blink 182', selectionId: 'blink-id' }, key)
  assert.equal(result.identity.name, 'blink-182')
  assert.equal(result.identity.originalName, 'Blink 182')
  assert.equal(result.identity.status, 'verified')
  assert.deepEqual(result.identity.providerIds.ticketmaster, ['blink-id'])
  assert.equal(identityForName(await getArtistIdentities(), 'BLINK-182').id, result.identity.id)
  assert.deepEqual(await manualArtists.getAll(), ['Blink 182'])
  assert.ok(result.identity.image)
})

test('duplicate selections reuse the saved artist; aliases prevent duplicate manual additions', async () => {
  const first = await saveManualArtist({ name: 'Blink 182', selectionId: 'blink-id' }, key)
  const again = await saveManualArtist({ name: 'BLINK-182', selectionId: 'blink-id' }, key)
  assert.equal(again.duplicate, true)
  assert.equal(again.identity.id, first.identity.id)
  await saveManualArtist({ names: [' BLINK-182 ', 'Blink 182'] }, key)
  assert.equal((await manualArtists.getAll()).length, 1)
})

test('strict normalized duplicates and ignored/manual mutual exclusion remain consistent', async () => {
  await addManualArtist('OASIS')
  await addManualArtist(' oasis ')
  assert.deepEqual(await manualArtists.getAll(), ['OASIS'])
  await addIgnoredArtist('oasis')
  assert.deepEqual(await manualArtists.getAll(), [])
  assert.ok((await ignoredArtists.getAll()).includes('oasis'))
  await addManualArtist('Oasis')
  assert.equal((await ignoredArtists.getAll()).some(n => n.toLowerCase() === 'oasis'), false)
})

test('automatic resolution accepts only a unique exact candidate and caches its identifier', async () => {
  const artist = await one('BLINK-182')
  const resolved = await resolveArtist(artist.id, key)
  assert.equal(resolved.status, 'automatically_matched')
  assert.deepEqual(resolved.providerIds.ticketmaster, ['blink-id'])
  await resolveArtist(artist.id, key)
  assert.equal(requests.length, 1)
})

test('fuzzy candidates require review, including typos and punctuation variants', async () => {
  for (const [input, name] of [['Blink 182', 'blink-182'], ['Pink', 'P!NK'], ['Metalica', 'Metallica'], ['Red Hot Chilli Peppers', 'Red Hot Chili Peppers']]) {
    mock([candidate(`id-${input.replaceAll(' ', '-')}`, name)])
    const artist = (await registerArtists([input])).find(a => a.originalName === input)
    const result = await resolveArtist(artist.id, key)
    assert.equal(result.status, 'needs_review')
    assert.equal(result.providerIds.ticketmaster, undefined)
  }
})

test('identical-name candidates are ambiguous, not silently merged or resolved', async () => {
  mock([candidate('one', 'Oasis'), candidate('two', 'Oasis')])
  const result = await resolveArtist((await one('Oasis')).id, key)
  assert.equal(result.status, 'needs_review')
  assert.equal(result.candidates.length, 2)
})

test('candidate pagination is bounded and truncated results cannot auto-resolve', async () => {
  globalThis.fetch = async url => {
    const parsed = new URL(url); requests.push(parsed)
    return Response.json({ _embedded: { attractions: [candidate()] }, page: { totalPages: 10 } })
  }
  const result = await resolveArtist((await one()).id, key)
  assert.equal(result.status, 'needs_review')
  assert.equal(result.incomplete, true)
  assert.equal(requests.length, 2)
  assert.deepEqual(requests.map(r => r.searchParams.get('page')), ['0', '1'])
})

test('verified identity survives imports and resolution refresh', async () => {
  const artist = await one()
  await verifyArtist(artist.id, 'blink-id', key)
  mock([candidate('wrong', 'blink-182')])
  await registerArtists(['BLINK-182'], 'tautulli')
  const result = await resolveArtist(artist.id, key, { refresh: true })
  assert.equal(result.status, 'verified')
  assert.deepEqual(result.providerIds.ticketmaster, ['blink-id'])
})

test('a manual edit wins an in-flight automatic resolution', async () => {
  const artist = await one()
  let finish
  globalThis.fetch = async () => new Promise(resolve => { finish = resolve })
  const pending = resolveArtist(artist.id, key)
  while (!finish) await new Promise(resolve => setImmediate(resolve))
  await editArtist(artist.id, { manual: true })
  finish(Response.json({ _embedded: { attractions: [candidate()] }, page: { totalPages: 1 } }))
  const result = await pending
  assert.equal(result.manualOnly, true)
  assert.equal(result.status, 'unresolved')
  assert.equal(result.providerIds.ticketmaster, undefined)
})

test('test-deployment switch skips all startup background imports and tasks', async () => {
  const oldRuntime = process.env.NEXT_RUNTIME
  const oldSwitch = process.env.DISABLE_SCHEDULED_TASKS
  process.env.NEXT_RUNTIME = 'nodejs'
  process.env.DISABLE_SCHEDULED_TASKS = 'true'
  try { await (await import('../instrumentation.js')).register() }
  finally {
    if (oldRuntime === undefined) delete process.env.NEXT_RUNTIME; else process.env.NEXT_RUNTIME = oldRuntime
    if (oldSwitch === undefined) delete process.env.DISABLE_SCHEDULED_TASKS; else process.env.DISABLE_SCHEDULED_TASKS = oldSwitch
  }
})

test('correction replaces previous ID; explicit extra selection supports multiple provider IDs', async () => {
  const artist = await one()
  mock([candidate('one', 'First canonical'), candidate('two', 'Second canonical'), candidate('three', 'Third canonical')])
  await verifyArtist(artist.id, 'one', key)
  const corrected = await verifyArtist(artist.id, 'two', key)
  assert.deepEqual(corrected.providerIds.ticketmaster, ['two'])
  assert.equal(corrected.aliases.includes('First canonical'), false)
  const extra = await verifyArtist(artist.id, 'three', key, { additional: true })
  assert.deepEqual(extra.providerIds.ticketmaster, ['two', 'three'])
})

test('two existing artists cannot claim the same provider identity without explicit reconciliation', async () => {
  const artists = await registerArtists(['First', 'Second'])
  await verifyArtist(artists[0].id, 'blink-id', key)
  await assert.rejects(verifyArtist(artists[1].id, 'blink-id', key), /Already selected/)
  assert.equal((await getArtistIdentities())[1].status, 'unresolved')
})

test('explicit aliases resolve to one identity but cannot claim another artist name', async () => {
  const artists = await registerArtists(['Metalica', 'Oasis'])
  const edited = await editArtist(artists[0].id, { alias: 'Metallica' })
  assert.equal(identityForName(await getArtistIdentities(), 'METALLICA').id, edited.id)
  await assert.rejects(editArtist(edited.id, { alias: 'OASIS' }), /another artist/)
})

test('manual-only keeps the original name and prevents scheduled re-resolution', async () => {
  const artist = await one('Blink 182')
  await verifyArtist(artist.id, 'blink-id', key)
  const manual = await editArtist(artist.id, { manual: true })
  const count = requests.length
  await resolveArtist(artist.id, key)
  assert.equal(requests.length, count)
  assert.equal(manual.name, 'Blink 182')
  assert.equal(manual.providerIds.ticketmaster, undefined)
})

test('empty lookups are cached, expire, and can be retried explicitly', async () => {
  mock([])
  const artist = await one()
  assert.equal((await resolveArtist(artist.id, key)).status, 'unresolved')
  await resolveArtist(artist.id, key)
  assert.equal(requests.length, 1)
  mock()
  assert.equal((await resolveArtist(artist.id, key, { refresh: true })).status, 'automatically_matched')
  assert.equal(requests.length, 2)
})

test('persistent query cache and in-flight deduplication share requests across autocomplete and resolution', async () => {
  const result = await Promise.all([searchTicketmasterArtists('blink-182', key), searchTicketmasterArtists('BLINK-182', key)])
  assert.equal(requests.length, 1)
  assert.deepEqual(result[0].candidates, result[1].candidates)
  const artist = await one()
  await resolveArtist(artist.id, key)
  assert.equal(requests.length, 1)
  const stored = await readJsonFile('artist-discovery-cache.json')
  stored['search:blink-182'].expiresAt = 0
  await writeJsonFile('artist-discovery-cache.json', stored)
  await searchTicketmasterArtists('blink-182', key)
  assert.equal(requests.length, 2)
})

test('provider failures are not cached as no-match and never disclose credentials', async () => {
  globalThis.fetch = async () => new Response('secret body', { status: 503 })
  await assert.rejects(resolveArtist((await one()).id, key), /HTTP 503/)
  assert.deepEqual(await readJsonFile('artist-discovery-cache.json'), {})
  assert.equal((await getArtistIdentities())[0].checkedAt, undefined)
})

test('autocomplete API enforces minimum query length, exposes metadata and reuses cache', async () => {
  const bad = await searchApi(new Request('http://localhost/api/artists/search?q=a'))
  assert.equal(bad.status, 400)
  assert.equal(requests.length, 0)
  const res = await searchApi(new Request('http://localhost/api/artists/search?q=blink-182'))
  const body = await res.json()
  assert.equal(res.status, 200)
  assert.deepEqual(body.candidates[0].classification, ['Music', 'Rock'])
  assert.equal(body.candidates[0].upcomingEvents, 7)
  assert.equal(JSON.stringify(body).includes(key), false)
  assert.equal((await (await searchApi(new Request('http://localhost/api/artists/search?q=BLINK-182'))).json()).cached, true)
  assert.equal(requests.length, 1)
})

test('manual and identity API selection, alias editing and bulk resolution work through persisted records', async () => {
  const req = body => new Request('http://localhost/api/artists', { method: 'POST', body: JSON.stringify(body) })
  const selected = await manualApi(req({ name: 'Blink 182', selectionId: 'blink-id' }))
  assert.equal(selected.status, 200)
  const artist = (await selected.json()).identity
  const alias = await identityApi(req({ action: 'alias', id: artist.id, alias: 'Blink182' }))
  assert.equal(alias.status, 200)
  assert.ok((await alias.json()).identity.aliases.includes('Blink182'))
  const bulk = await identityApi(req({ action: 'bulk' }))
  assert.equal(bulk.status, 200)
  assert.equal((await bulk.json()).remaining, 0)
})

test('Spotify imports retain source identifier and artwork without implying a Ticketmaster identity', async () => {
  globalThis.fetch = async () => Response.json({ items: [{ id: 'spotify-one', name: 'Coldplay', images: [{ url: 'https://example.test/coldplay.jpg' }], popularity: 90 }] })
  const records = await getSpotifyTopArtists('mock-token')
  const imported = await registerArtists(records, 'spotify')
  assert.deepEqual(imported[0].providerIds.spotify, ['spotify-one'])
  assert.equal(imported[0].providerIds.ticketmaster, undefined)
  assert.equal(imported[0].status, 'unresolved')
  assert.equal(imported[0].image, 'https://example.test/coldplay.jpg')
})

test('autocomplete debounce cancels pending work and blocks stale results even if fetch ignores cancellation', async () => {
  let callback, delay, cleared = 0, calls = 0, finish, signal
  const results = []
  const options = { setTimer: (fn, ms) => { callback = fn; delay = ms; return 123 }, clearTimer: () => { cleared++ },
    fetchImpl: async (url, opts) => { calls++; signal = opts.signal; return new Promise(resolve => { finish = resolve }) } }
  scheduleArtistLookup('a', r => results.push(r), options)
  assert.equal(callback, undefined)
  const cancel = scheduleArtistLookup('Blink 182', r => results.push(r), options)
  assert.equal(delay, 350)
  const pending = callback()
  cancel()
  assert.equal(signal.aborted, true)
  finish(Response.json({ candidates: [candidate()] }))
  await pending
  assert.equal(calls, 1)
  assert.equal(cleared, 1)
  assert.deepEqual(results, [])
})

test('autocomplete reports API errors and returns current-query results', async () => {
  let callback
  const results = []
  const options = { setTimer: fn => { callback = fn }, clearTimer: () => {}, fetchImpl: async () => Response.json({ error: 'Configure an API key' }, { status: 400 }) }
  scheduleArtistLookup('Oasis', r => results.push(r), options)
  await callback()
  assert.equal(results[0].error, 'Configure an API key')
  assert.equal(results[0].query, 'Oasis')
  options.fetchImpl = async () => Response.json({ candidates: [candidate('oasis', 'Oasis')] })
  scheduleArtistLookup('Oasis', r => results.push(r), options)
  await callback()
  assert.equal(results[1].candidates[0].name, 'Oasis')
})

test('canonical aliases deduplicate combined lists and keep saved/ignored artists mutually exclusive', async () => {
  await saveManualArtist({ name: 'Blink 182', selectionId: 'blink-id' }, key)
  await writeJsonFile('settings.json', { artistSource: 'none', eventSearchTerms: ['long_term'] })
  await writeJsonFile('top-artists-cache.json', { long_term: { cachedAt: Date.now(), artists: [{ artist: 'blink-182' }] } })
  assert.deepEqual(await getCombinedArtistList(), ['blink-182'])
  await addIgnoredArtist('BLINK-182')
  assert.deepEqual(await manualArtists.getAll(), [])
  assert.deepEqual(await getCombinedArtistList(), [])
  await addManualArtist('Blink 182')
  assert.deepEqual(await ignoredArtists.getAll(), ['Various Artists'])
  assert.deepEqual(await getCombinedArtistList(), ['blink-182'])
})

test('expired automatic matches discard stale canonical metadata when resolution no longer confirms it', async () => {
  const artist = await one('BLINK-182')
  await resolveArtist(artist.id, key)
  mock([])
  const retried = await resolveArtist(artist.id, key, { refresh: true })
  assert.equal(retried.status, 'unresolved')
  assert.equal(retried.name, 'BLINK-182')
  assert.deepEqual(retried.aliases, [])
  assert.equal(retried.providerIds.ticketmaster, undefined)
})

// Last: exercising a real shared-client quota cooldown intentionally stops
// subsequent requests in this process. No live HTTP or actual wait is used.
test('artist autocomplete shares the global 429 cooldown and does not cache a failed lookup', async () => {
  let calls = 0
  globalThis.fetch = async () => { calls++; return new Response('', { status: 429, headers: { 'Retry-After': '300' } }) }
  const res = await searchApi(new Request('http://localhost/api/artists/search?q=Oasis'))
  assert.equal(res.status, 429)
  await assert.rejects(searchTicketmasterArtists('Metallica', key), /cooldown/)
  assert.equal(calls, 1)
  assert.deepEqual(await readJsonFile('artist-discovery-cache.json'), {})
})
