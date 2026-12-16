# Music Spider

Music Spider finds your most-listened-to artists from Plex (via Tautulli) and/or Spotify, cross-references that list against event search APIs to find upcoming shows near you, and notifies you by email, calendar, or a generic webhook. It finds concerts of your favorite artists.

![Sidenotes Basics](https://github.com/cparsell/music-spider-service/blob/main/Screenshot-EventsTab-2026-08-19.png)

I first programmed [Music Spider](https://github.com/cparsell/music-spider) in Google Apps Script in 2023. It came about because I almost missed out on a concert I would've regretted missing - and I try to avoid using services that likely sell my data and send me spam mail. For a few years this Google Apps Script version worked fine for me but eventually I wanted to get it out of Google's servers, host it myself, and make it easier to share with others.

The only two ticket APIs (currently) free and available ot use are Ticketmaster and Resident Advisor. Correct me if I'm wrong but I've looked for others. When I first wrote this in 2023, there were only a few other GitHub projects that demonstrated using Resident Advisor's GraphQL API but I had to do some graphQL-fu to figure out how to use it flexibly.

## About

### Features

- **Top Artists tracking:** from Tautulli, Spotify, both, or manual-only (no API fetching); ranks your top artists in short term, medium term, and long-term windows; optional scheduled auto-refresh
- **Custom list:** select canonical Ticketmaster artists with artwork and autocomplete, review uncertain matches, or pin names manually; original names and aliases remain available
- **Ignore list:** exclude specific artists from top-artists and event search entirely (e.g. artists who are not alive, not touring, or you're just not going to see them live)
- **Event search:** Ticketmaster, Resident Advisor and/or JamBase matched against your list of artists - schedule weekly event searches to update the list or start the search manually
- **Ticketmaster search areas:** geographic radius, selected countries worldwide, or both; country searches also find venues with missing or zero coordinates. Includes a supported European countries preset with the UK. [Configuration](Setup-Configuration.md#ticketmaster-country-search).
- **Events UI:** Peruse the discovered events in card and list views, sortable columns, per-event delete/ignore. Status of events is included if tickets are listed as `offsale`, `canceled`, `postponed`, or `rescheduled`). Dates of a presale are included as well.
- **Notifications:**
  - Weekly event digest email
  - Email when new events are discovered
  - Calendar sync - via a connected Google account (OAuth) or a GCP service account (no OAuth consent screen or HTTPS needed), or CalDAV (Nextcloud, Radicale, Baikal, iCloud, Fastmail, etc.)
  - generic JSON webhook (e.g. Discord, Home Assistant)
- **Settings UI:**
- **Theming:** Grayscale and Catppuccin Mocha themes

#### Goal Features

- [ ] Expand listening history sources (e.g. Last.fm, Jellyfin, Apple Music, Amazon Music, Deezer... Let me know which I should prioritize if there's one you'd like)

### Tech Stack

- **Framework:** Next.js 16 (App Router) with React 19
- **Styling:** Tailwind CSS 4
- **Runtime:** Node 20, packaged as a Docker image
- **Storage:** flat JSON files on disk (no database) - settings, event store, artist lists, and caches, managed through a small file-store module with read/write locking
- **Auth:** OAuth flows for Spotify and Google, using popup windows for the consent step
- **External APIs:**
  - Tautulli API,
  - Spotify Web API,
  - Ticketmaster Discovery API,
  - Resident Advisor's public GraphQL API,
  - Google Gmail/Calendar APIs
- **Deployment:** Docker / Docker Compose, with instructions for Unraid as well

### Requirements

- Docker
- Artists Source Options:
  - Tautulli: API key needed (from Tautulli settings)
  - Spotify: API key from [developer.spotify.com](https://developer.spotify.com/)
- Event Search options:
  - Ticketmster: Consumer Key from [developer.ticketmaster.com](https://developer.ticketmaster.com/)
- Options for Notifications
  - SMTP email connection
  - Custom webhook - can be used to send event summary to Discord, Slack, etc.
  - OAuth connection to Google (requires an HTTPS connection if redirect URI is anything other than `localhost`)
  - GCP service account for Google Calendar ([setup](https://github.com/cparsell/music-spider-service/blob/main/Setup-GoogleCalendarAccess.md)) - calendar events only, but no OAuth client or HTTPS needed

## Installation

- [Docker Compose](https://github.com/cparsell/music-spider-service/blob/main/Setup-DockerCompose.md)
- [Unraid](https://github.com/cparsell/music-spider-service/blob/main/Setup-Unraid.md)

## Configuring the app

- [Configuration](https://github.com/cparsell/music-spider-service/blob/main/Setup-Configuration.md)

## Development checks

Install dependencies with `npm ci`, then run `npm test` for mocked artist identity, Ticketmaster and request-limiter regressions, `npm run lint` for ESLint, and `npm run build` for a production build. Tests use isolated temporary data directories and never call providers. No additional testing dependencies are required. The build downloads the configured Google Fonts, so it requires network access on a fresh machine.

See the [complete PR review package](docs/Ticketmaster-Country-Search-PR.md) for identity migration, request budgets and validation limits, and the [isolated Unraid test guide](docs/Temporary-Unraid-Test.md) for Docker commands and manual acceptance. Set `DISABLE_SCHEDULED_TASKS=true` only when intentionally disabling all startup and hourly background jobs, such as in the isolated test container.

## License

[MIT](LICENSE)

## Support

[Buy me a coffee](https://buymeacoffee.com/netsurgem)
