import { sanitizeArtistName } from './artistNames.js'

// Strict comparison keeps meaningful punctuation: P!NK and Pink require a
// provider selection or an explicit alias. Loose comparison is ranking only.
export function normalizeArtistName(value) {
  return sanitizeArtistName(value).normalize('NFKC').toLowerCase()
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s*-\s*/g, '-').replace(/\s+/g, ' ').trim()
}

export function artistSearchKey(value) {
  return normalizeArtistName(value).normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]/gu, '')
}

function similarity(a, b) {
  if (!a || !b) return 0
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const old = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1))
      previous = old
    }
  }
  return 1 - row[b.length] / Math.max(a.length, b.length)
}

export const isTributeName = name => /\b(tribute|covers?|coverband|impersonator|celebrat(?:ion|ing) of|music of)\b/i.test(name || '')

export function rankArtistCandidates(query, candidates) {
  const strict = normalizeArtistName(query)
  const loose = artistSearchKey(query)
  return candidates.map(candidate => ({
    ...candidate,
    exact: normalizeArtistName(candidate.name) === strict,
    score: normalizeArtistName(candidate.name) === strict ? 1
      : similarity(loose, artistSearchKey(candidate.name)) * 0.95
  })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}
