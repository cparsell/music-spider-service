// Ticketmaster Discovery API's Supported Country Codes, checked 2026-12-16:
// https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/#supported-country-codes
// Keep the provider's legacy AN/ND codes: these are not an ISO country list.
const COUNTRY_NAMES = {
  AD: 'Andorra', AI: 'Anguilla', AR: 'Argentina', AU: 'Australia',
  AT: 'Austria', AZ: 'Azerbaijan', BS: 'Bahamas', BH: 'Bahrain',
  BB: 'Barbados', BE: 'Belgium', BM: 'Bermuda', BR: 'Brazil', BG: 'Bulgaria',
  CA: 'Canada', CL: 'Chile', CN: 'China', CO: 'Colombia', CR: 'Costa Rica',
  HR: 'Croatia', CY: 'Cyprus', CZ: 'Czech Republic', DK: 'Denmark',
  DO: 'Dominican Republic', EC: 'Ecuador', EE: 'Estonia', FO: 'Faroe Islands',
  FI: 'Finland', FR: 'France', GE: 'Georgia', DE: 'Germany', GH: 'Ghana',
  GI: 'Gibraltar', GB: 'United Kingdom', GR: 'Greece', HK: 'Hong Kong',
  HU: 'Hungary', IS: 'Iceland', IN: 'India', IE: 'Ireland', IL: 'Israel',
  IT: 'Italy', JM: 'Jamaica', JP: 'Japan', KR: 'South Korea', LV: 'Latvia',
  LB: 'Lebanon', LT: 'Lithuania', LU: 'Luxembourg', MY: 'Malaysia', MT: 'Malta',
  MX: 'Mexico', MC: 'Monaco', ME: 'Montenegro', MA: 'Morocco', NL: 'Netherlands',
  AN: 'Netherlands Antilles', NZ: 'New Zealand', ND: 'Northern Ireland',
  NO: 'Norway', PE: 'Peru', PL: 'Poland', PT: 'Portugal', RO: 'Romania',
  RU: 'Russia', LC: 'Saint Lucia', SA: 'Saudi Arabia', RS: 'Serbia',
  SG: 'Singapore', SK: 'Slovakia', SI: 'Slovenia', ZA: 'South Africa',
  ES: 'Spain', SE: 'Sweden', CH: 'Switzerland', TW: 'Taiwan', TH: 'Thailand',
  TT: 'Trinidad and Tobago', TR: 'Turkey', UA: 'Ukraine', AE: 'United Arab Emirates',
  US: 'United States', UY: 'Uruguay', VE: 'Venezuela'
}

export const TICKETMASTER_COUNTRIES = Object.entries(COUNTRY_NAMES)
  .map(([code, name]) => ({ code, name }))
  .sort((a, b) => a.name.localeCompare(b.name, 'en'))

// Includes the UK, the provider's separate Northern Ireland code, and
// supported transcontinental countries. Unsupported European countries
// (e.g. Albania and Bosnia and Herzegovina) must not be added here.
export const EUROPEAN_COUNTRY_CODES = (
  'AD AT AZ BE BG HR CY CZ DK EE FO FI FR GE DE GI GB GR HU IS IE IT ' +
  'LV LT LU MT MC ME NL ND NO PL PT RO RU RS SK SI ES SE CH TR UA'
).split(' ')

export const TICKETMASTER_SEARCH_MODES = [
  { value: 'geographic', label: 'Geographic radius' },
  { value: 'country', label: 'Countries' },
  { value: 'combined', label: 'Combined' }
]

export function normalizeTicketmasterCountries(countries = []) {
  if (!Array.isArray(countries) || countries.some(c => typeof c !== 'string')) {
    throw new Error('Ticketmaster countries must be a list of country codes.')
  }
  const codes = [...new Set(countries.map(c => c.trim().toUpperCase()))]
  if (codes.some(code => !Object.hasOwn(COUNTRY_NAMES, code))) {
    throw new Error('Select countries supported by Ticketmaster.')
  }
  return codes
}

export function validateTicketmasterSearch(settings) {
  const mode = settings.ticketmasterSearchMode ?? 'geographic'
  if (!TICKETMASTER_SEARCH_MODES.some(m => m.value === mode)) {
    throw new Error('Select a valid Ticketmaster search mode.')
  }
  const countries = normalizeTicketmasterCountries(settings.ticketmasterCountries)
  if (mode !== 'geographic' && countries.length === 0) {
    throw new Error('Select at least one Ticketmaster country.')
  }
  // Keep the existing geographic-only configuration permissive, including
  // its legacy unbounded search when no location was configured.
  if (mode === 'combined') {
    const locations = typeof settings.latLong === 'string'
      ? settings.latLong.split('\n').filter(s => s.trim()) : []
    if (!locations.length || locations.some(line => {
      const nums = line.match(/-?\d+(?:\.\d+)?/g)?.map(Number)
      return !nums || nums.length !== 2 || Math.abs(nums[0]) > 90 || Math.abs(nums[1]) > 180
    })) {
      throw new Error('Combined search requires valid latitude/longitude locations.')
    }
    if (!Number.isFinite(Number(settings.radius)) || !(Number(settings.radius) > 0) ||
      !['km', 'miles'].includes(settings.units)) {
      throw new Error('Combined search requires a positive radius and miles or km.')
    }
  }
  return { mode, countries }
}
