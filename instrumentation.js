// Runs once when the Next.js server starts. Used to set up periodic
// background checks (email digests, weekly webhook, top-artists
// auto-refresh, events auto-search) - this app has no external cron/queue
// infra, so a simple in-process interval is enough for a single-instance,
// personal-use deployment.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return

  const { migrateLegacyNotifications } =
    await import('./lib/digestMigration.js')
  const { checkAndSendWeeklyWebhook } =
    await import('./lib/webhookScheduler.js')
  const { checkAndSendDigests } = await import('./lib/digestScheduler.js')
  const { checkAndRefreshTopArtists } =
    await import('./lib/topArtistsRefreshScheduler.js')
  const { checkAndRunEventSearch } =
    await import('./lib/eventsSearchScheduler.js')
  const { pruneAndSaveExpiredEvents } = await import('./lib/eventsStore.js')
  const CHECK_INTERVAL_MS = 60 * 60 * 1000 // hourly

  const runChecks = () => {
    checkAndSendWeeklyWebhook().catch(err =>
      console.error('Weekly webhook scheduler error:', err)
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

  // Before the first check, so the moved digests are there to be sent.
  await migrateLegacyNotifications().catch(err =>
    console.error('Moving email settings to digests failed:', err)
  )

  setInterval(runChecks, CHECK_INTERVAL_MS)

  // Also check shortly after startup, in case the interval elapsed while
  // the server was down and the next hourly check would otherwise be a while.
  runChecks()
}
