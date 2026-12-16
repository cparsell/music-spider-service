import { normalizeName, isSameVenueName } from './eventsStore.js'

// "Oakland, CA" and "oakland" are the same city
export function normalizeCity(city) {
  return normalizeName((city || '').split(',')[0])
}

/**
 * Whether an event passes a digest's filters. Values within one filter are
 * OR'd (any of these cities); different filters are AND'd (this artist, in
 * that city). A filter marked to EXCLUDE is reversed: the event must match
 * none of its values. An empty filter doesn't restrict anything.
 * @param {object} event a stored event
 * @param {object} [filters] {artists, cities, venues, excludeArtists,
 *   excludeCities, excludeVenues, favoritesOnly}
 * @returns {boolean}
 */
export function matchesFilters(event, filters = {}) {
  const { artists = [], cities = [], venues = [], favoritesOnly } = filters

  if (artists.length > 0) {
    const acts = new Set((event.acts || []).map(normalizeName))
    const listed = artists.some(a => acts.has(normalizeName(a)))
    if (listed === !!filters.excludeArtists) return false
  }

  if (cities.length > 0) {
    const city = normalizeCity(event.city)
    const listed = !!city && cities.some(c => normalizeCity(c) === city)
    if (listed === !!filters.excludeCities) return false
  }

  if (venues.length > 0) {
    const listed = venues.some(v => isSameVenueName(v, event.venue))
    if (listed === !!filters.excludeVenues) return false
  }

  if (favoritesOnly && !event.favorite) return false

  return true
}

export function filterEvents(events, filters) {
  return events.filter(e => matchesFilters(e, filters))
}
