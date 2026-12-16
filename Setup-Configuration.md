# Configuration

In the web UI, the settings live in the **Settings** tab and changes auto-save as you type.

## Artists

Choose where your "top artists" list comes from, under **Artists > Artist Sources**:

- **Tautulli only** - pulls play counts from your Tautulli instance (Plex). Requires the Tautulli URL, an API key (Tautulli > Settings > Web Interface > API), and optionally a Music Section ID to limit it to one library (find it in Tautulli under Libraries > Music - it appears in the URL as `section_id=X`).
- **Spotify only** - pulls your Spotify top artists. Requires a Spotify app: go to the [Spotify Developer Dashboard](https://developer.spotify.com/), create an app, copy the Redirect URI shown in Music Spider's Spotify section into the app's settings, then paste the app's Client ID back into Music Spider and click **Connect Spotify Account**. Uses OAuth with PKCE, so no Client Secret is needed.
- **Both** - merges the two: Tautulli's real play counts win for any artist it knows about, and Spotify fills in anything Tautulli didn't surface. Requires both sets of credentials above.

### Top Artists configuration

**Top Artists** tab, you can see the list of artists fetched. The list is some combination of three ingredients:

- Long term (all time)
- Medium term (last 6 months)
- Short term (last 4 weeks)

In the same **Top Artists** tab, you can select which of these you want included in the search. The displayed list will immediately reflect your selection.

### Combination

How these are combined is influenced by the **Combination Mode** in **Settings** > **Artists** > **Artist Sources**.

**Combination Modes**:

- **Weighted Mode** (Default): Combines selected top artists lists (short term, long term, etc.) into one list, weighting recent plays more heavily than older ones while still including old favorites.
- **Union of top lists**: Takes the top artists from each individual window (selected terms) and merges them into one deduplicated list.

### Canonical artists and review

The **Custom List** includes saved names and imported artist identities. Configure a Ticketmaster API key, then type at least two characters to find canonical artists with artwork and classification. Use arrow keys and Enter or click a candidate. Manual multiline entry remains available without artist lookup.

Each artist retains its original name, canonical name, alternative names and independent provider IDs. **Verified** means you explicitly selected it; **Automatically matched** requires one unambiguous exact candidate. Fuzzy suggestions, including punctuation and spelling differences, require review. **Needs review** and **Unresolved** records remain available. **Review / correct** lets you select another candidate, add an alternative name, retry resolution or use manual names only. Correction replaces the previous selection unless you explicitly keep it as another listing for the same artist.

**Resolve next 10** processes a bounded batch. Scheduled event searches also resolve at most ten eligible identities, using cached successes and negative/review retry windows. Verified selections are never changed automatically. Spotify imports retain their own IDs; identical names with different source IDs remain separate. Removing a saved name preserves library imports, historical identity records and event history.

The additive `artist-identities.json` sidecar is migrated lazily and idempotently; existing manual lists and event history are not rewritten. Search/detail caching uses `artist-discovery-cache.json`. Both files live in the existing data directory; no extra database service is needed. Back up the data directory before changing versions. To roll back, stop the app and restore the previous application version while preserving existing lists, events and history; the previous version does not use the new sidecar files.

## Event Search

Pick one or more sources under **Event Search > Event Search Sources**:

- **Ticketmaster**:
  - **Note**: The first time Ticketmaster is searched it will take longer. This is so that it can cache the `attraction ID` of each artist. After that, it will batch search 25 artists at a time, making the search process much quicker. It will refresh these `attraction IDs` every 30 days.
  - `Consumer Key` from [Ticketmaster Developer Dashboard](https://developer.ticketmaster.com/). Create an account then create an "app" - use the `Consumer Key` it gives you (not the `Consumer Secret`, which isn't needed for the Discovery API this app uses). **NOTE: Ticketmaster asks you to set a `Redirect URI` but it is unnecessary. You can set it to `http://127.0.0.1/` if required to get the key**
  - `Search mode`: **Geographic radius** (the default) searches near your locations; **Countries** searches entire selected countries; **Combined** runs both and merges duplicate Ticketmaster event IDs. Country searches can find concerts whose venue coordinates are missing or incorrectly set to `0,0`, which radius searches can miss.
  - `Countries`: shown in Countries and Combined modes. Search by country name/code, select checkboxes, remove individual selections, or clear the list. **Add European countries (including UK)** adds the supported European countries without removing your other selections. Countries outside Europe, such as the United States, Australia and Japan, are also available. The list follows Ticketmaster's supported codes, including its legacy separate Northern Ireland code; API availability varies by country.
  - `Lat/Long` of your area can be found at [latlong.net](https://www.latlong.net/). Add more than one location by putting each on its own line.
  - `Radius` (in miles or km) - applies to every location.
  - `Include VIP/hospitality package listings` - Ticketmaster sells VIP, hospitality and premium-seat packages, listed separately alongside the ordinary ticket for the same show ("VIP Packages", "PACKAGE ...", "Premium Packages", "Logen-Seat", "Hospitality"), so one concert can come back as four or five results. Off by default, which keeps just the ordinary listing. Turn it on to get an extra link per package on the show's card. A package is only hidden when the ordinary listing for that same venue and night was found too, so a show should not disappear entirely.
- **JamBase** (off by default): adds shows from other ticketing sources (AXS, DICE, TicketWeb, etc.). Each show gets links to its primary sellers plus a JamBase link, which lists the resale sites (StubHub, SeatGeek, etc.) so they aren't added individually. Get a key from [data.jambase.com](https://data.jambase.com/) - the free Developer plan allows 1,000 calls/month, non-commercial use only, with attribution to JamBase.
  - Artists are searched 25 per request and filtered to your Ticketmaster `Lat/Long`, `Radius` and `Units`, so a full run costs roughly `artists / 25` calls per location. `Max API calls per search` stops a run early as a safety limit.
  - When Ticketmaster is also enabled, JamBase's Ticketmaster links are left out to avoid duplicates.
- **Resident Advisor**: no API key needed. Just open the **Resident Advisor** subsection and use the region search box to find and add your city/country - matching events near those regions are pulled automatically. More than one region can be added.

### Ticketmaster country search

Select **Settings > Event Search > Ticketmaster API > Search mode**, then choose at least one country for Countries or Combined mode. Country requests omit latitude/longitude, radius and units entirely; they require no geocoding service. Geographic fields are hidden in Countries mode unless JamBase needs those shared fields. Combined mode also requires valid coordinates, a positive radius and miles or kilometers.

Changes auto-save after validation. If you clear every country while in Countries or Combined mode, the status bar asks you to select at least one; the invalid form is not saved. Select countries or switch back to Geographic radius to save again. Existing installations remain in Geographic radius mode without any migration. Existing `LAT_LONG`, `RADIUS` and `UNITS` environment fallbacks continue to work. The new options are saved in `settings.json` through the existing settings API; no new environment variables are required.

Settings JSON fragments (merge with your existing configuration; do not replace credentials):

```json
{
  "ticketmasterSearchMode": "country",
  "ticketmasterCountries": ["IT", "GB", "US"]
}
```

```json
{
  "ticketmasterSearchMode": "combined",
  "ticketmasterCountries": ["IT", "BE"],
  "latLong": "46.0569,14.5058",
  "radius": "1000",
  "units": "km"
}
```

To return to geographic searching, set `ticketmasterSearchMode` to `geographic`. Saved countries are retained for later use.

Each distinct country adds one event query per batch of up to 25 distinct resolved attraction IDs, plus pagination and individual keyword fallbacks. Combined mode adds the geographic queries too. Artist resolution runs outside area loops with a ten-artist budget; verified identities are reused without repeated resolution. Selecting the entire European preset therefore costs more requests than a few countries. With one resolved ID per artist and one page per batch, 10, 50 and 100 artists need respectively 1, 2 and 4 event requests per search area. Unresolved names, additional result pages, dense-batch splitting and retries add requests.

The [Discovery API reference](https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/) documents `countryCode` as a single string without guaranteeing a list of countries, so Music Spider issues separate queries for each distinct country. All Ticketmaster requests share a queue in the running process, paced at four requests per second, below the documented default five per second. The documented default daily quota is 5,000 requests. HTTP 429 responses honor retry/reset headers with bounded retries; long cooldowns stop the run and report an error while preserving earlier results. Multiple app instances sharing a key must still coordinate their total usage.

Dense attraction batches are split to avoid Ticketmaster's 1,000-result deep-paging ceiling. If one artist/area alone still exceeds it, accessible pages are retained and the search reports an explicit incomplete-results error. Artist matching and VIP/package filtering still apply to country results. A festival does not need the artist in its title when an embedded attraction ID or reliable normalized name establishes the appearance. Unrelated festival days and tribute artists are excluded; incomplete provider lineup metadata can still prevent discovery.

## Notifications

Configured under the **Notification** section, once events are found:

- **SMTP**: Send email notification using SMTP connection
- **Generic webhook**: enable "Send a weekly webhook digest" under **Webhook** and provide a URL that accepts an incoming POST (e.g. a Discord channel webhook, or a Home Assistant automation with a "Webhook" trigger). Customize the JSON body template using the `{{subject}}`, `{{summary}}`, and `{{count}}` placeholders - each is JSON-escaped automatically. Use the **Send Test Webhook** button to try it out.
- **Google Email**: Use Google API to send a weekly email digest of events. See [Connecting to Google]
- **Google Calendar**: If checked, "Add newly found events to Google Calendar" will sync all new events to the specified calendar. If unchecked, these can be added individually (manually).
- **Google Calendar (Service Account)**: Calendar-only alternative to connecting your own Google account - see [Using a service account for Calendar](#using-a-service-account-for-calendar) below.

### Connecting to Google

Let Music Spider talk to Google (for Email and/or Calendar) by connecting a Google account directly via **OAuth**: in the [Google Cloud Console](https://console.cloud.google.com/), create/select a project, enable the Gmail API and/or Calendar API, then create an OAuth 2.0 Client ID (type: Web application) and add the Redirect URI shown in Music Spider as an authorized redirect URI. Enter the Client ID/Secret, then click **Connect Google Account**. This only works over HTTPS once you're accessing Music Spider from anywhere other than `127.0.0.1`/`localhost` - see [Google OAuth and HTTPS](#google-oauth-and-https) below.

This grants Music Spider send-only email access and calendar-event-creation access at most - never read/delete access to your existing mail or calendar. Review the source yourself before connecting if you want to confirm that.

Use the **Send Test Email** / **Create Test Calendar Event** buttons in Music Spider's Settings to confirm it's wired up correctly.

### Using a service account for Google Calendar

If you only want calendar events (not email), a **GCP service account** is the simplest option - no consent screen, no redirect URI, and no HTTPS needed. You create a service account in the Google Cloud Console, download its JSON key, and share the calendar you want with the service account's email address. Music Spider signs in as that account directly.

Configure it under **Notification → Google Calendar (Service Account)**: check **Use a service account for Google Calendar events**, paste the JSON key (or a path to the key file on disk, if you'd rather mount it into the container), and enter the **Calendar ID** of the calendar you shared. Then use **Verify Calendar Access** and **Create Test Calendar Event** to confirm it works. Full walkthrough: [Giving Music Spider access to a Google Calendar](https://github.com/cparsell/music-spider-service/blob/main/Setup-GoogleCalendarAccess.md).

Caveats worth knowing:

- It covers **calendar events only** - email still needs SMTP or OAuth, since a service account can't send Gmail without domain-wide delegation.
- The Calendar ID is required. A blank/`primary` calendar would write to the service account's own hidden calendar rather than yours, so Music Spider refuses instead.
- While enabled, it takes precedence over the OAuth method for calendar events.
- Music Spider only requests the `calendar.events` scope, so the account can only touch calendars you've explicitly shared with it.

## Google OAuth and HTTPS

If you use OAuth (for Spotify or Google) and access Music Spider from anywhere other than `127.0.0.1`/`localhost` - e.g. a LAN IP, a hostname, or over the internet - **the redirect URI must be reachable at that same address, and Google in particular requires it to be HTTPS**. Put Music Spider behind a reverse proxy with TLS (e.g. Caddy, Traefik, SWAG, or your NAS's built-in reverse proxy) if you want OAuth working from anything other than the same machine.

A GCP service account (see [above](#using-a-service-account-for-google-calendar)) sidesteps this entirely for Calendar, with no HTTPS needed.

---

[Back to README](https://github.com/cparsell/music-spider-service/blob/main/README.md)

Event cards and lists use the browser locale for dates and country-code names. New Ticketmaster results retain venue timezone and unknown-time metadata; unknown times display date only. Festival ticket offers group conservatively only with explicit festival identity, venue and edition-year metadata, retaining individual dates, offer links and artist associations.
