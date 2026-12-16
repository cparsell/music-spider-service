// Turns the old weekly / new-event email checkboxes in Settings into ordinary
// digests with no filters. Runs at server start and does nothing once the
// checkboxes have been cleared.
import { getSettings, getResolvedConfig, updateSettings } from './settings.js'
import { addDigestIfAbsent } from './digests.js'

const KINDS = [
  {
    key: 'weekly',
    name: 'Weekly digest',
    flags: {
      smtp: 'smtpWeeklyEnabled',
      gmail: 'googleWeeklyEmailEnabled'
    }
  },
  {
    key: 'new-events',
    name: 'New events',
    flags: {
      smtp: 'smtpNewEventsEnabled',
      gmail: 'googleNewEventsEmailEnabled'
    }
  }
]

const LAST_SENT = {
  smtp: 'lastWeeklySmtpEmailSentAt',
  gmail: 'lastWeeklyEmailSentAt'
}

// Which digests one kind of email becomes. SMTP is preferred when both send to
// the same address (it needs no sign-in that can expire); different addresses
// each keep their own digest so nobody stops getting mail.
function chooseMethods(checked, config) {
  const recipient = {
    smtp: config.smtpHost ? config.smtpRecipient : '',
    gmail: config.googleEmailRecipient
  }
  const ready = checked.filter(method => recipient[method])
  // Nothing checked is set up: keep one, switched off.
  if (ready.length === 0) return { methods: checked.slice(0, 1), ready: false }

  const sameAddress =
    ready.length === 2 &&
    recipient.smtp.toLowerCase() === recipient.gmail.toLowerCase()
  return { methods: sameAddress ? ['smtp'] : ready, ready: true }
}

// The weekly trigger and last-run time that keep the old cadence. `sources`
// are the old senders this digest replaces.
function weeklySchedule(sources, settings) {
  const sent = sources
    .map(method => settings[LAST_SENT[method]])
    .filter(Boolean)
    .sort()
  const lastRunAt = sent.at(-1)

  // Google had a chosen day and time. SMTP just sent every seven days, so
  // take them from its last send.
  if (sources.includes('gmail')) {
    return {
      lastRunAt,
      trigger: {
        type: 'weekly',
        dayOfWeek: settings.weeklyEmailDayOfWeek ?? 1,
        timeOfDay: settings.weeklyEmailTimeOfDay || '09:00'
      }
    }
  }
  if (!lastRunAt) return { trigger: { type: 'weekly' } }
  const date = new Date(lastRunAt)
  const pad = n => String(n).padStart(2, '0')
  return {
    lastRunAt,
    trigger: {
      type: 'weekly',
      dayOfWeek: date.getDay(),
      timeOfDay: `${pad(date.getHours())}:${pad(date.getMinutes())}`
    }
  }
}

export async function migrateLegacyNotifications() {
  const settings = await getSettings()
  const config = await getResolvedConfig()
  const cleared = {}

  for (const { key, name, flags } of KINDS) {
    const checked = ['smtp', 'gmail'].filter(method => settings[flags[method]])
    if (checked.length === 0) continue

    const { methods, ready } = chooseMethods(checked, config)
    for (const [i, method] of methods.entries()) {
      // A digest that stands in for both old senders takes both histories.
      const sources = methods.length === 1 ? checked : [method]
      const { trigger, lastRunAt } =
        key === 'weekly'
          ? weeklySchedule(sources, settings)
          : { trigger: { type: 'on-new' } }
      const digest = {
        name: i === 0 ? name : `${name} (Google)`,
        method,
        enabled: ready,
        trigger
      }
      // A fixed id means a restart partway through can't create duplicates.
      if (
        await addDigestIfAbsent(`settings-${key}-${method}`, digest, lastRunAt)
      ) {
        console.info(
          `Moved the "${digest.name}" email from Settings to Digests`
        )
      }
    }
    for (const method of checked) cleared[flags[method]] = false
  }

  if (Object.keys(cleared).length > 0) await updateSettings(cleared)
}
