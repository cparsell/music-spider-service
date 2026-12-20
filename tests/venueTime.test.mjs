import assert from 'node:assert/strict'
import { after, beforeEach, describe, test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const dataDir = await mkdtemp(path.join(os.tmpdir(), 'music-spider-time-'))
process.env.DATA_DIR = dataDir
const { writeJsonFile } = await import('../lib/jsonStore.js')
const { searchTMLoop } = await import('../app/api/events/ticketmaster/route.js')
const { parseJamBaseEvent } = await import('../lib/jambase.js')
const {
  upsertEvent,
  getEvents,
  pruneExpiredEvents,
  refreshNewDates,
  setDateCalendarEventId
} = await import('../lib/eventsStore.js')
const { ignoredEvents, isIgnored } = await import('../lib/ignoredEvents.js')
const { buildStart, parseListedStart, formatVenueDate, formatVenueTime } =
  await import('../lib/venueTime.js')
const { buildEventsEmailHtml } = await import('../lib/emailTemplate.js')
const { buildEventsSummaryText } = await import('../lib/webhookNotifier.js')

const artist = 'blink-182'
const originalFetch = globalThis.fetch
const originalTz = process.env.TZ

// A Milan show: 20:30 on the venue's clock is 18:30Z.
const START = {
  localDate: '2027-06-13',
  localTime: '20:30:00',
  dateTime: '2027-06-13T18:30:00Z'
}

async function ticketmaster(start = START) {
  globalThis.fetch = async () =>
    Response.json({
      page: { totalPages: 1 },
      _embedded: {
        events: [
          {
            id: 'milan',
            name: 'BLINK 182',
            url: 'https://example.test/tm/milan',
            dates: { start },
            _embedded: {
              attractions: [{ id: 'a', name: artist }],
              venues: [{ name: 'Ippodromo San Siro', timezone: 'Europe/Rome' }]
            }
          }
        ]
      }
    })
  const [event] = await searchTMLoop([artist])
  return event
}

const jambase = (startDate = '2027-06-13T20:30:00') =>
  parseJamBaseEvent(
    {
      name: 'blink-182 at Ippodromo San Siro',
      startDate,
      url: 'https://example.test/jambase/milan',
      performer: [{ name: artist }],
      location: {
        name: 'Ippodromo San Siro',
        address: { 'x-timezone': 'Europe/Rome' }
      }
    },
    new Set(['blink 182'])
  )

// What versions before venue times saved: the venue's clock read as server
// time, and date-only listings as midnight UTC.
const oldShow = (date, url = 'https://example.test/tm/milan') => ({
  id: 'old',
  eName: 'BLINK 182',
  venue: 'Ippodromo San Siro',
  acts: [artist],
  createdAt: '2026-01-01T00:00:00.000Z',
  dates: [
    {
      date: new Date(date).toISOString(),
      urls: [{ name: 'Ticketmaster', url }],
      calendarEventId: 'google-id',
      caldavEventId: 'caldav-id'
    }
  ]
})

beforeEach(async () => {
  await writeJsonFile('settings.json', {
    ticketmasterApiKey: 'mock-key-never-use-live'
  })
  await writeJsonFile('events.json', [])
  await writeJsonFile('ignored-events.json', [])
  await writeJsonFile('ticketmaster-attraction-ids.json', {
    [artist]: { attractionId: 'a', cachedAt: Date.now() }
  })
})

after(async () => {
  globalThis.fetch = originalFetch
  if (originalTz === undefined) delete process.env.TZ
  else process.env.TZ = originalTz
  await rm(dataDir, { recursive: true, force: true })
})

for (const serverZone of ['UTC', 'America/Chicago', 'America/Los_Angeles']) {
  describe(`server on ${serverZone}`, () => {
    beforeEach(() => {
      process.env.TZ = serverZone
    })

    test('Ticketmaster keeps the real instant and the venue clock', async () => {
      const event = await ticketmaster()
      assert.equal(event.date.toISOString(), '2027-06-13T18:30:00.000Z')
      assert.equal(event.localDate, '2027-06-13')
      assert.equal(event.localTime, '20:30')
      assert.equal(event.timeZone, 'Europe/Rome')
      await upsertEvent(event)
      const events = await getEvents()
      assert.equal(formatVenueDate(events[0].dates[0]), 'Sun, Jun 13')
      assert.equal(formatVenueTime(events[0].dates[0]), '8:30pm')
      assert.match(buildEventsEmailHtml(events), /Sun, Jun 13<\/strong> 8:30pm/)
      assert.match(buildEventsSummaryText(events), /Sun Jun 13/)
    })

    test('an old saved show is updated in place when rediscovered', async () => {
      await writeJsonFile('events.json', [oldShow('2027-06-13T20:30:00')])
      // A different source, so no link in common.
      for (const found of [jambase(), await ticketmaster()]) {
        assert.equal((await upsertEvent(found)).isNewDate, false)
      }
      const [event] = await getEvents()
      assert.equal(event.dates.length, 1)
      const [date] = event.dates
      assert.equal(date.date, '2027-06-13T18:30:00.000Z')
      assert.equal(date.localTime, '20:30')
      assert.equal(date.timeZone, 'Europe/Rome')
      assert.equal(date.calendarEventId, 'google-id')
      assert.equal(date.caldavEventId, 'caldav-id')
    })

    test('the same show from two sources has one date', async () => {
      const first = await upsertEvent(await ticketmaster())
      const second = await upsertEvent(jambase())
      assert.equal(first.isNewDate, true)
      assert.equal(second.isNewDate, false)
      assert.equal(second.date, first.date)
      const [event] = await getEvents()
      assert.equal(event.dates.length, 1)
      assert.equal(event.dates[0].urls.length, 2)
    })

    test('a late show stays on its venue day', async () => {
      // 23:30 on the 13th in Los Angeles is the 14th in UTC.
      const late = buildStart({
        localDate: '2027-06-13',
        localTime: '23:30',
        timeZone: 'America/Los_Angeles'
      })
      assert.equal(late.date.toISOString(), '2027-06-14T06:30:00.000Z')
      const show = {
        eName: 'Late',
        venue: 'The Room',
        acts: [artist],
        urls: []
      }
      await upsertEvent({ ...show, ...late })
      const again = await upsertEvent({
        ...show,
        ...parseListedStart('2027-06-13T22:00:00')
      })
      assert.equal(again.isNewDate, false)
    })

    test('an ignored show stays ignored', async () => {
      // Keys as written for entries saved before venue times.
      const timed = oldShow('2027-06-13T20:30:00')
      await ignoredEvents.addDates(timed, timed.dates)
      let keys = new Set(await ignoredEvents.getAll())
      assert.equal(isIgnored(keys, await ticketmaster()), true)

      await writeJsonFile('ignored-events.json', [])
      const dateOnly = oldShow('2027-06-13')
      await ignoredEvents.addDates(dateOnly, dateOnly.dates)
      keys = new Set(await ignoredEvents.getAll())
      assert.equal(
        isIgnored(keys, await ticketmaster({ localDate: '2027-06-13' })),
        true
      )
    })

    test('a date-only listing never shows as the previous day', async () => {
      const event = await ticketmaster({
        localDate: '2027-06-13',
        dateTime: '2027-06-12T22:00:00Z',
        timeTBA: true
      })
      assert.equal(event.localTime, undefined)
      assert.equal(formatVenueDate(event), 'Sun, Jun 13')
      assert.equal(formatVenueTime(event), '')
      assert.equal(formatVenueDate(jambase('2027-06-13')), 'Sun, Jun 13')
    })

    test('an old midnight-UTC date-only save is corrected, not duplicated', async () => {
      await writeJsonFile('events.json', [oldShow('2027-06-13')])
      const result = await upsertEvent(
        await ticketmaster({ localDate: '2027-06-13' })
      )
      assert.equal(result.isNewDate, false)
      const [event] = await getEvents()
      assert.equal(event.dates.length, 1)
      assert.equal(event.dates[0].localDate, '2027-06-13')
      assert.equal(event.dates[0].calendarEventId, 'google-id')
    })

    test('a vaguer listing does not replace a known start time', async () => {
      await upsertEvent(await ticketmaster())
      await upsertEvent(jambase('2027-06-13'))
      const [event] = await getEvents()
      assert.equal(event.dates.length, 1)
      assert.equal(event.dates[0].localTime, '20:30')
    })

    test('a new date given a time later in the same search can still be synced', async () => {
      const added = await upsertEvent(
        await ticketmaster({ localDate: '2027-06-13' })
      )
      await upsertEvent(jambase())
      const [current] = await refreshNewDates([added])
      assert.equal(current.date, '2027-06-13T18:30:00.000Z')
      await setDateCalendarEventId(current.eventId, current.date, 'google-id')
      assert.equal((await getEvents())[0].dates[0].calendarEventId, 'google-id')
    })

    test('a date-only show is kept until its day ends at the venue', () => {
      const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Rome'
      }).format(new Date())
      const entry = buildStart({ localDate: today, timeZone: 'Europe/Rome' })
      assert.equal(pruneExpiredEvents([{ dates: [entry] }]).length, 1)
    })
  })
}

test('listed times without a timezone keep their clock time', () => {
  const start = parseListedStart('2027-06-13T20:00:00.000')
  assert.equal(start.localTime, '20:00')
  assert.equal(start.timeZone, undefined)
  assert.equal(formatVenueTime(start), '8pm')
})
