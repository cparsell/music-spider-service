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
 * @param {object} digest
 * @param {array} [newEvents] newly found events to pick from, for an 'on-new'
 *   send; all upcoming events otherwise
 * @returns {object} {count, subject, html}
 */
export async function buildDigestEmail(digest, newEvents) {
  const isNew = !!newEvents
  const events = filterEvents(
    newEvents ?? (await getUpcomingEvents()),
    digest.filters
  )
  const knownArtists = new Set(await getCombinedArtistList())
  return {
    count: events.length,
    subject: buildEventsEmailSubject(events, knownArtists, isNew, digest.name),
    html: buildEventsEmailHtml(events, knownArtists, isNew, digest.name)
  }
}

// Sends by the digest's chosen method. 'auto' uses SMTP if it's set up,
// otherwise the connected Google account.
async function deliver(digest, { subject, html }) {
  const config = await getResolvedConfig()
  const method = digest.method ?? 'auto'

  const smtpTo = digest.recipient || config.smtpRecipient
  if (method !== 'gmail' && config.smtpHost && smtpTo) {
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
  if (method !== 'smtp' && gmailTo && (await getStoredTokens())) {
    await sendGmailMessage({ to: gmailTo, subject, html })
    return gmailTo
  }

  const needed = {
    auto: 'configure SMTP or connect Google in Settings',
    smtp: 'configure SMTP in Settings',
    gmail: 'connect Google in Settings'
  }[method]
  throw new Error(
    `Email is not set up: ${needed}, and give the digest or Settings a recipient`
  )
}

/**
 * Builds and sends a digest.
 * @param {object} digest
 * @param {array} [newEvents] see buildDigestEmail
 * @returns {object} {sent, count, to} - `sent` is false when nothing matched
 *   and the digest is set to skip empty emails
 */
export async function sendDigest(digest, newEvents) {
  const email = await buildDigestEmail(digest, newEvents)
  // A "new events" email with no new events in it is never worth sending.
  if (email.count === 0 && (digest.skipIfEmpty || newEvents)) {
    return { sent: false, count: 0 }
  }
  const to = await deliver(digest, email)
  return { sent: true, count: email.count, to }
}
