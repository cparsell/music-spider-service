import { readJsonFile, writeJsonFile, withLock } from './jsonStore.js'
import { validateTicketmasterSearch } from './ticketmasterCountries.js'

const SETTINGS_FILE = 'settings.json'

const DEFAULT_SETTINGS = {
  theme: 'grayscale', // "grayscale" | "catppuccin-mocha"
  maxTopArtistsCount: 250,
  combinedTopArtistsMode: 'weighted',
  artistSource: 'tautulli', // "tautulli" | "spotify" | "both" | "none"
  eventSearchTerms: ['short_term', 'medium_term', 'long_term'],
  eventSearchSources: ['ticketmaster', 'resadvisor'],
  topArtistsAutoRefreshDays: 2,
  lastTopArtistsRefreshAt: '',
  eventSearchAutoRefreshEnabled: false,
  eventSearchAutoRefreshDays: 7,
  lastEventSearchAt: '',

  tautulliUrl: '',
  tautulliApiKey: '',
  tautulliMusicSectionId: '',

  spotifyClientId: '',
  spotifyRedirectUri: '',

  ticketmasterApiKey: '',
  ticketmasterSearchMode: 'geographic',
  ticketmasterCountries: [],
  // JamBase Events API key (free tier: 1,000 calls/month, non-commercial).
  jambaseApiKey: '',
  // Hard stop on JamBase API calls per search run. The free plan allows 1,000
  // a month and a full run costs roughly artists / 25 per location.
  jambaseMaxCallsPerSearch: 60,
  latLong: '',
  radius: '',
  units: '',
  // Ticketmaster lists VIP/hospitality/premium-seat add-ons as separate
  // events alongside the ordinary ticket for the same show (see
  // isPackageListing in app/api/events/ticketmaster/route.js). Off by
  // default, since for most people they're noise on top of the real listing.
  includeTicketPackages: false,

  raRegion: '',

  googleEmailRecipient: '',
  calendarId: '',

  googleClientId: '',
  googleClientSecret: '',
  googleRedirectUri: '',
  // Calendar-only alternative to OAuth above - a GCP service account the
  // user shares a calendar with. Takes precedence over OAuth for calendar
  // events when enabled.
  googleServiceAccountEnabled: false,
  googleServiceAccountJson: '', // the key file's JSON, or a path to it
  googleServiceAccountCalendarId: '',
  googleWeeklyEmailEnabled: false,
  googleNewEventsEmailEnabled: false,
  weeklyEmailDayOfWeek: 1, // 0 = Sunday ... 6 = Saturday
  weeklyEmailTimeOfDay: '09:00',
  lastWeeklyEmailSentAt: '',
  googleCalendarSyncEnabled: false,

  // Independent calendar target - works alongside (not instead of) the
  // Google options above, for any CalDAV server (Nextcloud, Radicale,
  // Baikal, iCloud, Fastmail, etc). caldavUrl is the specific calendar
  // collection's URL, not just the server root.
  caldavEnabled: false,
  caldavUrl: '',
  caldavUsername: '',
  caldavPassword: '',
  caldavSyncEnabled: false,

  webhookEnabled: false,
  webhookUrl: '',
  webhookBoldFormat: '',
  webhookBulletFormat: '',
  webhookTemplate: '{\n  "content": "{{summary}}"\n}',
  lastWeeklyWebhookSentAt: '',

  smtpWeeklyEnabled: false,
  smtpNewEventsEnabled: false,
  smtpHost: '',
  smtpPort: 465,
  smtpSecure: true, // false = STARTTLS on submission port, true = implicit TLS (e.g. port 465)
  smtpUser: '',
  smtpPassword: '',
  smtpFrom: '',
  smtpRecipient: '',
  lastWeeklySmtpEmailSentAt: ''
}

// Settings a user has explicitly saved, falling back to these env vars when
// a field is blank - lets the app keep working from .env.local until
// someone overrides a value from the Settings tab.
const ENV_FALLBACKS = {
  tautulliUrl: 'TAUTULLI_URL',
  tautulliApiKey: 'TAUTULLI_API_KEY',
  tautulliMusicSectionId: 'TAUTULLI_MUSIC_SECTION_ID',
  spotifyClientId: 'SPOTIFY_CLIENT_ID',
  spotifyRedirectUri: 'SPOTIFY_REDIRECT_URI',
  ticketmasterApiKey: 'TICKETMASTER_CONSUMER_KEY',
  jambaseApiKey: 'JAMBASE_API_KEY',
  latLong: 'LAT_LONG',
  radius: 'RADIUS',
  units: 'UNITS',
  raRegion: 'RA_REGION',
  googleEmailRecipient: 'EMAIL_RECIPIENT',
  calendarId: 'CALENDAR_ID',
  googleClientId: 'GOOGLE_CLIENT_ID',
  googleClientSecret: 'GOOGLE_CLIENT_SECRET',
  googleRedirectUri: 'GOOGLE_REDIRECT_URI',
  googleServiceAccountJson: 'GOOGLE_SERVICE_ACCOUNT_JSON',
  googleServiceAccountCalendarId: 'GOOGLE_SERVICE_ACCOUNT_CALENDAR_ID',
  caldavUrl: 'CALDAV_URL',
  caldavUsername: 'CALDAV_USERNAME',
  caldavPassword: 'CALDAV_PASSWORD',
  webhookUrl: 'WEBHOOK_URL',
  smtpHost: 'SMTP_HOST',
  smtpPort: 'SMTP_PORT',
  smtpUser: 'SMTP_USER',
  smtpPassword: 'SMTP_PASSWORD',
  smtpFrom: 'SMTP_FROM',
  smtpRecipient: 'SMTP_RECIPIENT'
}

// Lowest-priority fallback, used only when neither a saved setting nor an
// env var provides a value - i.e. sane defaults for a brand new setup.
// A function (not a static object) since the redirect URIs depend on
// whatever port the app is actually running on.
function getHardcodedDefaults() {
  const port = process.env.PORT || 6100
  return {
    radius: '30',
    units: 'miles',
    spotifyRedirectUri: `http://127.0.0.1:${port}/api/spotify/callback`,
    googleRedirectUri: `http://127.0.0.1:${port}/api/google/callback`
  }
}

export async function getSettings() {
  const stored = await readJsonFile(SETTINGS_FILE, {})
  return { ...DEFAULT_SETTINGS, ...stored }
}

export async function updateSettings(patch) {
  return withLock(SETTINGS_FILE, async () => {
    const current = await readJsonFile(SETTINGS_FILE, {})
    const updated = { ...DEFAULT_SETTINGS, ...current, ...patch }
    if ('ticketmasterSearchMode' in patch || 'ticketmasterCountries' in patch ||
      (updated.ticketmasterSearchMode === 'combined' &&
        ['latLong', 'radius', 'units'].some(key => key in patch))) {
      // Resolve the shared geographic defaults before validating combined mode.
      const config = { ...updated }
      for (const key of ['latLong', 'radius', 'units']) {
        config[key] ||= process.env[ENV_FALLBACKS[key]] || getHardcodedDefaults()[key]
      }
      const { countries } = validateTicketmasterSearch(config)
      updated.ticketmasterCountries = countries
    }

    // Starting the weekly-email clock from the moment it's turned on, so
    // enabling it doesn't immediately fire an email.
    if (patch.googleWeeklyEmailEnabled && !current.googleWeeklyEmailEnabled) {
      updated.lastWeeklyEmailSentAt = new Date().toISOString()
    }

    // Same idea for the weekly webhook.
    if (patch.webhookEnabled && !current.webhookEnabled) {
      updated.lastWeeklyWebhookSentAt = new Date().toISOString()
    }

    // Same idea for the weekly SMTP email.
    if (patch.smtpWeeklyEnabled && !current.smtpWeeklyEnabled) {
      updated.lastWeeklySmtpEmailSentAt = new Date().toISOString()
    }

    // Same idea for events auto-search: don't immediately search just
    // because the setting was turned on.
    if (
      patch.eventSearchAutoRefreshEnabled &&
      !current.eventSearchAutoRefreshEnabled
    ) {
      updated.lastEventSearchAt = new Date().toISOString()
    }

    await writeJsonFile(SETTINGS_FILE, updated)
    return updated
  })
}

/**
 * Settings merged with env var fallbacks for anything left blank. This is
 * what the rest of the app (Tautulli/Ticketmaster/RA calls) should read from
 * so a saved setting always takes precedence over .env.local.
 */
export async function getResolvedConfig() {
  const settings = await getSettings()
  const resolved = { ...settings }
  for (const [key, envVar] of Object.entries(ENV_FALLBACKS)) {
    if (!resolved[key]) resolved[key] = process.env[envVar] || ''
  }
  for (const [key, value] of Object.entries(getHardcodedDefaults())) {
    if (!resolved[key]) resolved[key] = value
  }
  return resolved
}
