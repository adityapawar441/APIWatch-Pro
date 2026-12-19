# SSL certificate monitoring

## Using the dashboard

Run npm run dev:all from the repository root with MONGODB_URI and REDIS_URL set in server/.env. Keep the existing authentication, monitor encryption, CLIENT_URL and notification provider configuration. No new secrets or dependencies are required. Individual commands are npm run dev:client, npm run dev:server, npm run dev:worker, npm run dev:notifications and npm run dev:reports. For compiled workers use npm run start:worker, npm run start:notifications and npm run start:reports after npm run build.

Register an authorized HTTPS monitor. Open /ssl, choose Check now, then open Details & history. Use the workspace switcher to change scope. In Alerts, configure enabled channels and a Certificate expiry rule for the monitor or workspace. Choose member recipients for personal channels. Existing preference, membership, rule version and channel checks apply. The notifications worker records real delivery outcomes for email, in-app, Slack and configured webhooks. See [provider setup](ALERTS-AND-NOTIFICATIONS.md).

## Architecture and limits

The monitoring worker owns a separate BullMQ certificates queue. A single idempotent scheduler reconciles eligible monitors and maintenance transitions every minute. Only destinations without a future nextCheckAt are queued. Jobs reload the monitor and recheck scheduler eligibility, so pausing, deleting or changing its URL needs no per-monitor timer cleanup. Execution uses three worker slots, a queue limiter, workspace slots, a per-destination lock and a 30 second refresh cooldown. Manual writes have a 20/minute IP limit. Failed observations retry on the next daily cycle or manually. On large installations monitor the cost of scanning active monitors each minute.

SSLCertificate has one unique document per workspace, normalized hostname and port. Same-origin monitors share thresholds and observations. The last monitor ID, issuer organization, subject CN, serial, SHA-256 fingerprint of DER bytes, validity, authorization, hostname checks, check times and latest failure are stored. No private key is collected. Retain the last 100 identity observations. New fingerprints reset reminder state. Trusted replacements extending expiry are renewals. Reports distinguish current validity and 30-day expiration snapshots from renewal observations during the selected range. Both PDF and CSV are supported.

The outbound guard rejects credentials, restricted IPs and unsafe DNS answers. TLS uses the validated IP with original DNS SNI and hostname verification on ports 443 or 8443. DNS has a five second deadline and handshakes have eight seconds each. Only certificate validation errors permit a second, diagnostic handshake to the pinned address. It sends no HTTP data, cannot establish trust and never changes global TLS defaults. A connection failure overrides stale expiry data. Previous metadata remains available for context. This is observation only, with no issuance, renewal or separate revocation lookup.

Days remaining rounds the expiration difference up in 24-hour units. Alerts use precise timestamps. At first observation only the most urgent crossed configured threshold generates an event. Identity and threshold are part of the durable delivery key. Thresholds are 30, 15, 7, 3, 1 and 0 (expired). The dashboard's expiring category uses a fixed 30-day window independently of reminder settings.

## REST and events

Authenticate with the standard bearer token and workspaceId query or X-Workspace-Id. IDs below are HTTPS monitor IDs, never URLs.

| Method | /api/v1 path | Purpose |
|---|---|---|
| GET | /ssl | Workspace inventory, including unchecked monitors |
| GET | /ssl/summary | Counts, changes, published pages and upcoming maintenance |
| GET | /ssl/:id | Latest observation and reminders |
| GET | /ssl/:id/history | Certificate changes |
| GET | /ssl/:id/notifications | Last 100 delivery states |
| POST | /ssl/:id/check | Check an active monitor and audit the action |
| PATCH | /ssl/:id/settings | Set thresholds as a numeric array, empty to disable |

Reads require monitor:read and writes require monitor:update. The old URL inspection endpoint is retired. Authenticated Socket.IO workspace events ssl:checked, ssl:expiring, ssl:expired and ssl:renewed invalidate private queries. Run npm test for fixtures, guard, renewal and delivery tests. See [browser verification](PUBLIC-STATUS-PAGES.md) and [mobile example](ssl-390.png).