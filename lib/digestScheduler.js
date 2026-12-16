import { getDigests, markDigestRun } from './digests.js'
import { sendDigest } from './digestSender.js'
import { mostRecentOccurrence } from './schedule.js'

/**
 * Sends every enabled digest whose scheduled time has been reached since it
 * last ran. Called periodically from instrumentation.js.
 */
export async function checkAndSendDigests() {
  for (const digest of await getDigests()) {
    if (!digest.enabled) continue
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
