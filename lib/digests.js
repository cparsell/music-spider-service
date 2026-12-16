import { randomUUID } from 'crypto'
import { readJsonFile, writeJsonFile, withLock } from './jsonStore.js'
import { normalizeName } from './eventsStore.js'

const DIGESTS_FILE = 'digests.json'
const LIST_FILTERS = ['artists', 'cities', 'venues']
const FLAG_FILTERS = [
  'excludeArtists',
  'excludeCities',
  'excludeVenues',
  'favoritesOnly'
]
const FILTER_KEYS = [...LIST_FILTERS, ...FLAG_FILTERS]
// 'on-new' sends after a search finds matching events, instead of on a clock.
const TRIGGER_TYPES = ['daily', 'weekly', 'monthly', 'on-new']
// 'auto' sends by SMTP if it's set up, otherwise through Google.
const METHODS = ['auto', 'smtp', 'gmail']

function cleanList(value, key) {
  if (!Array.isArray(value) || value.some(v => typeof v !== 'string')) {
    throw new Error(`filters.${key} must be a list of strings`)
  }
  // Blank or punctuation-only entries normalize to nothing and could never
  // match, so drop them rather than saving a filter that empties the digest
  return [...new Set(value.map(v => v.trim()).filter(v => normalizeName(v)))]
}

function cleanFilters(filters) {
  // A misspelled key ("city") would otherwise be ignored and quietly send an
  // unfiltered digest.
  const unknown = Object.keys(filters).filter(k => !FILTER_KEYS.includes(k))
  if (unknown.length > 0) {
    throw new Error(`Unknown filter: ${unknown.join(', ')}`)
  }
  const clean = {}
  for (const key of FLAG_FILTERS) clean[key] = !!filters[key]
  for (const key of LIST_FILTERS) {
    clean[key] = cleanList(filters[key] ?? [], key)
  }
  return clean
}

function cleanInteger(value, min, max, label) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${label} must be a whole number from ${min} to ${max}`)
  }
  return n
}

function cleanTrigger(trigger) {
  const type = trigger.type ?? 'weekly'
  if (!TRIGGER_TYPES.includes(type)) {
    throw new Error(`trigger.type must be one of: ${TRIGGER_TYPES.join(', ')}`)
  }
  const timeOfDay = trigger.timeOfDay ?? '09:00'
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(timeOfDay)) {
    throw new Error('trigger.timeOfDay must be HH:MM')
  }
  return {
    type,
    timeOfDay,
    dayOfWeek: cleanInteger(trigger.dayOfWeek ?? 1, 0, 6, 'trigger.dayOfWeek'),
    dayOfMonth: cleanInteger(
      trigger.dayOfMonth ?? 1,
      1,
      28,
      'trigger.dayOfMonth'
    )
  }
}

// Blank means "use the recipient from Settings". The address ends up in a
// mail header, so no line breaks or lists.
function cleanRecipient(value) {
  const recipient = String(value ?? '').trim()
  if (recipient && !/^[^\s,;<>@]+@[^\s,;<>@]+$/.test(recipient)) {
    throw new Error('recipient must be a single email address')
  }
  return recipient
}

function cleanMethod(method = 'auto') {
  if (!METHODS.includes(method)) {
    throw new Error(`method must be one of: ${METHODS.join(', ')}`)
  }
  return method
}

// Builds the user-editable fields of a digest; anything else in `input`
// (id, lastRunAt, ...) is deliberately left behind.
function cleanDigest(input) {
  const name = String(input.name ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!name) throw new Error('Digest name is required')
  return {
    name: name.slice(0, 80),
    enabled: input.enabled ?? true,
    recipient: cleanRecipient(input.recipient),
    method: cleanMethod(input.method),
    filters: cleanFilters(input.filters ?? {}),
    trigger: cleanTrigger(input.trigger ?? {}),
    skipIfEmpty: input.skipIfEmpty ?? true
  }
}

/**
 * Validates an unsaved digest (as the edit form has it) without storing it.
 * A name isn't required yet.
 */
export function draftDigest(input) {
  return cleanDigest({
    ...input,
    name: input.name?.trim() || 'Untitled digest'
  })
}

export async function getDigests() {
  return readJsonFile(DIGESTS_FILE, [])
}

export async function getDigest(id) {
  return (await getDigests()).find(d => d.id === id) || null
}

export async function createDigest(input) {
  return withLock(DIGESTS_FILE, async () => {
    const digests = await getDigests()
    const now = new Date().toISOString()
    const digest = {
      id: randomUUID(),
      ...cleanDigest(input),
      createdAt: now,
      // Starts the clock now, so a new digest doesn't send immediately.
      lastRunAt: now
    }
    await writeJsonFile(DIGESTS_FILE, [...digests, digest])
    return digest
  })
}

/**
 * Stores a digest under a chosen id, for carrying over an older notification.
 * @param {string} [lastRunAt] when its predecessor last sent; now if unknown
 * @returns {boolean} false if the id is already there
 */
export async function addDigestIfAbsent(id, input, lastRunAt) {
  return withLock(DIGESTS_FILE, async () => {
    const digests = await getDigests()
    if (digests.some(d => d.id === id)) return false
    const now = new Date().toISOString()
    await writeJsonFile(DIGESTS_FILE, [
      ...digests,
      {
        id,
        ...cleanDigest(input),
        createdAt: now,
        lastRunAt: lastRunAt || now
      }
    ])
    return true
  })
}

/**
 * Applies a partial update. `filters` and `trigger` are merged key by key.
 * @returns {object|null} the updated digest, or null if there's no such id
 */
export async function updateDigest(id, patch) {
  return withLock(DIGESTS_FILE, async () => {
    const digests = await getDigests()
    const index = digests.findIndex(d => d.id === id)
    if (index === -1) return null

    const current = digests[index]
    const updated = {
      ...current,
      ...cleanDigest({
        ...current,
        ...patch,
        filters: { ...current.filters, ...patch.filters },
        trigger: { ...current.trigger, ...patch.trigger }
      })
    }

    // Restart the clock when a digest is switched on or rescheduled, so the
    // change itself doesn't trigger a send.
    const rescheduled = Object.keys(updated.trigger).some(
      k => updated.trigger[k] !== current.trigger[k]
    )
    if (rescheduled || (updated.enabled && !current.enabled)) {
      updated.lastRunAt = new Date().toISOString()
    }

    digests[index] = updated
    await writeJsonFile(DIGESTS_FILE, digests)
    return updated
  })
}

export async function markDigestRun(id, at = new Date()) {
  return withLock(DIGESTS_FILE, async () => {
    const digests = await getDigests()
    const digest = digests.find(d => d.id === id)
    if (!digest) return
    digest.lastRunAt = at.toISOString()
    await writeJsonFile(DIGESTS_FILE, digests)
  })
}

/** @returns {boolean} false if there's no such id */
export async function deleteDigest(id) {
  return withLock(DIGESTS_FILE, async () => {
    const digests = await getDigests()
    const remaining = digests.filter(d => d.id !== id)
    if (remaining.length === digests.length) return false
    await writeJsonFile(DIGESTS_FILE, remaining)
    return true
  })
}
