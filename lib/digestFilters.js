import { normalizeName, isSameVenueName } from './eventsStore.js'

// "Oakland, CA" and "oakland" are the same city
export function normalizeCity(city) {
  return normalizeName((city || '').split(',')[0])
}

/**
 * Whether an event passes a digest's filters. Values within one filter are
 * OR'd (any of these cities); different filters are AND'd (this artist, in
 * that city). An empty filter doesn't restrict anything.
 * @param {object} event a stored event
 * @param {object} [filters] {artists, cities, venues, favoritesOnly}
 * @returns {boolean}
 */
export function matchesFilters(event, filters = {}) {
  const { artists = [], cities = [], venues = [], favoritesOnly } = filters

  if (artists.length > 0) {
    const acts = new Set((event.acts || []).map(normalizeName))
    if (!artists.some(a => acts.has(normalizeName(a)))) return false
  }

  if (cities.length > 0) {
    const city = normalizeCity(event.city)
    if (!city || !cities.some(c => normalizeCity(c) === city)) return false
  }

  if (venues.length > 0) {
    if (!venues.some(v => isSameVenueName(v, event.venue))) return false
  }

  if (favoritesOnly && !event.favorite) return false

  return true
}

export function filterEvents(events, filters) {
  return events.filter(e => matchesFilters(e, filters))
}
