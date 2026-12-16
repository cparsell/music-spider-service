import { getResolvedConfig } from './settings.js'
import { getUpcomingEvents } from './eventsStore.js'
import { getCombinedArtistList } from './combinedArtistList.js'
import { filterEvents } from './digestFilters.js'
import {
  buildEventsEmailHtml,
  buildEventsEmailSubject
} from './emailTemplate.js'
import { sendSmtpEmail } from './smtpNotifier.js'
import { sendGmailMessage } from './gmail.js'
import { getStoredTokens } from './googleTokens.js'

/**
 * Renders a digest as it would be sent right now.
 * @returns {object} {count, subject, html}
 */
export async function buildDigestEmail(digest) {
  const events = filterEvents(await getUpcomingEvents(), digest.filters)
  const knownArtists = new Set(await getCombinedArtistList())
  return {
    count: events.length,
    subject: buildEventsEmailSubject(events, knownArtists, false, digest.name),
    html: buildEventsEmailHtml(events, knownArtists, false, digest.name)
  }
}

// SMTP if it's set up, otherwise the connected Google account.
async function deliver(digest, { subject, html }) {
  const config = await getResolvedConfig()

  const smtpTo = digest.recipient || config.smtpRecipient
  if (config.smtpHost && smtpTo) {
    await sendSmtpEmail({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: config.smtpSecure,
      user: config.smtpUser,
      password: config.smtpPassword,
      from: config.smtpFrom,
      to: smtpTo,
      subject,
      html
    })
    return smtpTo
  }

  const gmailTo = digest.recipient || config.googleEmailRecipient
  if (gmailTo && (await getStoredTokens())) {
    await sendGmailMessage({ to: gmailTo, subject, html })
    return gmailTo
  }

  throw new Error(
    'Email is not set up: configure SMTP or connect Google in Settings, and give the digest or Settings a recipient'
  )
}

/**
 * Builds and sends a digest
 * @returns {object} {sent, count, to} - `sent` is false when nothing matched
 *   and the digest is set to skip empty emails
 */
export async function sendDigest(digest) {
  const email = await buildDigestEmail(digest)
  if (email.count === 0 && digest.skipIfEmpty) {
    return { sent: false, count: 0 }
  }
  const to = await deliver(digest, email)
  return { sent: true, count: email.count, to }
}
