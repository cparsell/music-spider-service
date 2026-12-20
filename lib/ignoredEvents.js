import { readJsonFile, writeJsonFile, withLock } from './jsonStore.js'
import { venueDay, isDateOnly, legacyDateOnlyDay } from './venueTime.js'

const IGNORED_EVENTS_FILE = 'ignored-events.json'

function normalize(str) {
  return (str || '').trim().toLowerCase()
}

// Identifies one specific night of one specific event (eName + venue +
// date) rather than the whole eName/venue series - ignoring a card should
// only suppress the date(s) it actually showed, not a future night of the
// same recurring show at the same venue. Keyed on the calendar day at the
// venue, not the exact time, since sources report slightly different times
// for the same night. `date` is a date entry, parsed event, or bare date.
const keyFor = ({ eName, venue }, day) =>
  `${normalize(eName)}::${normalize(venue)}::${day}`

export function eventIgnoreKey(event, date) {
  return keyFor(event, venueDay(date))
}

/**
 * Whether a search result was ignored. A date-only listing also matches the
 * key an older version would have saved for it (see legacyDateOnlyDay).
 * @param {Set<string>} ignoredKeys
 * @param {object} event a parsed search result
 */
export function isIgnored(ignoredKeys, event) {
  if (ignoredKeys.has(eventIgnoreKey(event, event))) return true
  const legacyDay = isDateOnly(event) && legacyDateOnlyDay(event)
  return !!legacyDay && ignoredKeys.has(keyFor(event, legacyDay))
}

export const ignoredEvents = {
  async getAll() {
    return readJsonFile(IGNORED_EVENTS_FILE, [])
  },
  // Ignores every date in `dates` (e.g. all nights of a multi-night card)
  // for the given event.
  async addDates(event, dates) {
    const keys = (dates || []).map(date => eventIgnoreKey(event, date))
    return withLock(IGNORED_EVENTS_FILE, async () => {
      const list = await readJsonFile(IGNORED_EVENTS_FILE, [])
      for (const key of keys) {
        if (!list.includes(key)) list.push(key)
      }
      await writeJsonFile(IGNORED_EVENTS_FILE, list)
      return list
    })
  }
}
