# Add country-based Ticketmaster search to handle missing venue coordinates

## Proposed PR description

Ticketmaster radius searches can omit real concerts when a venue has missing or incorrect coordinates. Add country and combined search modes so users can search entire selected countries while keeping geographic radius as the existing default.

### Reproduction

The reported `blink-182` search with `countryCode=IT` returns **BLINK 182 | I-Days Milano 2027**, June 13, 2027, at Ippodromo SNAI San Siro in Milano. The venue coordinates are `0.000000,0.000000`. Searches around Ljubljana (`46.0569,14.5058`) with radii of 1,000, 2,000 and 3,500 km miss this event. Increasing the radius does not fix bad provider coordinates.

1. Configure blink-182 as an artist and Ticketmaster as a source.
2. With the original radius search, the reported Milan listing is absent.
3. Choose Countries with Italy, or Combined with Italy and your existing radius.
4. The country query omits every geographic filter, allowing the listing through the existing artist and package filters.

This live API reproduction was supplied by the reporter. This implementation was verified using mocked responses; no fresh live Ticketmaster reproduction is claimed.

### Implementation

- Add `geographic`, `country` and `combined` settings, with geographic as the default. Preserve existing settings files and geographic environment fallbacks.
- Add a searchable country picker, selected-country removal, clear action, and a supported European preset including the UK. Keep global choices and any existing non-European selections when adding the preset.
- Validate configuration in the settings UI, persistence layer and provider. Countries/Combined need at least one supported country; Combined additionally needs valid radius settings. Invalid saves return HTTP 400 without overwriting settings.
- Search once per distinct country and per geographic location, reusing cached attraction IDs and existing 25-artist batches. Country requests contain no `latlong`, `radius` or `unit`.
- Merge raw results by stable Ticketmaster event ID across areas, pages and batches before parsing. Leave the cross-provider event store and notification orchestration unchanged.
- Pace attraction lookups, event queries, pages and retries through one process-wide queue at four requests/second. Handle HTTP 429 with bounded backoff and provider retry/reset headers; stop promptly for long quota cooldowns or authentication failures. Keep partial results and avoid caching failed lookups as negative artist matches.
- Split batches exceeding deep paging, retain the first page on subquery failure, and report a visible incomplete-results error if one artist/area still exceeds the provider ceiling.
- Preserve existing artist, tribute and VIP/package policies. Accept local-date-only listings without time flags and filter malformed dates with a diagnostic.
- Log strategy/area, artist resolution, page counts, duplicates, artist/date filters and package counts. Error messages omit provider response bodies and request URLs because they can contain credentials.

### Configuration examples

Country mode:

```json
{
  "ticketmasterSearchMode": "country",
  "ticketmasterCountries": ["IT", "GB", "US"]
}
```

Combined mode:

```json
{
  "ticketmasterSearchMode": "combined",
  "ticketmasterCountries": ["IT", "BE"],
  "latLong": "46.0569,14.5058",
  "radius": "1000",
  "units": "km"
}
```

These are fragments for the existing settings file/API. Switching back to `geographic` preserves saved countries. Geographic-only behavior, including the legacy blank-location search, remains available. No schema migration, new production dependency or external geocoding service is introduced.

### API usage and limits

The [Discovery API reference](https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/) documents `countryCode` as a scalar string. Unlike `attractionId`, it does not document comma-separated multi-country behavior. The implementation uses one supported country per query; no undocumented multi-country behavior is assumed or claimed to have been experimentally disproven.

The same reference documents default limits of five requests/second and 5,000/day, and deep paging with `size * page < 1000`. The country catalog follows its supported-country list, including provider-specific legacy `AN` and `ND` codes. The European preset contains supported countries only, includes `GB` and `ND`, and includes supported transcontinental countries. Being in the supported catalog does not guarantee local inventory.

Approximate first-page event calls: `(unique geographic areas + unique countries) * (ceil(unique attraction IDs / 25) + unresolved artists)`, excluding modes that do not use that area type. Attraction lookups are performed once per uncached artist, not once per country. Additional pages, dense-batch splits and bounded retries add calls. The request limiter respects advertised quota cooldowns but does not maintain a persistent daily quota ledger or coordinate multiple application instances.

### Validation

Executed on Windows on December 16, 2026:

| Check | Result |
| --- | --- |
| `npm test`, Node 26.13.1 | 33 passed, 0 failed |
| Same two test files with official Node 20.20.2 runtime | 33 passed, 0 failed; matches Docker's Node 20 major version |
| `npm run build` | Passed after permitting Google Fonts downloads; initial restricted-network attempt failed fetching fonts |
| `npm run lint` | Fails on existing baseline: 17 errors and 5 warnings in existing components |
| Targeted ESLint on all other changed JavaScript and tests | Passed, no diagnostics |
| SettingsTab ESLint comparison against `HEAD` | Same 13 errors at the same unchanged source expressions/rules; line numbers shifted |
| `git diff --check` and new-file whitespace check | Passed |
| Local HTTP smoke test, isolated temporary data | Homepage HTTP 200; settings normalization/persistence; invalid empty country selection HTTP 400, saved settings preserved |
| Browser screenshots / interaction smoke test | Unavailable: browser access host unavailable, no browser surfaces exposed |

The repository previously had no automated test command or formatter. The new tests use Node's built-in runner and mocked fetch responses. Node emits a module-type warning for the existing mixed CommonJS/ES module layout; no global module-format migration is included. The successful build reports two tracing warnings involving the existing dynamic data-directory storage and `next.config.js`.

Tests cover legacy radius and blank-location behavior; country/combined searches; multiple countries and non-European choices; missing/zero coordinates and the Milan fixture; stable-ID duplicates; pagination and dense-batch splitting; partial results and authentication errors; 429 retry/reset handling and shared pacing; safe error messages; settings validation/persistence; date-only/invalid dates; festivals and tribute filtering; VIP packages; rediscovery history, cross-provider merging and the existing `isNewDate` notification gate. They do not send real emails or calendar requests.

### Remaining limitations

- An individual artist/area exceeding 1,000 results still cannot be fully paged through the Discovery API. It is explicitly reported as incomplete; automatic date-window partitioning is outside this focused change.
- A broad country preset increases runtime and daily API consumption. Rate limiting is process-local; other instances or clients sharing the same API key must coordinate their usage.
- No fresh live-provider validation or visual/browser interaction check was possible in this run. Screenshots should be captured before submitting if desired.
- Existing case-sensitive attraction filtering can still exclude a legitimate festival. The investigation below recommends a separate, narrowly tested matching change.

## Artist/festival matching investigation

The provider resolves artist names through the attractions endpoint, preferring a case-insensitive exact name and otherwise requiring similarity >= 0.9. Cached attraction IDs are then passed to event queries. Returned events are filtered separately: at least one embedded attraction name must exactly match a requested artist, using case-sensitive `artistsArr.includes(attraction.name)`. With no embedded attractions, only a conservative artist-leading title fallback is allowed.

Therefore an event title does **not** have to mention blink-182. Mocked Graspop Metal Meeting 2027, Pinkpop 2027 and Download 2027 listings all pass when the embedded attraction is exactly `blink-182`. An unrelated tribute attraction still fails even if the title mentions the artist. Existing VIP policy can also hide a package when an ordinary listing covers the same venue/night.

A concrete separate defect exists: an artist requested as `blink-182` can resolve to the right attraction ID, yet an event embedding that same ID under `Blink-182` is rejected by the later name-only, case-sensitive filter. A regression characterization test records this existing behavior. Missing or partial festival lineup metadata can likewise fail the name check, but no actual raw responses from the originally missing festivals were supplied, so their exact cause cannot be established.

Recommendation: address artist matching in a separate PR using the resolved ID-to-requested-artist mapping and carefully scoped name normalization/fallbacks, with tests for official attractions, incomplete festival lineups and tribute bands. Do not broadly accept every fuzzy keyword hit or every artist substring. This PR leaves artist identity matching unchanged.

## Repository analysis and scope

- Work is on `feature/ticketmaster-country-search`, created from the local `main` branch. Origin points to the existing `devdems/music-spider-service` fork. No remote configuration was changed.
- The app uses Next.js 16, React 19, Tailwind 4 and JSON-file persistence. Manual and scheduled event searches both use `lib/eventsSearch.js`, which calls the Ticketmaster provider. The settings route delegates to `lib/settings.js`; the UI uses the existing auto-save and field-rendering patterns.
- `lib/eventsStore.js` keeps cross-provider grouping and discovery/calendar history. The tests exercise it unchanged, verifying that rediscovery does not produce a new-date notification candidate.
- No `AGENTS.md`, contribution guide, prior automated test suite or formatting command was found. Upstream issue/PR searches for country search and Ticketmaster did not identify an overlapping implementation; this is a search result, not a guarantee about all upstream work.
- Validation ran locally with temporary data directories and mocked providers. No production installation or Unraid host was accessed. No credentials or personal configuration are included. Nothing has been pushed and no PR has been submitted.

## Changed files

| File | Purpose |
| --- | --- |
| `app/api/events/ticketmaster/route.js` | Search strategies, stable-ID deduplication, bounded pagination, partial-result handling and diagnostics |
| `lib/ticketmasterRequest.js` | Shared pacing, timeouts, safe errors and 429/quota handling |
| `lib/ticketmasterCountries.js` | Supported country catalog, European preset, mode definitions and shared validation |
| `lib/settings.js` | Backward-compatible defaults and validated settings persistence |
| `app/components/SettingsTab.js` | Mode/country controls, conditional geographic fields and validation feedback |
| `app/components/TicketmasterCountryPicker.js` | Searchable global country selector and selection controls |
| `tests/ticketmaster.test.mjs` | Mocked provider, persistence, filter and rediscovery regressions |
| `tests/ticketmasterRequest.test.mjs` | Deterministic request pacing/retries, catalog and validation tests |
| `package.json` | Dependency-free test command with explicit filenames for Node 20/Windows compatibility |
| `Setup-Configuration.md` | User instructions, JSON examples, API costs and limitations |
| `README.md` | Feature and development-check documentation |
| `docs/Ticketmaster-Country-Search-PR.md` | Proposed PR description, investigation, validation and review notes |
