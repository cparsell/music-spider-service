// Runs once when the Next.js server starts. Used to set up periodic
// background checks (weekly events-digest email/webhook, top-artists
// auto-refresh, events auto-search) - this app has no external cron/queue
// infra, so a simple in-process interval is enough for a single-instance,
// personal-use deployment.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  // Isolated evaluation containers can disable every background task,
  // including the otherwise unconditional library refresh at startup.
  if (process.env.DISABLE_SCHEDULED_TASKS === 'true') return

  const { checkAndSendWeeklyEmail } =
    await import('./lib/emailSchedulerGoogle.js')
  const { checkAndSendWeeklyWebhook } =
    await import('./lib/webhookScheduler.js')
  const { checkAndSendWeeklySmtpEmail } =
    await import('./lib/emailSchedulerSmtp.js')
  const { checkAndSendDigests } = await import('./lib/digestScheduler.js')
  const { checkAndRefreshTopArtists } =
    await import('./lib/topArtistsRefreshScheduler.js')
  const { checkAndRunEventSearch } =
    await import('./lib/eventsSearchScheduler.js')
  const { pruneAndSaveExpiredEvents } = await import('./lib/eventsStore.js')
  const CHECK_INTERVAL_MS = 60 * 60 * 1000 // hourly

  const runChecks = () => {
    checkAndSendWeeklyEmail().catch(err =>
      console.error('Weekly email scheduler error:', err)
    )
    checkAndSendWeeklyWebhook().catch(err =>
      console.error('Weekly webhook scheduler error:', err)
    )
    checkAndSendWeeklySmtpEmail().catch(err =>
      console.error('Weekly SMTP email scheduler error:', err)
    )
    checkAndSendDigests().catch(err =>
      console.error('Digest scheduler error:', err)
    )
    checkAndRefreshTopArtists().catch(err =>
      console.error('Top artists refresh scheduler error:', err)
    )
    checkAndRunEventSearch().catch(err =>
      console.error('Events auto-search scheduler error:', err)
    )
    pruneAndSaveExpiredEvents().catch(err =>
      console.error('Prune expired events error:', err)
    )
  }

  setInterval(runChecks, CHECK_INTERVAL_MS)

  // Also check shortly after startup, in case the interval elapsed while
  // the server was down and the next hourly check would otherwise be a while.
  runChecks()
}
