Ticketmaster radius searches missed concerts with invalid venue coordinates, including the reported blink-182 Milan listing. Name-only filtering also rejected festival appearances despite matching provider IDs.

This change adds geographic, country and combined discovery, a global country picker and European/UK preset; canonical identities with aliases and multiple provider IDs; artwork/classification autocomplete and review controls; and ID-first search and festival matching. Shared pacing, bounded resolution, caching, pagination and event deduplication limit provider usage. Fuzzy candidates require review.

Final presentation polish cleans venue addresses, deduplicates identical ticket URLs, conservatively groups festival offers while preserving per-date artist associations and original offer descriptions, localizes dates/times, respects venue timezones and unknown-time flags, and displays countries. Existing VIP/package filters remain unchanged.

Migration is additive and idempotent through a versioned JSON sidecar. Manual/library names, Spotify IDs, event timestamps and notification/calendar history remain compatible. No new dependencies or infrastructure are required.

Validation: full mocked test suite, production build, changed-file ESLint baseline comparison and whitespace checks executed locally. See final results below. Existing lint debt is documented separately; EventsTab retains its pre-existing one error and four warnings with unchanged diagnostic signatures.

The user successfully evaluated core country/Milan/festival discovery, the 43-country European preset including UK, canonical selection and autocomplete in an isolated Unraid container. The final six polish changes were not manually evaluated there. No production or Unraid container was accessed or modified during this work.

Limits: incomplete provider metadata/deep paging can limit discovery; fuzzy ranking only covers returned candidates; JSON storage assumes one writer. Festival grouping requires an edition year in the festival attraction name, explicit festival classification and venue identity and assumes one edition per identity/venue/year; uncertain offers remain separate. Legacy dates without timezone metadata use browser timezone until refreshed. Upstream main advanced to v0.2.30; its digest migration overlaps settings/instrumentation and may require integration before merge.

Architecture, full changed-file inventory, API budgets, migration and rollback: docs/Ticketmaster-Country-Search-PR.md. Isolated deployment/acceptance procedure: docs/Temporary-Unraid-Test.md.

Final automated validation: 78 mocked tests; production build passed with existing tracing warnings; changed-file lint adds no diagnostics (EventsTab retains its baseline one error/four warnings); whitespace checks passed. Earlier Node 26 reruns intermittently encountered Windows EPERM during atomic JSON rename; the final Node 20 run is recorded separately below. No live-provider or Unraid validation of the final polish was performed.

Final Node 20.20.2 result: 78 passed, 0 failed.
