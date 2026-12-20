// A show's time is stored two ways on each date entry:
//   date                  the actual instant (ISO string), for calendars,
//                         sorting and expiry
//   localDate, localTime  what the venue's own clock and calendar say
//                         (YYYY-MM-DD, HH:MM), for display and matching
//   timeZone              the venue's IANA zone, when the source gives one
// Date-only listings have no localTime. Entries saved before these fields
// existed only have `date`, and are read on the server's clock.
//
// No Node-only imports: the Events tab uses this in the browser.

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const LISTED_PATTERN =
  /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i

const pad = n => String(n).padStart(2, '0')

function validTimeZone(timeZone) {
  if (!timeZone) return undefined
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return timeZone
  } catch {
    return undefined
  }
}

// Calendar date and clock time of an instant, in `timeZone` or else on this
// machine's clock.
function clockParts(instant, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    })
      .formatToParts(instant)
      .map(p => [p.type, p.value])
  )
  return {
    localDate: `${parts.year}-${parts.month}-${parts.day}`,
    localTime: `${parts.hour}:${parts.minute}`
  }
}

// The instant at which clocks in `timeZone` read this date and time.
function zonedToInstant(localDate, localTime, timeZone) {
  const wanted = Date.parse(`${localDate}T${localTime}:00Z`)
  const offsetAt = ms => {
    const p = clockParts(new Date(ms), timeZone)
    return Date.parse(`${p.localDate}T${p.localTime}:00Z`) - ms
  }
  // Second pass settles the offset when the first guess lands across a DST
  // change from the answer.
  const guess = wanted - offsetAt(wanted)
  return new Date(wanted - offsetAt(guess))
}

/**
 * Builds a date entry's time fields from whatever a source provides.
 * @param {object} source
 * @param {string} [source.localDate] venue calendar date, YYYY-MM-DD
 * @param {string} [source.localTime] venue clock time, HH:MM[:SS]; leave out
 *   for date-only listings
 * @param {string} [source.dateTime] the actual instant, with offset
 * @param {string} [source.timeZone] IANA zone of the venue
 * @returns {{date: Date, localDate: string, localTime?: string,
 *   timeZone?: string}|null} null if there's no usable date
 */
export function buildStart({ localDate, localTime, dateTime, timeZone }) {
  const zone = validTimeZone(timeZone)
  let instant = dateTime ? new Date(dateTime) : null
  if (instant && isNaN(instant)) instant = null

  let day = localDate
  let time = /^\d{2}:\d{2}/.test(localTime || '')
    ? localTime.slice(0, 5)
    : undefined
  if (instant && (!day || !time)) {
    const parts = clockParts(instant, zone)
    day ||= parts.localDate
    time ||= parts.localTime
  }
  if (!DATE_PATTERN.test(day || '')) return null

  // Without a zone the listed clock time is read on the server's clock.
  // Date-only listings get local midnight, never UTC midnight.
  const date =
    instant ||
    (time && zone
      ? zonedToInstant(day, time, zone)
      : new Date(`${day}T${time || '00:00'}:00`))
  if (isNaN(date)) return null

  return {
    date,
    localDate: day,
    ...(time ? { localTime: time } : {}),
    ...(zone ? { timeZone: zone } : {})
  }
}

/**
 * `buildStart` for sources that give a single string: "2027-06-13",
 * "2027-06-13T20:00:00" (venue clock) or the same with an offset.
 */
export function parseListedStart(value, timeZone) {
  const match = LISTED_PATTERN.exec(String(value || '').trim())
  if (!match) return null
  const [, localDate, localTime, offset] = match
  if (!offset) return buildStart({ localDate, localTime, timeZone })
  const dateTime = String(value).trim().replace(' ', 'T')
  // With an offset the instant is certain; the venue's clock comes from its
  // zone if we have one, else from the clock time as written.
  return validTimeZone(timeZone)
    ? buildStart({ dateTime, timeZone })
    : buildStart({ dateTime, localDate, localTime })
}

/** The time fields to copy onto a stored date entry. */
export function timeFields({ localDate, localTime, timeZone }) {
  return {
    ...(localDate ? { localDate } : {}),
    ...(localTime ? { localTime } : {}),
    ...(timeZone ? { timeZone } : {})
  }
}

/**
 * The calendar day (YYYY-MM-DD) of a show at its venue, falling back to this
 * machine's calendar day for entries without `localDate`.
 * @param {object|Date|string} entry a date entry, parsed event, or bare date
 */
export function venueDay(entry) {
  if (entry?.localDate) return entry.localDate
  const value = entry?.date ?? entry
  const d = new Date(value)
  if (isNaN(d)) return String(value)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export const isDateOnly = entry => !!entry?.localDate && !entry.localTime

/**
 * Date-only listings used to be saved as midnight UTC, which west of UTC
 * lands on the previous day. This is the day such a save would have been
 * filed under, for matching a date-only listing against older data.
 * @returns {string|null} null if it is the same day anyway
 */
export function legacyDateOnlyDay(listing) {
  if (!listing?.localDate) return null
  const day = venueDay(new Date(`${listing.localDate}T00:00:00Z`))
  return day === listing.localDate ? null : day
}

/** Whether a stored entry is such a midnight-UTC save of `localDate`. */
export function isUtcMidnightOf(entry, localDate) {
  return (
    !entry.localDate &&
    !!localDate &&
    new Date(entry.date).getTime() === Date.parse(`${localDate}T00:00:00Z`)
  )
}

// A Date whose UTC fields read as the venue's clock, so it can be formatted
// with timeZone 'UTC' and come out the same on any machine.
function venueClock(entry) {
  if (entry.localDate) {
    return new Date(`${entry.localDate}T${entry.localTime || '00:00'}:00Z`)
  }
  const d = new Date(entry.date)
  return new Date(
    Date.UTC(
      d.getFullYear(),
      d.getMonth(),
      d.getDate(),
      d.getHours(),
      d.getMinutes()
    )
  )
}

/** e.g. "Sun, Jun 13", or with `{month: 'numeric'}`, "Sun, 6/13" */
export function formatVenueDate(entry, { month = 'short' } = {}) {
  const d = venueClock(entry)
  if (isNaN(d)) return String(entry.date)
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month,
    day: 'numeric'
  }).format(d)
}

/** e.g. "8pm" or "8:30pm"; empty for date-only listings */
export function formatVenueTime(entry) {
  const d = venueClock(entry)
  if (isNaN(d) || isDateOnly(entry)) return ''
  const hours = d.getUTCHours()
  const minutes = d.getUTCMinutes()
  return `${hours % 12 || 12}${minutes ? `:${pad(minutes)}` : ''}${hours >= 12 ? 'pm' : 'am'}`
}

/**
 * When a date stops being upcoming: its start time, or for a date-only
 * listing the end of that day at the venue.
 */
export function expiresAt(entry) {
  if (!isDateOnly(entry)) return new Date(entry.date)
  const end = nextDay(entry.localDate)
  return entry.timeZone
    ? zonedToInstant(end, '00:00', entry.timeZone)
    : new Date(`${end}T00:00:00`)
}

/** YYYY-MM-DD following `day`, for all-day calendar entries' end date. */
export function nextDay(day) {
  const next = new Date(`${day}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return next.toISOString().slice(0, 10)
}
