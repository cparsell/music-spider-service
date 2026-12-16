import { getDigests, markDigestRun } from './digests.js'
import { sendDigest } from './digestSender.js'
import { mostRecentOccurrence } from './schedule.js'
import { pruneExpiredEvents } from './eventsStore.js'

/**
 * Sends every enabled digest whose scheduled time has been reached since it
 * last ran. Called periodically from instrumentation.js.
 */
export async function checkAndSendDigests() {
  for (const digest of await getDigests()) {
    if (!digest.enabled || digest.trigger.type === 'on-new') continue
    const last = digest.lastRunAt ? new Date(digest.lastRunAt) : new Date(0)
    if (last >= mostRecentOccurrence(digest.trigger)) continue

    try {
      const result = await sendDigest(digest)
      console.info(
        result.sent
          ? `Digest "${digest.name}" sent to ${result.to} (${result.count} events)`
          : `Digest "${digest.name}": no matching events, skipping send`
      )
    } catch (err) {
      console.error(`Digest "${digest.name}" failed: ${err.message}`)
    } finally {
      // Advance even on failure or an empty result, so a persistent error
      // doesn't retry every check.
      await markDigestRun(digest.id)
    }
  }
}

/**
 * Sends each enabled 'on-new' digest the newly found events that pass its
 * filters. Called at the end of an event search; never throws, so an email
 * problem can't stop the rest of the search
 * @param {array} found events that are new, or gained a new date
 */
export async function sendNewEventDigests(found) {
  try {
    const events = pruneExpiredEvents(found)
    if (events.length === 0) return

    for (const digest of await getDigests()) {
      if (!digest.enabled || digest.trigger.type !== 'on-new') continue
      try {
        const result = await sendDigest(digest, events)
        if (!result.sent) continue
        console.info(
          `Digest "${digest.name}" sent to ${result.to} (${result.count} new events)`
        )
        await markDigestRun(digest.id)
      } catch (err) {
        console.error(`Digest "${digest.name}" failed: ${err.message}`)
      }
    }
  } catch (err) {
    console.error('sendNewEventDigests() error:', err.message)
  }
}
