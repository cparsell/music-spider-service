import { formatAddress, festivalEdition } from '../../../../lib/eventPresentation.js'
import {
  chunkArray,
  arrayRemoveDupes,
  formatLogDate
} from '../../../../lib/common.js'
import { getResolvedConfig } from '../../../../lib/settings.js'
import { isCancelRequested } from '../../../../lib/searchProgress.js'
import { validateTicketmasterSearch } from '../../../../lib/ticketmasterCountries.js'
import { requestTicketmaster } from '../../../../lib/ticketmasterRequest.js'
import {
  getCachedAttractionId
} from '../../../../lib/attractionIdCache.js'
import { getArtistIdentities, registerArtists, searchIdentityForName, identityNames, resolveArtist } from '../../../../lib/artistIdentities.js'
import { normalizeArtistName, isTributeName } from '../../../../lib/artistIdentityNames.js'

const TICKETMASTER_URL = 'https://app.ticketmaster.com/discovery/v2/events.json'

// How many resolved attraction IDs to pack into a single events.json
// request's `attractionId=id1,id2,...` list. Keeps the query well under
// Ticketmaster's ~1000-result deep-paging ceiling (size * page) for any one
// request, while still collapsing hundreds of artists into a handful of calls.
const ATTRACTION_IDS_PER_REQUEST = 25
// A batched search returns way more events per request than a single-artist
// keyword search did, so page in bigger chunks (500 is Ticketmaster's max).
const EVENT_PAGE_SIZE = 200
// Limit cold-library resolution work per run. Deferred names retain keyword
// search; the management screen can resolve further batches explicitly.
const MAX_RESOLUTIONS_PER_RUN = 10

// Ticketmaster defaults to an English-only locale, which silently drops every
// event whose content is only published in another language - e.g. Placebo's
// Paris dates ("PACKAGE PLACEBO", French market) are missing from an otherwise
// identical query, while the German/Spanish/UK dates for the same attraction
// come back fine. "*" means "all locales", falling back to whatever language
// the event actually has. Without it a search anchored on a non-English city
// can return nothing at all.
const LOCALE_ALL = '*'

// Ticketmaster files VIP / hospitality / premium-seat add-ons as their own
// events, sharing the real show's attraction, venue and start time - so one
// concert can come back as four or five results. There's no structural flag
// to tell them apart (`type`, `classifications` and `products` are identical
// on the add-on and the real listing; only `promoter` differs, and that's
// market-specific), so this matches on the name, which every market tags in
// some form: "| VIP Packages" (ES), "PACKAGE X" / "PRESTATION" (FR),
// "| Premium Packages" / "| Logen-Seat" (DE), "| Venue Premium Packages" (NL),
// "| Premium aitiolippu" / "| Legazy Seat Ticket" (FI), "| Hospitality" (PL),
// "- Posti riservati Mastercard" (IT), "- Venue Premium Tickets" (GB).
// Deliberately excludes broader words like "suite" and "lounge", which show
// up in genuine concert titles (a classical programme, say).
const PACKAGE_NAME_PATTERN =
  /\bpackages?\b|\bvip\b|\bpremium\b|\bhospitality\b|\bprestation\b|\blogen\b|\baitiolippu\b|\blegazy\b|posti riservati|\bparking\b|\bparkeerkaart/i

/**
 * Whether a Ticketmaster event is an add-on package rather than the ordinary
 * ticket for the show.
 * @param {string} eventName
 * @returns {boolean}
 */
const isPackageListing = eventName => PACKAGE_NAME_PATTERN.test(eventName || '')

// One night of one show, for pairing an add-on listing with the ordinary
// listing it belongs to. Local calendar day rather than exact timestamp, to
// stay consistent with how eventsStore.js groups dates.
const showKey = event =>
  `${(event.venue || '').trim().toLowerCase()}::${new Date(event.date).toDateString()}`

/**
 * Applies the `includeTicketPackages` setting to a run's parsed results, and
 * puts the ordinary listings first either way.
 *
 * Ordering matters because lib/eventsStore.js groups all of a show's listings
 * onto one card and takes that card's title, image and primary link from
 * whichever result it saw first - so without this, a Paris show could end up
 * titled "PACKAGE PLACEBO" and linking to a hospitality page instead of the
 * concert.
 *
 * When packages are excluded, one is still kept if nothing else covers that
 * venue and night. The name test above is a heuristic, and this way a false
 * positive costs a mislabeled link rather than a show vanishing from the list
 * entirely.
 * @param {array} events parsed events, each carrying `isPackage`
 * @param {boolean} includePackages
 * @returns {array}
 */
function applyPackagePolicy(events, includePackages) {
  const showsWithOrdinaryListing = new Set(
    events.filter(e => !e.isPackage).map(showKey)
  )
  const kept = includePackages
    ? events
    : events.filter(
        e => !e.isPackage || !showsWithOrdinaryListing.has(showKey(e))
      )
  return [...kept.filter(e => !e.isPackage), ...kept.filter(e => e.isPackage)]
}

/**
 * Ticketmaster's `latlong` param wants "lat,long" with no space. Users type
 * this all sorts of ways (comma, space, slash, semicolon, pipe, tab...), so
 * just pull out the two numbers and reassemble them in the format the API
 * expects, whatever separator was used.
 * @param {string} raw
 * @returns {string}
 */
const normalizeLatLong = raw => {
  if (!raw) return raw
  const numbers = raw.match(/-?\d+(?:\.\d+)?/g)
  if (!numbers || numbers.length < 2) return raw.trim()
  return `${numbers[0]},${numbers[1]}`
}

/**
 * Splits the (possibly multi-location) latLong setting into individual
 * "lat,long" pairs, one per line - each location is searched independently,
 * the same way multiple Resident Advisor regions are. Newline is the
 * separator *between* locations; normalizeLatLong still handles whatever
 * separator was used *within* a single pair (comma, space, slash, etc).
 * @param {string} raw
 * @returns {string[]}
 */
const parseLatLongList = raw => {
  if (!raw) return []
  return raw
    .split('\n')
    .map(line => normalizeLatLong(line.trim()))
    .filter(Boolean)
}

/**
 * ----------------------------------------------------------------------------------------------------------------
 * Search Ticketmaster for every artist in artistsArr, across every
 * configured location.
 *
 * Ticketmaster's `keyword` param only takes one string, so per-artist
 * keyword search used to mean one request per artist. Its `attractionId`
 * param, though, takes a comma-separated list and ORs them together - so
 * canonical identities supply verified or unambiguous exact attraction IDs,
 * then search in batches. Unresolved names retain per-keyword discovery;
 * uncertain suggestions require review before name-only results can match.
 * Event matching uses provider IDs first, then strict structured names or a
 * conservative leading-title fallback when attraction metadata is absent.
 * API Docs: https://developer.ticketmaster.com/products-and-docs/apis/getting-started/
 * API Explorer: https://developer.ticketmaster.com/api-explorer/v2/
 * Reference: https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/#search-events-v2
 * @param {array} artistsArr
 * @param {(completed: number, total: number, phase: 'resolve'|'search') => void} [onProgress]
 *   called as work finishes in each phase: artists resolved to attraction IDs, then event-search requests made
 * @param {(err: Error) => void} [onError] called when a search request (or the run itself) fails; whatever was found is still returned
 * @returns {array} matched events, shaped for lib/eventsStore.js
 */
export const searchTMLoop = async (artistsArr, onProgress, onError) => {
  const resolved = await getResolvedConfig()
  const apiKey = resolved.ticketmasterApiKey
  const radius = resolved.radius
  const units = resolved.units
  const locations = parseLatLongList(resolved.latLong)
  const includePackages = !!resolved.includeTicketPackages

  let results = []
  try {
    const { mode, countries } = validateTicketmasterSearch(resolved)
    const areas = []
    if (mode !== 'country') {
      for (const latlong of new Set(locations.length ? locations : [''])) {
        areas.push({ latlong, radius, units })
      }
    }
    if (mode !== 'geographic') {
      for (const countryCode of countries) areas.push({ countryCode })
    }
    console.info(`[Ticketmaster] ${mode} search: ${artistsArr.length} artists, ${areas.length} areas`)
    const resolvedAttractionIds = []
    const unresolvedArtists = []
    let identities = await registerArtists(artistsArr, 'search')
    let lookups = 0
    let deferred = 0
    for (let i = 0; i < artistsArr.length; i++) {
      if (isCancelRequested()) break
      const name = artistsArr[i]
      let identity = searchIdentityForName(identities, name)
      // Old cache entries were accepted using fuzzy names. They remain query
      // hints only, never verified identity evidence in the event matcher.
      const legacyHint = await getCachedAttractionId(name)
      if (identity?.id && identity.status !== 'verified' && !identity.manualOnly &&
          !(identity.retryAt > Date.now()) && (legacyHint === undefined || identity.checkedAt) && lookups < MAX_RESOLUTIONS_PER_RUN) {
        lookups++
        try {
          identity = await resolveArtist(identity.id, apiKey)
        } catch (err) {
          if (err.stopRun) throw err
          // A temporary lookup failure is not a cached negative match.
          console.error(`[Ticketmaster] Attraction lookup failed for ${name}: ${err.message}`)
          onError?.(err)
        }
      } else if (identity && !identity.checkedAt && legacyHint === undefined && !identity.manualOnly) {
        deferred++
      }
      const ids = identity?.providerIds.ticketmaster || []
      if (ids.length) resolvedAttractionIds.push(...ids)
      else if (legacyHint && identity?.status === 'unresolved' && !identity.manualOnly) resolvedAttractionIds.push(legacyHint)
      else unresolvedArtists.push(name)
      onProgress?.(i + 1, artistsArr.length, 'resolve')
    }
    identities = await getArtistIdentities()
    const searchArtists = artistsArr.map(name => ({ originalName: name, identity: searchIdentityForName(identities, name) }))
    if (deferred) console.info(`[Ticketmaster] ${deferred} artist resolutions deferred by the per-run budget; keyword search retained. Use Custom List to resolve more.`)

    const attractionIdChunks = chunkArray(
      arrayRemoveDupes(resolvedAttractionIds),
      ATTRACTION_IDS_PER_REQUEST
    )

    // One unit per search request group (a batch of IDs, or one unresolved
    // artist) per location - the bulk of the run, so it gets its own progress.
    const searchUnits =
      areas.length *
      (attractionIdChunks.length + unresolvedArtists.length)
    let searchesDone = 0
    let stopped = false
    const seenIds = new Set()
    let duplicateCount = 0
    const accept = data => {
      const unique = data.filter(event => {
        if (!event.id) return true
        if (seenIds.has(event.id)) {
          duplicateCount++
          return false
        }
        seenIds.add(event.id)
        return true
      })
      results.push(...parseEvents(unique, searchArtists))
    }
    for (const area of areas) {
      if (isCancelRequested() || stopped) break
      const label = area.countryCode ? `country ${area.countryCode}`
        : `geographic ${area.latlong || '(unbounded)'} radius ${radius} ${units}`
      console.info(`[Ticketmaster] Searching ${label}`)
      const locationConfig = {
        apiKey, ...area, onError,
        onStop: () => { stopped = true },
        shouldStop: () => stopped
      }

      for (const chunk of attractionIdChunks) {
        if (isCancelRequested() || stopped) break
        const data = await tmSearchByAttractionIds(chunk, locationConfig)
        accept(data)
        onProgress?.(++searchesDone, searchUnits, 'search')
      }

      for (const name of unresolvedArtists) {
        if (isCancelRequested() || stopped) break
        const data = await tmSearch(name, locationConfig)
        accept(data)
        onProgress?.(++searchesDone, searchUnits, 'search')
      }
    }

    console.info(`[Ticketmaster] ${duplicateCount} duplicate event IDs removed`)
  } catch (e) {
    console.error(`searchTMLoop() error - ${e.message}`)
    onError?.(e)
  }
  const kept = applyPackagePolicy(results, includePackages)
  console.info(`[Ticketmaster] ${kept.length} accepted, ${results.length - kept.length} package listings filtered`)
  return kept
}

/**
 * Picks the image to show for an event from Ticketmaster's list of versions
 * of the same artwork (TABLET_LANDSCAPE_16_9, RETINA_PORTRAIT_3_2, ...), by
 * pixel area from the width/height each one reports - the largest wins.
 * @param {{url: string, width?: number, height?: number}[]} images
 * @returns {string} the image URL, or '' if there are none
 */
function pickLargestImage(images) {
  if (!Array.isArray(images) || images.length === 0) return ''
  const area = img => (img.width || 0) * (img.height || 0)
  let best = images[0]
  for (const img of images) {
    if (area(img) > area(best)) best = img
  }
  return best.url || ''
}

/**
 * ----------------------------------------------------------------------------------------------------------------
 * parseEvents
 * Parses raw Ticketmaster event objects (from tmSearch/tmSearchByAttractionIds)
 * into the shape lib/eventsStore.js expects, keeping only events that
 * actually list one of our artists as an attraction (a batched
 * attractionId query can return an event whose *other* embedded attractions
 * aren't in artistsArr - e.g. a festival lineup - so this still filters).
 * @param {array} data raw Ticketmaster event objects
 * @param {array} artistsArr
 * @returns {array} eventsArr
 */
// Pending identities may match their original source name, but never
// unverified aliases. Ambiguous synthetic identities (without a record ID)
// must not fall back to name matching: homonyms need explicit review.
function safeArtistNames(artist) {
  const identity = artist.identity
  if (!identity) return [artist.originalName]
  if (!identity.id && identity.status === 'needs_review') return []
  if (identity.status === 'needs_review') return [artist.originalName]
  return identityNames(identity)
}

function parseEvents(data, searchArtists) {
  const eventsArr = []
  if (!data || data.length === 0) return eventsArr

  data.forEach(item => {
    const url = item.url
    const image = pickLargestImage(item.images)
    const attractions = item?._embedded?.attractions || []
    let acts = attractions.map(act => act.name)
    const isNameInList = attractions.some(attraction => searchArtists.some(artist => {
      const identity = artist.identity
      const ids = identity?.providerIds.ticketmaster || []
      if (attraction.id && ids.includes(attraction.id)) return true
      // A conflicting provider ID must not be rescued by a same-name match.
      if (attraction.id && ids.length) return false
      const names = safeArtistNames(artist)
      if (isTributeName(attraction.name) && !names.some(isTributeName)) return false
      return names.some(name => normalizeArtistName(name) === normalizeArtistName(attraction.name))
    }))
    if (!isNameInList) {
      // Some events (e.g. a small-venue show) have no attractions listed at
      // all, so the check above can never match even though the keyword
      // search found them. Only for those, fall back to the event title -
      // and only when it's the artist's name on its own or leading the title
      // ("UNKLE", "UNKLE - Live"), not just contained somewhere in it.
      const titleArtist =
        attractions.length === 0 && !isTributeName(item.name) && findArtistInTitle(item.name,
          searchArtists.flatMap(safeArtistNames))
      if (!titleArtist) {
        console.debug(`[Ticketmaster] Filtered ${item.id || item.name}: no matching attraction or title`)
        return
      }
      acts = [titleArtist]
    }
    let venueName, venueAddress, venueCity, venueState
    item?._embedded?.venues?.forEach(venue => {
      venueName = venue.name
      venueAddress = venue.address?.line1
      venueCity = venue.city?.name
      venueState = venue.state?.name
    })

    let date
    const start = item.dates?.start || {}
    if (start.dateTime) date = new Date(start.dateTime)
    else if (start.localDate && start.localTime)
      date = new Date(`${start.localDate}T${start.localTime}Z`)
    else if (start.localDate) date = new Date(`${start.localDate}T12:00:00Z`)
    if (!date || isNaN(date)) {
      console.debug(`[Ticketmaster] Filtered ${item.id || item.name}: missing or invalid event date`)
      return
    }

    // `isPackage` is only used to sort/filter within this run (see
    // applyPackagePolicy) - lib/eventsStore.js copies named fields only, so
    // it never reaches the stored event.
    const isPackage = isPackageListing(item.name)
    eventsArr.push({
      eName: item.name,
      festivalEdition: festivalEdition(item),
      acts,
      venue: venueName,
      city: venueCity,
      date,
      urls: [
        {
          name: festivalEdition(item) ? item.name : isPackage ? 'Ticketmaster (package)' : 'Ticketmaster',
          acts,
          offerDate: start.localDate,
          url,
          // dates.status.code: onsale | offsale | cancelled | postponed |
          // rescheduled. "offsale" can mean sold out or sale window ended.
          status: item.dates?.status?.code,
          sales: pickSales(item.sales)
        }
      ],
      image,
      address: formatAddress(venueAddress, venueCity, venueState),
      country: item._embedded?.venues?.[0]?.country?.name,
      countryCode: item._embedded?.venues?.[0]?.country?.countryCode,
      presentation: { localTime: start.localTime, absoluteTime: !!start.dateTime, localDate: start.localDate, timeZone: item.dates?.timezone || item._embedded?.venues?.[0]?.timezone, timeUnknown: !start.localTime || start.noSpecificTime === true || start.timeTBA === true || start.timeTBD === true },
      isPackage
    })
    console.info(
      `  [Ticketmaster] ${formatLogDate(date)} | ${item.name} @ ${venueName || 'unknown venue'}`
    )
  })
  console.info(`[Ticketmaster] ${data.length} unique returned, ${eventsArr.length} artist/date matches, ${data.length - eventsArr.length} filtered`)
  return eventsArr
}

/**
 * ----------------------------------------------------------------------------------------------------------------
 * Finds which artist an event title is about, for events with no attractions.
 * Matches only when the title equals the artist name, or starts with it
 * followed by a separator (space-dash, colon, pipe, parenthesis, comma).
 * @param {string} title event name
 * @param {string[]} artistsArr
 * @returns {string|null} the matching artist, as spelled in artistsArr
 */
function findArtistInTitle(title, artistsArr) {
  const t = normalizeArtistName(title)
  if (!t) return null
  let best = null
  for (const artist of artistsArr) {
    const a = normalizeArtistName(artist)
    if (!a || !t.startsWith(a)) continue
    const rest = t.slice(a.length)
    if (
      rest === '' ||
      /^(\s*[-:|,(]|\s+(live|in concert|with|w\/|presents|tour)\b)/.test(rest)
    ) {
      if (!best || artist.length > best.length) best = artist
    }
  }
  return best
}

/**
 * ----------------------------------------------------------------------------------------------------------------
 * Keeps only the sale-window fields that lib/salePhase.js reads.
 * @param {object} sales Ticketmaster `sales` object
 * @returns {object|undefined}
 */
function pickSales(sales) {
  if (!sales) return undefined
  const pub = sales.public || {}
  return {
    public: {
      startDateTime: pub.startDateTime,
      endDateTime: pub.endDateTime,
      startTBD: pub.startTBD,
      startTBA: pub.startTBA
    },
    presales: (sales.presales || []).map(p => ({
      name: p.name,
      startDateTime: p.startDateTime,
      endDateTime: p.endDateTime,
      url: p.url
    }))
  }
}

// Keyword fallback for artists without a usable provider identity.
const tmSearch = (keyword, config) =>
  tmSearchPaged({ keyword, config, pageSize: 20 })

/**
 * ----------------------------------------------------------------------------------------------------------------
 * tmSearchByAttractionIds
 * Fetch every page of events matching any of a batch of attraction IDs -
 * i.e. many artists' events in a single request (Ticketmaster ORs the
 * comma-separated list), instead of one request per artist.
 * @param {string[]} attractionIds
 * @returns {array} results
 */
const tmSearchByAttractionIds = (attractionIds, config) =>
  tmSearchPaged({ attractionIds, config, pageSize: EVENT_PAGE_SIZE })

/**
 * ----------------------------------------------------------------------------------------------------------------
 * Shared pagination loop for both search styles above.
 * @returns {array} results
 */
const tmSearchPaged = async ({ keyword, attractionIds, config, pageSize }) => {
  let page = 0
  const results = []

  try {
    let body = await fetchTMEvents({
      ...config,
      page,
      size: pageSize,
      keyword,
      attractionIds
    })
    const totalPages = body?.page?.totalPages || 0
    const maxPages = Math.ceil(1000 / pageSize)
    if (totalPages > maxPages && attractionIds?.length > 1) {
      // Narrow dense batches rather than asking for an inaccessible page.
      // Retain the first page even if a later subquery fails or is cancelled.
      if (body?._embedded?.events) results.push(...body._embedded.events)
      const middle = Math.ceil(attractionIds.length / 2)
      for (const ids of [attractionIds.slice(0, middle), attractionIds.slice(middle)]) {
        if (isCancelRequested() || config.shouldStop?.()) break
        results.push(...await tmSearchPaged({ keyword, attractionIds: ids, config, pageSize }))
      }
      return results
    }
    if (totalPages > maxPages) {
      config.onError?.(new Error('Ticketmaster search exceeds its 1,000-result paging limit for one artist/area; results are incomplete. Narrow the search area.'))
      console.warn('[Ticketmaster] One artist/area exceeds the 1,000-result paging limit; results are incomplete')
    }
    if (body?._embedded?.events) results.push(...body._embedded.events)

    page++
    while (page < Math.min(totalPages, maxPages)) {
      if (isCancelRequested()) break
      body = await fetchTMEvents({
        ...config,
        page,
        size: pageSize,
        keyword,
        attractionIds
      })
      if (body?._embedded?.events) results.push(...body._embedded.events)
      page++
    }
  } catch (err) {
    console.error(`tmSearchPaged() error: ${err}`)
    config.onError?.(err)
    if (err.stopRun) config.onStop?.()
    return results
  }
  return results
}

/**
 * ----------------------------------------------------------------------------------------------------------------
 * Fetches a single page of the Ticketmaster event search.
 * @returns {object} parsed response body
 */
const fetchTMEvents = async ({
  apiKey,
  latlong,
  radius,
  units,
  countryCode,
  page,
  size,
  keyword,
  attractionIds
}) => {
  const params = new URLSearchParams({
    apikey: apiKey,
    page: String(page),
    size: String(size),
    locale: LOCALE_ALL
  })
  if (countryCode) params.set('countryCode', countryCode)
  else {
    if (latlong) params.set('latlong', latlong)
    if (radius) params.set('radius', radius)
    if (units) params.set('unit', units)
  }
  if (keyword) params.set('keyword', keyword)
  if (attractionIds?.length) params.set('attractionId', attractionIds.join(','))

  const body = await requestTicketmaster(TICKETMASTER_URL, params)
  console.debug(`[Ticketmaster] Page ${page}: ${body?._embedded?.events?.length || 0} events returned`)
  return body
}
