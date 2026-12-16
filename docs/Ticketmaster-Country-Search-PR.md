# Improve concert discovery with country-based search, canonical artist selection and provider ID matching

## Proposed pull request description

Ticketmaster radius searches miss concerts whose venue coordinates are absent or wrong. Artist name-only filtering also rejects legitimate festival appearances when market spelling differs from the saved name, even when the attraction ID is correct.

Add geographic, country and combined search modes, a worldwide country picker with a European/UK preset, and canonical artist selection using Ticketmaster autocomplete. Persist original names, aliases and provider identifiers in an additive JSON sidecar. Search and match by attraction ID first, normalize reliable names consistently, and require review for fuzzy or ambiguous candidates. Keep manual entry, existing event history, source integrations and package filtering.

Validation: 71 mocked tests pass on Node 26.13.1 and Node 20.20.2; production build passes. Full ESLint retains the existing 17 errors and 5 warnings, with no new diagnostics. See validation details below and the [isolated Docker deployment and acceptance plan](Temporary-Unraid-Test.md).

## Repository and architecture review

The application uses Next.js 16, React 19, Tailwind 4 and JSON files, with no relational database or external queue. Both manual and scheduled event searches use the existing event-search orchestration. Tautulli/Plex supplies artist names and play counts; Spotify already supplies stable IDs but previously discarded them. Manual artists are strings in manual-artists.json. Existing event aggregation, calendar references, discovery dates and notification gates live in the unchanged eventsStore module.

The prior matching defect was in the final event filter: a case-sensitive attraction-name comparison could reject the correct attraction ID. The new filter retains the requested identity-to-ID mapping and uses IDs before names. A regression now expects the differently cased official attraction to match.

No new dependency, account, mandatory service or infrastructure is introduced. Existing country functionality is preserved. No production data was used, no Unraid connection was made, and no commits were pushed or PR submitted.

## Artist model and migration

New file: DATA_DIR/artist-identities.json.

~~~json
{
  "version": 1,
  "artists": [{
    "id": "local-uuid",
    "originalName": "Blink 182",
    "name": "blink-182",
    "aliases": ["blink-182"],
    "providerIds": {
      "ticketmaster": ["K8vZ9171pNf"],
      "spotify": ["source-artist-id"]
    },
    "sources": ["manual", "spotify"],
    "status": "verified",
    "candidates": [],
    "checkedAt": 1797379200000,
    "retryAt": null
  }]
}
~~~

UUIDs identify local records. Every provider key supports an array of IDs; Spotify IDs are retained independently and never treated as Ticketmaster IDs. Image, classification, timestamps, revision and manualOnly metadata are optional.

Migration is additive and idempotent under the existing JSON lock. It registers manual strings and all available imported cache entries without changing the original files. New imports register identities and retain Spotify artwork/IDs. Name-only Plex/Tautulli records retain their original names. Same-name records with different Spotify IDs stay separate; ambiguous name-only callers cannot choose between them. Aliases cannot claim another identity's name, and a Ticketmaster ID cannot be assigned to two records silently.

Migration performs no network lookups. The artist management API lazily migrates existing data; source imports and search-list construction also register records. Unsupported sidecar versions fail without overwriting data. Historical identity records remain available for review after a saved name is removed; their presence alone does not include them in event searches.

Events, manual/ignored strings, imported cache structure, existing event grouping keys and notification/calendar history remain compatible. Returned provider lineup names remain unchanged, avoiding a rewrite of event history. Only one application instance should write a given data directory, as before.

Rollback: stop the test application and restore the prior code. Original lists and events remain readable. Preserve or move aside the two new sidecars (artist-identities.json and artist-discovery-cache.json); do not delete event history. Provider IDs retained on imported cache entries are additive fields ignored by old consumers.

## Resolution and management

Strict normalization uses Unicode NFKC, lowercasing, sanitized whitespace, typographic apostrophes and dash normalization. Meaningful punctuation stays distinct: Pink is not automatically P!NK, and Blink 182 is not automatically blink-182. A separate punctuation/diacritic-insensitive similarity score ranks suggestions only. There are no hardcoded artist equivalences.

| State | Behavior |
| --- | --- |
| verified | Explicit provider detail selection; never replaced by automatic resolution |
| automatically_matched | One strict exact candidate, complete bounded candidate set, no known homonym or ID conflict; expires after 30 days |
| needs_review | Fuzzy, duplicate-name, conflicting-ID or truncated candidates; retry after 7 days |
| unresolved | No candidate; negative retry after 1 day; original name remains available |

An explicit retry refreshes candidate lookup. Manual-only mode stops automatic resolution and retains name-based discovery. Manual edits win racing automatic responses. An expired automatic match that cannot be confirmed drops its stale provider metadata.

Artist management includes artwork, canonical/original names, alternatives, status, candidate search, correction, optional additional provider listing, aliases, manual multiline entry and a bounded Resolve next 10 action. Removing a saved name does not remove source imports or events. Known aliases deduplicate search lists and keep saved/ignored lists mutually exclusive.

Autocomplete uses a 350 ms debounce, 2-character minimum, 120-character maximum, cancellation and stale-response protection, loading/error/empty states, a combobox/listbox with active descendant, arrow/Enter/Escape controls and image/classification/upcoming-listing metadata. Provider IDs are never entered by users. Identical metadata may still require an informed manual choice.

## Provider evaluation

- [Ticketmaster Discovery API](https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/) offers attraction search and detail endpoints, artwork, classification and stable attraction IDs. It is the implemented discovery source, with locale=* and spellcheck-enabled candidate search.
- [JamBase search documentation](https://data.jambase.com/api/docs/search) describes artist lookup by artistName/genre and event filtering by artist IDs/slugs. It could support a future independent JamBase identity picker. Existing JamBase event discovery remains unchanged; no extra lookup quota is spent or cross-provider ID mapping inferred.
- [Spotify artist search](https://developer.spotify.com/personal/documentation/web-api/reference/search) offers OAuth artist lookup, IDs and images. Existing Spotify import IDs/artwork are now preserved. Adding another search UI is unnecessary for obtaining Ticketmaster identities and would add authorization/quota work.
- Resident Advisor's existing integration searches events through GraphQL. No new artist-search contract is assumed or added. Tautulli/Plex names do not establish a Ticketmaster identity.

[Current JamBase limits](https://data.jambase.com/api/docs/rate-limits) are plan-dependent, including per-minute/hour/month limits and separate origin-admission/quota responses. Do not rely on old free-tier quota comments in the existing integration when planning usage. This change does not revise JamBase behavior.

## Event discovery and matching

Verified/automatic attraction IDs are deduplicated and batched 25 per event query, in every search mode. Unresolved records keep individual keyword queries. The legacy attraction cache is a discovery hint until its existing expiry, not a verified identity; it cannot authorize conflicting structured IDs or ambiguous name matches.

Matching order:

1. Matching embedded attraction ID establishes the artist even when the event title contains only a festival name.
2. A conflicting embedded ID cannot be rescued by a coincidentally identical name when a known ID exists.
3. Otherwise use strict normalized canonical/original/explicit alias names from structured attractions, excluding uncertain identities and tribute/cover names.
4. Only when attractions are absent, accept a conservative artist-leading title with a recognized separator; suppress tribute titles and uncertain identities.

A generic festival pass or a different day does not inherit the entire festival's lineup. Graspop, Pinkpop, Download and I-Days fixtures establish the association using actual embedded artist evidence. No claim is made about current live inventory at those festivals.

An unconditional extra keyword query for every resolved artist would duplicate requests without establishing that incomplete metadata belongs to the artist. It is therefore not added. Consequently, an event that omits an established artist from both its attraction indexing and structured metadata can remain undiscoverable; this is a documented coverage limit.

Geographic mode stays the default, with existing environment fallbacks and blank-location compatibility. Country queries omit latlong/radius/unit. Combined searches merge countries and configured geographic locations. Countries are validated against the supported global catalog, including provider legacy codes; the European preset includes GB, ND and supported transcontinental entries, preserving other selected countries.

Raw results are merged by stable Ticketmaster event ID before artist/date parsing and existing VIP/package policy. Date-only listings work; malformed dates are reported. Dense ID batches split at the 1,000-result deep-paging ceiling; a single oversized artist/area reports incomplete results while retaining accessible pages. Cancellation, partial failures and authorization errors preserve results already fetched.

### Configuration examples

Country mode:

~~~json
{
  "ticketmasterSearchMode": "country",
  "ticketmasterCountries": ["IT", "GB", "US"]
}
~~~

Combined mode:

~~~json
{
  "ticketmasterSearchMode": "combined",
  "ticketmasterCountries": ["IT", "BE"],
  "latLong": "46.0569,14.5058",
  "radius": "1000",
  "units": "km"
}
~~~

Invalid country/combined saves return HTTP 400 without replacing saved settings. Switching modes retains selected countries.

## Request budgets and caches

The [Ticketmaster reference](https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/) documents default limits of 5 requests/second, 5,000/day, and deep paging with size * page < 1000. countryCode is a scalar; use one country per query rather than assuming undocumented multi-country semantics.

All attraction search/detail, resolution, event pages and retries share a process-wide serial queue at 4 requests/second, with 30-second request timeouts. HTTP 429 honors Retry-After seconds/date and reset headers, with at most two retries. Cooldowns over 60 seconds stop promptly and are retained for subsequent calls. Authentication failures stop the run. Provider failures are not cached as no-match, and diagnostics omit credential-bearing URLs/bodies.

Autocomplete and detail responses persist in artist-discovery-cache.json: positive results 7 days, empty searches 1 day, up to 1,000 unexpired keys. Concurrent identical requests share work; at most 12 distinct discovery operations can be in flight. Candidate search reads at most two pages of 20 and marks truncation. Resolution is limited to 10 eligible artists per event run or explicit bulk action, outside area loops. Deferred artists keep keyword queries.

For A configured areas used by the selected mode, I distinct usable attraction IDs and U unresolved names, first-page event calls are approximately:

A * (ceil(I / 25) + U)

Verified IDs need no recurring resolution call. Assuming one ID per artist, no unresolved names and one event page per batch:

| Artists | 1 area | 5 areas | 10 areas |
| --- | --- | --- | --- |
| 10 | 1 | 5 | 10 |
| 50 | 2 | 10 | 20 |
| 100 | 4 | 20 | 40 |

For entirely cold unresolved libraries, a conservative upper bound for first-page work is A * artists event calls plus 10–20 candidate lookup calls for the first 10 eligible artists. At one area, that is 20–30, 60–70 and 110–120 requests for 10, 50 and 100 artists respectively. Successful resolution lowers the keyword count immediately. Each cold autocomplete term adds 1–2 calls, and a selected uncached detail adds 1; warm queries/verified resolution add zero. These estimates exclude retries, extra pages and dense-batch splits.

Negative/review retry windows prevent re-resolving the library each scheduled run. There is no persistent daily quota ledger or cross-instance coordination. A broad European preset and unresolved large libraries can still consume substantial daily quota; start with a few countries and resolve identities first.

## Validation

Executed locally on Windows, December 16, 2026:

| Check | Result |
| --- | --- |
| npm test, Node 26.13.1 | 71 passed, 0 failed |
| Same suite, official Node 20.20.2 | 71 passed, 0 failed |
| npm run build | Passed; existing Google Fonts need network on a fresh build |
| Full ESLint | Existing 17 errors and 5 warnings; no new diagnostics |
| Baseline comparison | Rule/primary-message/severity/source-line signatures match main in ArtistListManager, EventsTab, SettingsTab and TopArtistsTab |
| Changed/new JavaScript and tests | No introduced ESLint diagnostics |
| git diff --check and new-file whitespace/final-newline checks | Passed |
| Isolated HTTP smoke tests | Homepage/settings/manual identity APIs, normalization, rejection, alias persistence and server restart checked without provider credentials |
| Docker build/export | Not executed: Docker is not installed/available here; no archive or checksum claimed |
| Browser/screenshots | Not available: browser host unavailable and no browser surfaces exposed |

The existing project has no formatter command. Whitespace checks and ESLint were used without adding a formatting dependency. Node emits the existing mixed-module-layout warning; the build emits existing dynamic JSON-storage/next.config tracing warnings.

Tests cover normalization and candidate ranking; actual debounce/cancellation helper behavior; API selection and persistence; aliases and duplicate prevention; Spotify identity separation; idempotent migration and unsupported schema protection; verified/manual race protection; expiration and failures; budgets, cache and 429 behavior; all search modes; Milan zero/missing coordinates; pagination/splitting/partial results; ID conflicts, case changes, festival-day association, tribute/title fallbacks and packages; stable event deduplication; unchanged rediscovery/calendar history and isNewDate notification gating. No real notification or external calendar call is sent.

The Milan fixture is the reporter-supplied BLINK 182 | I-Days Milano 2027, June 13, 2027, Ippodromo SNAI San Siro, IT, attraction K8vZ9171pNf, coordinates 0,0. A fresh live response has not been claimed. Browser keyboard behavior and visual appearance remain manual acceptance items.

## Changed files

| Area | Files |
| --- | --- |
| Country search/settings | lib/ticketmasterCountries.js, lib/settings.js, app/components/SettingsTab.js, app/components/TicketmasterCountryPicker.js |
| Provider requests/events | lib/ticketmasterRequest.js, lib/ticketmasterArtists.js, app/api/events/ticketmaster/route.js |
| Identity model/resolution | lib/artistIdentityNames.js, lib/artistIdentities.js, lib/artistManagement.js, lib/artistLists.js |
| Imports/search list | lib/spotify.js, lib/artistSources.js, lib/combinedArtistList.js |
| Artist APIs | app/api/artists/search/route.js, app/api/artists/identities/route.js, app/api/artists/manual/route.js |
| Artist UI | app/components/ArtistAutocomplete.js, app/components/ArtistIdentityManager.js, lib/artistAutocomplete.js, app/components/HomeClient.js |
| Isolated startup | instrumentation.js |
| Tests | tests/ticketmaster.test.mjs, tests/ticketmasterRequest.test.mjs, tests/artistIdentities.test.mjs, package.json |
| Documentation | README.md, Setup-Configuration.md, this review package, Temporary-Unraid-Test.md |

## Review and remaining risks

Review the additive sidecar migration and identity/status transitions first, then the ID-first event filter, shared requester and unchanged event-store contract. Review UI/combobox behavior with the acceptance plan before submission. Local commits separate country discovery, normalization, identity/matching, UI, source/list migration integration, and tests/documentation. Resolution and migration persistence rules stay with the identity model.

Strict exact names still provide less assurance than explicit provider selection. A bounded candidate set that is truncated is never auto-confirmed; provider data itself can still be incomplete. Fuzzy suggestions are ranked only among candidates the provider returns, so a misspelling can yield no suggestions. Manual-only fallback remains conservative and may miss legitimate shows. No automatic broad fuzzy equivalence, every-day festival assignment or live inventory guarantee is introduced.

Single-artist results beyond deep paging, simultaneous application instances, unavailable browser validation, existing lint debt and the unbuilt Docker image remain practical limits. The [temporary deployment guide](Temporary-Unraid-Test.md) includes manual acceptance, persistence, API-budget and notification-dedup checks. Nothing has been pushed or submitted.

## Final presentation polish and user evaluation

The user reports successful manual evaluation of the core implementation in an isolated Unraid container: country discovery, 43-country European preset including UK, Milan blink-182 discovery, autocomplete artwork/classification, Blink 182 and Pink canonical selection, and Download/Graspop/Pinkpop appearances. These are user-reported results. The final six presentation changes have not been manually tested on Unraid. No production or temporary container was accessed or changed during development.

Final polish omits missing/repeated address components; deduplicates conservatively normalized URLs while preserving distinct paths, queries and fragments; removes duplicate list-view link rendering; displays provider countries with localized-code fallback; and uses browser-locale Intl date/time formatting. Ticketmaster absolute dateTime is preferred to server-local parsing. Venue timezone and provider local date/time/unknown-time flags are stored additively per date, without rewriting existing timestamps. Unknown times display date only; legitimate early-morning times remain visible. Legacy dates without timezone metadata retain browser-timezone display until refreshed.

Festival offers group only with an explicitly festival-classified attraction ID, venue ID and matching year explicitly present in the festival attraction name. Missing metadata keeps cards separate. Grouped offers retain original descriptions/URLs, dates and date-specific artists; the card does not apply the union of artists to every day. Year-based edition grouping assumes one edition per festival identity/venue/year; unusual multiple editions require separate provider identities. Existing package filtering is unchanged. No grouping is inferred from similar titles alone.

Focused regression tests cover address cleanup, URL options, localized countries, Slovenian dates, venue offsets, early morning, date-only/TBA and floating times, conservative festival keys and persisted per-date offer associations. Final validation results are recorded in the PR description.

Current upstream main was fetched at 5c063fc (v0.2.30), two commits beyond the branch base. The three-dot branch diff contains only this feature's changes; upstream digest migration changes are not reverted. The branch has not been rebased; integration with the latest digest-related settings/instrumentation changes may need conflict resolution before merge.

Final automated validation: 78 mocked tests; production build passed with existing tracing warnings; changed-file lint adds no diagnostics (EventsTab retains its baseline one error/four warnings); whitespace checks passed. Earlier Node 26 reruns intermittently encountered Windows EPERM during atomic JSON rename; the final Node 20 run is recorded separately below. No live-provider or Unraid validation of the final polish was performed.

Final Node 20.20.2 result: 78 passed, 0 failed.
