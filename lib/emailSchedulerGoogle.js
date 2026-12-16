import { getResolvedConfig, updateSettings } from './settings.js'
import { getUpcomingEvents } from './eventsStore.js'
import { getCombinedArtistList } from './combinedArtistList.js'
import {
  buildEventsEmailHtml,
  buildEventsEmailSubject
} from './emailTemplate.js'
import { sendGmailMessage } from './gmail.js'
import { mostRecentOccurrence } from './schedule.js'

/**
 * Sends the weekly events digest if it's enabled, a recipient is
 * configured, and this week's scheduled day/time (`weeklyEmailDayOfWeek`/
 * `weeklyEmailTimeOfDay`) has been reached since the last send. Called
 * periodically from instrumentation.js.
 */
export async function checkAndSendWeeklyEmail() {
  const settings = await getResolvedConfig()
  if (!settings.googleWeeklyEmailEnabled || !settings.googleEmailRecipient)
    return

  const scheduledAt = mostRecentOccurrence({
    dayOfWeek: settings.weeklyEmailDayOfWeek,
    timeOfDay: settings.weeklyEmailTimeOfDay
  })
  const last = settings.lastWeeklyEmailSentAt
    ? new Date(settings.lastWeeklyEmailSentAt)
    : new Date(0)
  if (last >= scheduledAt) return

  try {
    const upcoming = await getUpcomingEvents()

    if (upcoming.length > 0) {
      const knownArtists = new Set(await getCombinedArtistList())
      await sendGmailMessage({
        to: settings.googleEmailRecipient,
        subject: buildEventsEmailSubject(upcoming, knownArtists),
        html: buildEventsEmailHtml(upcoming, knownArtists)
      })
      console.info(
        `Weekly email sent to ${settings.googleEmailRecipient} (${upcoming.length} events)`
      )
    } else {
      console.info('Weekly email check: no upcoming events, skipping send')
    }
  } catch (err) {
    console.error('checkAndSendWeeklyEmail() error:', err.message)
  } finally {
    // Always advance the timestamp, even on failure or when there's
    // nothing to send, so a persistent error doesn't retry every check.
    await updateSettings({ lastWeeklyEmailSentAt: new Date().toISOString() })
  }
}
