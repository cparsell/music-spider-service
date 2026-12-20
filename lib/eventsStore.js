import { randomUUID } from 'crypto'
import { formatAddress } from './formatAddress.js'
import { readJsonFile, writeJsonFile, withLock } from './jsonStore.js'
import { stringSimilarity } from './common.js'
import { generateCardGradient } from './cardGradient.js'
import {
  venueDay,
  timeFields,
  isDateOnly,
  isUtcMidnightOf,
  expiresAt
} from './venueTime.js'

const EVENTS_FILE = 'events.json'
export const NEW_EVENT_THRESHOLD_DAYS = 14
const TITLE_SIMILARITY_THRESHOLD = 0.65

/**
 * Returns events with a boolean `isNew` added to each date entry, plus a
 * separate event-level `isNew` for the event title/card as a whole. These
 * are independent: the event-level flag reflects only whether the
 * *event itself* was newly created (`createdAt`), so a newly-announced
 * extra night on a show we already knew about marks just that date - not
 * the title - as new.
 *
 * A date entry gets `foundAt` (and so can only be `isNew`) if it was
 * added to an event that already had at least one other date - i.e. a
 * newly-announced night was added. The very first date of a brand-new event
 * doesn't get one, since flagging it individually would just be redundant
 * with the event-level badge - see `createdAt` in `upsertEvent`.
 *
 * If every event comes out new, every event's `isNew` is forced back to
 * false instead. This is meant for when the store was empty before this
 * search (a brand-new event is the only way to get `isNew`, and a date can
 * only get it by being added to an event that already existed) - i.e. a
 * first-ever search, where "new" is meaningless since there's nothing to
 * compare against and a 100%-badged list conveys no information.
 * @param {*} events
 * @returns
 */
export function attachIsNew(events) {
  const cutoff = Date.now() - NEW_EVENT_THRESHOLD_DAYS * 24 * 60 * 60 * 1000
  const flagged = events.map(e => {
    const dates = (e.dates || []).map(d => ({
      ...d,
      isNew: !!d.foundAt && new Date(d.foundAt).getTime() >= cutoff
    }))
    const isNew = !!e.createdAt && new Date(e.createdAt).getTime() >= cutoff
    return { ...e, dates, isNew }
  })

  if (flagged.length > 0 && flagged.every(e => e.isNew)) {
    return flagged.map(e => ({ ...e, isNew: false }))
  }
  return flagged
}

const sharesUrl = (entry, incoming) =>
  (incoming.urls || []).some(i => (entry.urls || []).some(u => u.url === i.url))

// The stored date entry that is the same night as `incoming`: same calendar
// day at the venue. Failing that, an older date-only save that was filed a day
// early (midnight UTC); since a real evening show can also fall on midnight
// UTC, a timed listing has to share a link to claim one.
function findSameNight(dates, incoming) {
  const day = venueDay(incoming)
  return (
    dates.find(d => venueDay(d) === day) ||
    dates.find(
      d =>
        isUtcMidnightOf(d, incoming.localDate) &&
        (isDateOnly(incoming) || sharesUrl(d, incoming))
    )
  )
}

// How much a date entry knows about when the show starts.
function timeRank(entry) {
  if (isDateOnly(entry)) return 0
  if (!entry.localDate) return 1 // saved before venue times were stored
  return entry.timeZone ? 3 : 2
}

// Brings a rediscovered date up to date in place. A vaguer listing never
// replaces a fuller one, and an equally full one only does if it is the same
// listing (shares a link), so two sources that disagree don't take turns.
function refreshTime(entry, incoming, date) {
  if (!incoming.localDate) return
  const rank = timeRank(incoming)
  const stored = timeRank(entry)
  if (
    !isUtcMidnightOf(entry, incoming.localDate) &&
    !(rank > stored) &&
    !(rank === stored && sharesUrl(entry, incoming))
  ) {
    return
  }
  delete entry.localTime
  delete entry.timeZone
  Object.assign(entry, { date }, timeFields(incoming))
}

function normalize(str) {
  return (str || '').trim().toLowerCase()
}

// Sources spell the same name differently in punctuation only - curly vs
// straight apostrophes ("Pier 48\u2019s" vs "Pier 48's"), "&" vs "and",
// accents - so compare names with all of that stripped out.
export function normalizeName(str) {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '')
}
const normalizeVenue = normalizeName

// Same venue, allowing one source to drop or add a word ("Fillmore" vs "The
// Fillmore"). The containment test needs a few characters to count, so a
// very short name can't match everything.
export function isSameVenueName(a, b) {
  const na = normalizeVenue(a)
  const nb = normalizeVenue(b)
  if (!na || !nb || na === 'tba' || nb === 'tba') return false
  if (na === nb) return true
  const [short, long] = na.length <= nb.length ? [na, nb] : [nb, na]
  return short.length >= 6 && long.includes(short)
}

function sharesAct(a, b) {
  const actsB = new Set((b.acts || []).map(normalizeName))
  return (a.acts || []).some(act => actsB.has(normalizeName(act)))
}

// Sources sometimes list an unannounced venue as just "TBA", then later
// fill in more detail (e.g. "TBA - San Francisco") once it's announced.
// Used to decide whether an existing event's venue should be replaced
// by a more specific value once one arrives - deliberately broad (any
// "TBA*" string will be counted as upgradeable), unlike `isBareTbaVenue`
// below.
function isPlaceholderVenue(venue) {
  return normalize(venue).startsWith('tba')
}

// Only a completely bare "TBA" - no further detail - is a wildcard for
// *grouping* purposes. Two different unannounced shows in the same city
// should not be treated as the same event just because neither has a venue yet.
function isBareTbaVenue(venue) {
  return normalize(venue) === 'tba'
}

// Titles count as the same event if one is a substring of the other
// (handles a source dropping/adding a suffix across nights, e.g. "Portola"
// vs "Portola Day 1", which the similarity ratio below scores low on since
// it penalizes length differences rather than rewarding containment) or if
// they're a close-enough edit-distance match (e.g. "Portola Day 1" vs
// "Portola Day 2").
function isSameEventTitle(a, b) {
  const na = normalize(a)
  const nb = normalize(b)
  if (!na || !nb) return false
  if (na.includes(nb) || nb.includes(na)) return true
  return stringSimilarity(na, nb) >= TITLE_SIMILARITY_THRESHOLD
}

// The URLs provided by event APIs are specific to each event listing
// (e.g. Ticketmaster's/RA's own per-event ID), so if the incoming result
// shares a URL with any date already stored on this event, it's
// definitely the same event so this skips the title/acts/venue checks.
function hasMatchingUrl(existing, incoming) {
  const incomingUrls = new Set((incoming.urls || []).map(u => u.url))
  return (existing.dates || []).some(d =>
    (d.urls || []).some(u => incomingUrls.has(u.url))
  )
}

// Two results belong to the same event *series* (e.g. a multi-night run) if
// - they share a source URL (see `hasMatchingUrl`),
// - they have a similar-enough title,
// - share at least one act, AND
// - are at the same venue (or one/both venues are still a bare "TBA" placeholder)
// regardless of which night, so every date gets grouped under one entry instead of
// creating a separate card per night. The title check guards against two
// unrelated shows that are still both unannounced ("TBA") and happen to
// share a single guest act, which title+venue alone can't catch since
// neither has distinguishing venue info yet.
function isSameEventGroup(a, b) {
  if (hasMatchingUrl(a, b)) return true
  if (!sharesAct(a, b)) return false

  // Same artist, same venue, same night is the same show even when the
  // sources title it completely differently ("Four Tet (4 HR Set)" on
  // Resident Advisor vs "Four Tet at Pier 48's Shed A" on JamBase), so this
  // is checked before the title test below.
  if (
    isSameVenueName(a.venue, b.venue) &&
    findSameNight(a.dates || [], b)
  ) {
    return true
  }

  // Same event title?
  if (!isSameEventTitle(a.eName, b.eName)) return false

  // Both venues show TBA? TRUE
  if (isBareTbaVenue(a.venue) || isBareTbaVenue(b.venue)) return true

  // Venue names the same?
  return normalizeVenue(a.venue) === normalizeVenue(b.venue)
}

export async function getEvents() {
  return readJsonFile(EVENTS_FILE, [])
}

/**
 * Returns the stored events with each event's `dates` trimmed down to only future
 * dates (ignoring events now past), dropping events with no upcoming dates left,
 * sorted by soonest first, with `isNew` attached (see `attachIsNew`) so the
 * email/webhook digests can flag recently-found events the same way the web
 * UI does.
 */
export async function getUpcomingEvents() {
  return attachIsNew(pruneExpiredEvents(await getEvents()))
}

/**
 * Adds a new event date, grouping it under an existing event (same venue,
 * shared act) instead of creating a duplicate entry. Each stored event has
 * a `dates` array - one entry per night, each with its own ticket URLs - so
 * a multi-night run at the same venue shows as one card with a date/link
 * per night rather than several separate cards. A brand-new event is
 * stamped with `createdAt`; a new night added to an event that already had
 * at least one date is stamped with its own `foundAt` instead (see
 * `attachIsNew`).
 * @param {object} event {eName, venue, city, date, localDate, localTime,
 *   timeZone, acts, urls: [{name, url}], image, address, source} - the venue
 *   time fields are described in lib/venueTime.js.
 *   `source` is optional; 'manual' marks a user-entered event.
 * @returns {object} { events, isNewDate, eventId, date, eventSnapshot } -
 *   `isNewDate` tells the caller whether this call actually created a new
 *   date entry (vs. just merging URLs into one that already existed), which
 *   is what determines whether it should be synced to Google Calendar.
 */
export async function upsertEvent(event) {
  return withLock(EVENTS_FILE, async () => {
    const events = await readJsonFile(EVENTS_FILE, [])
    const existing = events.find(e => isSameEventGroup(e, event))
    let isNewDate = false
    let eventId
    // Stored as a string, which is also what callers get back to identify the
    // entry by.
    const date = new Date(event.date).toISOString()

    if (existing) {
      eventId = existing.id
      const existingDate = findSameNight(existing.dates, event)
      if (existingDate) {
        // Before merging URLs, so "same listing" compares against what was
        // already stored.
        refreshTime(existingDate, event, date)
        // Deduped on the URL rather than the source name: one show can have
        // several distinct listings from the *same* source (Ticketmaster
        // sells VIP/hospitality packages as separate events alongside the
        // ordinary ticket), and matching on the name kept only one and dropped
        // the rest.
        for (const urlEntry of event.urls || []) {
          const known = existingDate.urls.find(u => u.url === urlEntry.url)
          if (!known) existingDate.urls.push(urlEntry)
          // Sale status and windows change over time (onsale -> offsale,
          // presales opening), so refresh them.
          else {
            if (urlEntry.status) known.status = urlEntry.status
            if (urlEntry.sales) known.sales = urlEntry.sales
          }
        }
      } else {
        existing.dates.push({
          date,
          ...timeFields(event),
          urls: event.urls || [],
          calendarEventId: null,
          foundAt: new Date().toISOString()
        })
        isNewDate = true
      }
      existing.dates.sort((a, b) => new Date(a.date) - new Date(b.date))
      existing.image ||= event.image
      existing.address = formatAddress(existing.address) || event.address
      // Prefer a more specific venue once one arrives, since the group may
      // have started out matched on a "TBA" placeholder.
      if (isPlaceholderVenue(existing.venue) && event.venue) {
        existing.venue = event.venue
      }
      // Union of acts across nights, in case the lineup varies slightly.
      existing.acts = [
        ...new Set([...(existing.acts || []), ...(event.acts || [])])
      ]
    } else {
      eventId = randomUUID()
      isNewDate = true
      events.push({
        id: eventId,
        eName: event.eName,
        venue: event.venue,
        city: event.city,
        acts: event.acts || [],
        image: event.image,
        address: event.address,
        favorite: false,
        // Fallback fill for cards with no image; generated once here so it
        // stays the same on every render (see lib/cardGradient.js).
        ...(event.image ? {} : { gradient: generateCardGradient() }),
        ...(event.source ? { source: event.source } : {}),
        createdAt: new Date().toISOString(),
        dates: [
          {
            date,
            ...timeFields(event),
            urls: event.urls || [],
            calendarEventId: null
          }
        ]
      })
    }

    await writeJsonFile(EVENTS_FILE, events)
    const eventSnapshot = events.find(e => e.id === eventId)
    return {
      events,
      isNewDate,
      eventId,
      // The entry's own value, which differs from `date` if it wasn't replaced.
      date: findSameNight(eventSnapshot.dates, event)?.date ?? date,
      eventSnapshot
    }
  })
}

/**
 * Brings `upsertEvent` results for newly added dates up to date. A later result
 * in the same search can fill in an entry's start time, which changes the
 * `date` that calendar sync identifies it by.
 * @param {object[]} added upsertEvent results with `isNewDate`
 */
export async function refreshNewDates(added) {
  const events = await getEvents()
  return added.map(result => {
    const entry = result.eventSnapshot.dates.find(d => d.date === result.date)
    const event = events.find(e => e.id === result.eventId)
    const current = event?.dates.find(d => venueDay(d) === venueDay(entry))
    return current
      ? { ...result, date: current.date, eventSnapshot: event }
      : result
  })
}

/**
 * Records the Google Calendar event ID created for a specific date entry,
 * so a later search doesn't create a duplicate calendar event for it.
 */
export async function setDateCalendarEventId(eventId, date, calendarEventId) {
  return withLock(EVENTS_FILE, async () => {
    const events = await readJsonFile(EVENTS_FILE, [])
    const event = events.find(e => e.id === eventId)
    const dateEntry = event?.dates.find(d => d.date === date)
    if (dateEntry) dateEntry.calendarEventId = calendarEventId
    await writeJsonFile(EVENTS_FILE, events)
    return events
  })
}

/**
 * Toggles `favorite` for an event
 */
export async function toggleEventFavorite(eventId) {
  console.info(`Toggling favorite for ${eventId}`)
  return withLock(EVENTS_FILE, async () => {
    const events = await readJsonFile(EVENTS_FILE, [])
    const event = events.find(e => e.id === eventId)
    if (event) event.favorite = !event.favorite
    await writeJsonFile(EVENTS_FILE, events)
    return events
  })
}

/**
 * Same as `setDateCalendarEventId`, but for CalDAV syncs - kept in a
 * separate field since a date can be synced to Google Calendar and a CalDAV
 * calendar independently of each other, and they shouldn't overwrite one
 * another's "already synced" marker.
 */
export async function setDateCalDavEventId(eventId, date, caldavEventId) {
  return withLock(EVENTS_FILE, async () => {
    const events = await readJsonFile(EVENTS_FILE, [])
    const event = events.find(e => e.id === eventId)
    const dateEntry = event?.dates.find(d => d.date === date)
    if (dateEntry) dateEntry.caldavEventId = caldavEventId
    await writeJsonFile(EVENTS_FILE, events)
    return events
  })
}

export async function removeEvent(id) {
  return withLock(EVENTS_FILE, async () => {
    const events = (await readJsonFile(EVENTS_FILE, [])).filter(
      e => e.id !== id
    )
    await writeJsonFile(EVENTS_FILE, events)
    return events
  })
}

export function pruneExpiredEvents(events) {
  const now = new Date()
  return events
    .map(e => ({
      ...e,
      dates: (e.dates || []).filter(d => expiresAt(d) >= now)
    }))
    .filter(e => e.dates.length > 0)
    .sort((a, b) => new Date(a.dates[0].date) - new Date(b.dates[0].date))
}

export async function pruneAndSaveExpiredEvents() {
  return withLock(EVENTS_FILE, async () => {
    const events = pruneExpiredEvents(await readJsonFile(EVENTS_FILE, []))
    await writeJsonFile(EVENTS_FILE, events)
    return events
  })
}
