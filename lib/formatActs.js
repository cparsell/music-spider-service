import { getCombinedArtistList } from './combinedArtistList.js'

/**
 * Case/whitespace-insensitive artist name key, so "Chaos In The CBD" and
 * "Chaos in The CBD" are treated as the same artist.
 * @param {string} name
 * @returns {string}
 */
function nameKey(name) {
  return String(name ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
}

/**
 * Builds a predicate that tells whether an act name is in the known-artist
 * collection, ignoring case and extra whitespace.
 * @param {Set<string>|string[]} [knownArtists]
 * @returns {(name: string) => boolean}
 */
export function makeIsKnown(knownArtists) {
  const keys = new Set([...(knownArtists || [])].map(nameKey))
  return name => keys.has(nameKey(name))
}

/**
 * Sorts an list of artists so that known artists are first, preserving the order
 * @param {string[]} acts
 * @param {(name: string) => boolean} isKnown
 * @returns
 */
function sortByKnown(acts, isKnown) {
  return [...acts].sort((a, b) => {
    const aKnown = isKnown(a) ? 0 : 1
    const bKnown = isKnown(b) ? 0 : 1
    return aKnown - bKnown
  })
}

/**
 * Sorts and caps an acts list (same order/limit as formatActsList), tagging
 * each act with whether it's in the user's known artist list.
 * This function normalizes `knownArtists` to a Set, so callers can pass
 * either a Set or an array.
 * @param {string[]} acts
 * @param {Set<string>|string[]} knownArtists
 * @param {number} maxCount
 * @returns {{ items: { name: string, known: boolean }[], truncated: boolean }}
 */
export function getActsList(acts, knownArtists, maxCount = 9) {
  if (!acts || acts.length === 0) return { items: [], truncated: false }
  const isKnown = makeIsKnown(knownArtists)
  // Collapse spellings that differ only by case/whitespace, keeping the first
  const seen = new Set()
  const unique = acts.filter(name => {
    const key = nameKey(name)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const sorted = sortByKnown(unique, isKnown)
  const items = sorted
    .slice(0, maxCount)
    .map(name => ({ name, known: isKnown(name) }))
  return { items, truncated: unique.length > maxCount }
}

/**
 * Formats an acts list for display: acts that are in the user's own artist
 * lists are shown first, the whole thing capped at `maxCount` entries with
 * a trailing "..." if it gets truncated.
 * @param {string[]} acts
 * @param {Set<string>|string[]} knownArtists
 * @param {number} maxCount
 * @param {(act: string) => string} [wrap] applied to each act name before
 *   joining - e.g. to wrap it in bold markup for a webhook digest. Defaults
 *   to the identity function, so callers that don't pass one (e.g. the
 *   web UI's card display) are unaffected.
 * @returns {string}
 */
export function formatActsList(
  acts,
  knownArtists,
  maxCount = 9,
  wrap = a => a
) {
  const { items, truncated } = getActsList(acts, knownArtists, maxCount)
  if (items.length === 0) return ''
  const shown = items.map(item => wrap(item.name)).join(', ')
  return truncated ? `${shown}...` : shown
}

/**
 * Attaches an `actsDisplay` string (see formatActsList) to each event,
 * prioritizing artists from the user's own combined artist list.
 * @param {array} events
 */
export async function attachActsDisplay(events) {
  // The known-artist list is a "nice to have" here (it only affects display
  // order/highlighting) - if Tautulli/Spotify are unreachable, degrade to no
  // highlighting rather than failing the whole events list.
  let knownArtists = new Set()
  try {
    knownArtists = new Set(await getCombinedArtistList())
  } catch (err) {
    console.error(
      'attachActsDisplay: failed to load known artist list:',
      err.message
    )
  }

  return events.map(e => ({
    ...e,
    actsDisplay: formatActsList(e.acts, knownArtists),
    actsList: getActsList(e.acts, knownArtists)
  }))
}
