# Temporary Unraid evaluation and manual acceptance

This is a prepared procedure, not a deployment report. Docker is unavailable on the development machine, so no image archive or checksum has been generated. No Unraid connection or production change was made.

Use only the test image, container, port and fresh data directory below. The application stores its JSON database in the mounted DATA_DIR. Do not copy production settings, databases, tokens, environment files or mounts.

## Build, export and checksum locally

Run from the reviewed branch in PowerShell on a computer with Docker Desktop/Linux containers and buildx. The existing Dockerfile builds on Node 20; a fresh production build needs network access for the configured Google Fonts. No application credentials are needed during build. The existing .dockerignore excludes data and local environment files.

~~~powershell
docker version
if ($LASTEXITCODE -ne 0) { throw 'Docker is required; no archive was built' }
docker buildx version
if ($LASTEXITCODE -ne 0) { throw 'Docker buildx is required' }

docker buildx build --platform linux/amd64 --load --tag music-spider:country-search-test .
if ($LASTEXITCODE -ne 0) { throw 'Image build failed' }
docker image inspect music-spider:country-search-test --format '{{.Os}}/{{.Architecture}}'
# Must print linux/amd64.

$artifactDir = Join-Path $env:TEMP ('music-spider-country-search-test-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $artifactDir | Out-Null
$archivePath = Join-Path $artifactDir 'music-spider-country-search-test.tar'
$checksumPath = Join-Path $artifactDir 'music-spider-country-search-test.tar.sha256'
docker save --output $archivePath music-spider:country-search-test
if ($LASTEXITCODE -ne 0) { throw 'Image export failed' }
$archiveHash = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
[System.IO.File]::WriteAllText($checksumPath, ($archiveHash + '  music-spider-country-search-test.tar' + [char]10), [System.Text.Encoding]::ASCII)
Get-Content -LiteralPath $checksumPath
Write-Output $artifactDir
~~~

The artifact directory is outside the build context and contains only the exported image and checksum. Record the displayed real digest with the review results.

## Transfer manually

Replace YOUR-UNRAID-IP and execute these yourself when ready; the developer has not connected to the host. This creates a dedicated transfer directory under /tmp.

~~~powershell
$unraidTarget = 'root@YOUR-UNRAID-IP'
ssh $unraidTarget 'mkdir -p /tmp/music-spider-test-transfer'
if ($LASTEXITCODE -ne 0) { throw 'Could not create transfer directory' }
scp $archivePath $checksumPath ($unraidTarget + ':/tmp/music-spider-test-transfer/')
if ($LASTEXITCODE -ne 0) { throw 'Image transfer failed' }
~~~

## Verify, load and prepare isolated data on Unraid

Run in the Unraid terminal as an account permitted to use Docker. First inspect existing ports and container names; 18999 and Music-Spider-Test must be unused. If already used, stop and choose a deliberate test configuration before continuing. These instructions never replace an existing container.

~~~bash
set -e
cd /tmp/music-spider-test-transfer
sha256sum -c music-spider-country-search-test.tar.sha256
docker load --input music-spider-country-search-test.tar
docker image inspect music-spider:country-search-test --format '{{.Os}}/{{.Architecture}}'
docker ps -a --format 'table {{.Names}}\t{{.Ports}}'
ss -ltn
~~~

Prepare a fresh test directory. The explicit existence check prevents overwriting a prior test installation. For a restart of an existing test, skip this initialization and keep its data.

~~~bash
set -e
TEST_DATA=/mnt/user/appdata/music-spider-test
if [ -e "$TEST_DATA" ]; then
  echo "Test directory already exists; inspect it before reusing it."
  exit 1
fi
mkdir -p "$TEST_DATA"
chmod 700 "$TEST_DATA"
cat > "$TEST_DATA/settings.json" <<'JSON'
{
  "artistSource": "none",
  "topArtistsAutoRefreshDays": 0,
  "eventSearchAutoRefreshEnabled": false,
  "eventSearchSources": ["ticketmaster"],
  "ticketmasterSearchMode": "country",
  "ticketmasterCountries": ["IT"],
  "googleWeeklyEmailEnabled": false,
  "googleNewEventsEmailEnabled": false,
  "googleCalendarSyncEnabled": false,
  "googleServiceAccountEnabled": false,
  "caldavEnabled": false,
  "caldavSyncEnabled": false,
  "webhookEnabled": false,
  "smtpWeeklyEnabled": false,
  "smtpNewEventsEnabled": false
}
JSON
printf '[]\n' > "$TEST_DATA/manual-artists.json"
printf '[]\n' > "$TEST_DATA/digests.json"
~~~

The explicit DISABLE_SCHEDULED_TASKS=true environment switch below skips all startup/hourly background jobs, including library refresh and digest processing. Setting a library refresh interval to zero alone does not disable the existing scheduler. Notification flags and empty credentials separately prevent delivery during manual searches. Leave all notification destinations and OAuth/service-account/SMTP credentials empty.

## Start and verify the test container

~~~bash
docker run --detach \
  --name Music-Spider-Test \
  --platform linux/amd64 \
  --restart no \
  --publish 18999:6100 \
  --env DATA_DIR=/data \
  --env DISABLE_SCHEDULED_TASKS=true \
  --volume /mnt/user/appdata/music-spider-test:/data \
  music-spider:country-search-test

docker inspect Music-Spider-Test --format '{{.Config.Image}}'
docker inspect Music-Spider-Test --format '{{json .Mounts}}'
docker inspect Music-Spider-Test --format '{{json .HostConfig.PortBindings}}'
docker inspect Music-Spider-Test --format '{{json .Config.Env}}'
docker logs --tail 100 Music-Spider-Test
curl --fail --silent --output /dev/null --write-out '%{http_code}\n' http://127.0.0.1:18999/
~~~

Verify image music-spider:country-search-test, only the test data mount, host port 18999 mapped to 6100, DATA_DIR=/data, DISABLE_SCHEDULED_TASKS=true, HTTP 200 and no automatic source refresh/search/delivery. Inspect the test container only. Keep the port accessible only within your trusted test network; the existing application has no new authentication layer.

Open http://YOUR-UNRAID-IP:18999. Configure only a Ticketmaster API key manually in Settings. Leave artist source as manual-only and every scheduler/notification/calendar integration disabled. Do not import production configuration.

## Manual acceptance

Record observed names, statuses, chosen candidate metadata, countries, date/time, request counts and failures. Candidate availability and live concert inventory can change; zero results can be correct. These checks have not been executed against live providers or a browser in this development environment.

### Discovery and review

| Input | Check |
| --- | --- |
| Blink 182 | Compare spellcheck/fuzzy suggestions; explicitly select official blink-182; original input survives |
| Bruce Springsteen | Select correct canonical artist; inspect artwork/classification |
| Coldplay | Select correct artist; repeat query to check cache |
| Eminem | Select correct artist; empty concert inventory is acceptable |
| Metallica | Select official artist; reject tribute/cover candidates |
| Oasis | Review any identically named candidates; do not assume first result is correct |
| Pink | Treat P!NK as a suggestion requiring confirmation, not automatic equivalence |
| P!NK | Select the same chosen official artist and verify no duplicate saved record |
| Red Hot Chilli Peppers | Review spelling suggestions and select Red Hot Chili Peppers if returned |

Also try Metalica, Blink-182, BLINK-182, repeated whitespace, Unicode dashes/apostrophes and a nonexistent name. Suggestions can only rank candidates returned by Ticketmaster; no guaranteed fuzzy hit is claimed.

1. Typing one character makes no artist request; pause after two or more characters to see debounce/loading/results.
2. Type rapidly and change query while a request is pending; old responses must not replace the new query. Repeat a query: the API response should indicate cached=true while its cache is valid.
3. Use arrows, Enter and Escape, then keyboard Tab navigation. Verify accessible labels, visible selection, image fallback, error display with missing/invalid key and manual multiline fallback. Capture screenshots for the PR.
4. Save an artist, correct its candidate in Review / correct, add an alternative name, and verify that canonical/original names and Verified status persist. To retain another legitimate market listing, select Keep existing selections and add another listing for this artist explicitly.
5. Imported/name-only entries should be unresolved initially. Resolve next 10 must never resolve more than ten per action; uncertain candidates show Needs review. Manual names only must stop automatic re-resolution.
6. Adding the same provider selection twice must keep one saved artist. Adding a known alternative name must not create another record. Ignore a canonical alias, then save the original name: the lists must remain mutually exclusive.
7. For two genuinely different same-name Spotify artists, verify their source IDs remain separate and they require individual review. This optional import check needs a test Spotify account configured manually; do not use production tokens.

### Search modes, country selection and festivals

1. Confirm a fresh configuration without search mode retains geographic defaults. In this isolated instance, switch among geographic, country and combined; country-only requests must omit coordinates/radius/unit. Save invalid country/combined settings and verify the last valid settings survive.
2. Select IT, then add European countries including UK. Confirm GB is present, global non-European choices remain available, additions preserve existing choices, removal/clear work and at least one country is required for country/combined mode.
3. With the official blink-182 attraction selected, search Italy. Look for the reporter-supplied BLINK 182 | I-Days Milano 2027, June 13, 2027, Ippodromo SNAI San Siro, attraction K8vZ9171pNf. Its reported coordinates are 0,0. Compare with Ljubljana 46.0569,14.5058 and 1000 km geographic search. A listing may have changed or disappeared since the report; record actual provider evidence rather than claiming a failed live reproduction is an application defect.
4. Search the relevant countries for Graspop, Pinkpop, Download and I-Days appearances where currently listed. Event titles need not contain the artist when structured attraction IDs establish the association. Check that unrelated days, generic festival tickets and tribute events do not match without that evidence.
5. Enable combined mode and overlapping countries/areas. Each Ticketmaster event ID should appear once; ordinary concert links should precede VIP/package links. Preserve package-only listings when no ordinary ticket covers the venue/night.

### Persistence, API usage and notification history

1. Note the artist status/name/aliases and countries. For a byte-level persistence check in the test instance:

~~~bash
sha256sum /mnt/user/appdata/music-spider-test/artist-identities.json
docker restart Music-Spider-Test
curl --fail --silent --output /dev/null --write-out '%{http_code}\n' http://127.0.0.1:18999/
sha256sum /mnt/user/appdata/music-spider-test/artist-identities.json
~~~

2. Reload UI. Verify the same choices/statuses and settings, with no background requests. The sidecar hash should remain identical until an action intentionally edits identities.
3. Start with one country and resolved artists. Compare actual provider usage/dashboard counts before and after runs with the [request-budget table](Ticketmaster-Country-Search-PR.md#request-budgets-and-caches). Inspect page/area logs and cached flags; no credentials should appear in logs. Repeat with 10, 50 and 100 test artists if your quota permits. Expect up to ten cold resolution lookups, no per-country repeat resolution, batches of 25 IDs, and pagination/retries as documented.
4. Search the same results twice, including after restart. Existing dates must retain discovery/history and should not become new-date notification candidates. Keep delivery disabled: inspect the event UI/test JSON and the existing isNewDate behavior, rather than sending email/calendar/webhook notifications. Automated tests cover that gate and preserved calendar references.
5. Provider 429, network failures and deep paging are covered by mocks. Do not deliberately exhaust a live account's quota. If a live failure occurs, verify a clear diagnostic, partial-result retention and safe retry/cooldown behavior.

## Cleanup

Run only after finishing evaluation. These names refer only to the temporary deployment; the image removal can be skipped if retaining it for another test.

~~~bash
docker stop Music-Spider-Test
docker rm Music-Spider-Test
docker image rm music-spider:country-search-test
~~~

Keep test data for review, or remove it interactively after confirming the literal directory. This is optional and irreversible; it must never be replaced with a production path.

~~~bash
ls -ld -- /mnt/user/appdata/music-spider-test
rm -rI -- /mnt/user/appdata/music-spider-test
rm -i -- /tmp/music-spider-test-transfer/music-spider-country-search-test.tar /tmp/music-spider-test-transfer/music-spider-country-search-test.tar.sha256
rmdir -- /tmp/music-spider-test-transfer
~~~

Optionally remove the local archive and checksum explicitly:

~~~powershell
Remove-Item -LiteralPath $archivePath, $checksumPath -Confirm
Remove-Item -LiteralPath $artifactDir -Confirm
~~~

No production container, production image tag or production database appears in these commands.
