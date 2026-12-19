# Alerts and notifications

Open **Alerts** and select the workspace. An owner or administrator adds a channel under **Notification Channels**. Use **Send test** only with authorization for that destination. The API returns a pending record. Check **Delivery History** for the outcome. Choose **Create Alert Rule**, select a monitor or the whole workspace, choose channels and recipients, and review the summary. The bell links to the private notification center at `/notifications`.

## Runtime and credentials

Run MongoDB and Redis. From the repository root use `npm run dev:all` for the UI, API, monitoring worker and notification worker. For separate deployments run `npm run dev:notifications` or, after building, `npm run start:notifications`. The API accepts configuration while the worker is offline. Pending deliveries wait in MongoDB.

Use the same MongoDB database, Redis deployment and persistent `MONITOR_ENCRYPTION_KEY` across processes. Generate a random 32-byte key using the existing server configuration format. Development fallback keys are process-local, so external integrations need an explicit shared key even in development. Provision the key through the deployment secret store. The server example file contains variable names only.

| Server variable | Purpose and default |
| --- | --- |
| MONGODB_URI, REDIS_URL | Required by both workers |
| APP_PUBLIC_URL | Public UI origin for links. Defaults to first CLIENT_URL |
| SMTP_HOST, SMTP_USER, SMTP_PASSWORD | Required for email. SMTP_PASS remains a fallback |
| SMTP_FROM | Required sender mailbox. EMAIL_FROM is a fallback. The sample local sender is rejected |
| SMTP_PORT, SMTP_SECURE | Default 587 and false for mandatory STARTTLS. Use 465 and true for implicit TLS when required by the relay |
| NOTIFICATION_WORKER_CONCURRENCY | Concurrent jobs per process, 1–32, default 4 |
| NOTIFICATION_MAX_RETRIES | Additional attempts per cycle, 0–6, default 3 |
| NOTIFICATION_REQUEST_TIMEOUT_MS | Provider timeout, 1000–30000, default 10000 |
| NOTIFICATION_DEFAULT_COOLDOWN_SECONDS | Rule default, 60–86400, default 300 |

## Event and delivery path

The monitoring worker evaluates accepted scheduled measurements after guarded monitor updates. Incident writes feed creation, upward severity changes, assignment, recovery and resolution into the same evaluator. External transport runs in a separate process. Evaluation failures emit a sanitized warning so provider problems cannot trigger a repeated health check.

- AlertRule retains its existing fields and adds a trigger, description, evaluation window in seconds, consecutive observations, severity, channel and member references, recovery option, author, configuration version and last trigger. Null monitor means all workspace monitors. Legacy rules without secure channel references remain excluded from automated delivery.
- NotificationChannel stores the workspace, creator, type, name, enabled flag, event allowlist, configuration version, test and last-delivery state. Slack URLs, webhook URLs, bearer credentials and signing secrets share an authenticated encrypted configuration. The API omits it. Blank masked fields keep existing values. Replacing a URL discards the old credentials. Deleting a channel disables referencing rules.
- NotificationPreference has one record per workspace and user. Notification holds the private inbox message, event identity, severity, optional monitor, incident, anomaly and rule links and read time. A unique recipient and event key protects retries.
- NotificationDelivery is the durable work list. It contains a sanitized event snapshot, channel and rule versions, optional user and inbox references, attempt history, timing, provider acceptance, safe failure reason, retry and processing lease. The deduplication key combines workspace, event, channel and personal recipient or shared destination. Gate records implement per-rule, per-monitor cooldown with expiry.

### Trigger semantics

| Trigger | Evidence |
| --- | --- |
| outage | A confirmed automatic availability incident opens after the monitor's failure threshold |
| degradation | A sustained degradation incident opens. Enable performance incidents on the monitor |
| recovery | Confirmed automatic recovery using the monitor's recovery checks |
| incident_created, assigned, escalated, incident_resolved | Persisted lifecycle changes. Assignment targets the rule's configured audience |
| latency | Successful scheduled observations above the configured millisecond threshold |
| anomaly | Current latency above the Phase 8 median and MAD threshold with at least six prior successes |
| error_rate, availability | Error rate above or observed uptime below the percentage threshold. Each window needs at least five checks and 80% of expected samples |

Measurement rules evaluate consecutive windows or observations. A gap over three intervals breaks history. They use the configured alert severity. Lifecycle rules use severity as a minimum and send the actual incident severity. Opening rules can opt into confirmed recovery. Recovery and resolution bypass cooldown. Repeated failed checks within one ongoing outage do not open another outage alert. If multiple rules select the same event, channel and recipient, the first persisted delivery wins. There are no recurring incident reminders or SSL expiry triggers.

### Delivery and retries

Every 750 ms workers claim batches of pending or due records atomically. BullMQ queue `apiwatch-notifications` receives only a delivery ID and generation. The job ID includes both. A matching queued generation moves to processing once. Expired leases are reclaimed. Workers recheck the workspace, rule, channel version, recipient membership and preferences before using credentials.

- Pending waits for dispatch, queued has a dispatch lease, processing has an execution lease, retrying waits for the next eligible time. Disabled, changed or missing destinations can cancel outstanding work. Suppressed rows record cooldown or preference exclusions.
- Sent means an inbox write or provider acceptance. SMTP acceptance cannot establish mailbox delivery or opening. Failed records include sanitized categories. Attempts record timestamps and results. Transient errors include HTTP 408, 429 and 5xx, temporary SMTP failures and connection failures. Retry delay starts at two seconds and doubles, respecting longer HTTP Retry-After instructions. Permanent validation, authentication and recipient failures stop. Eligible failed messages may be manually requeued within the overall attempt cap.
- Redis limits each channel to 60 provider attempts per minute. Additional attempts wait. BullMQ retains up to 500 completed and 1000 failed jobs. MongoDB holds the durable delivery state. Shutdown waits for dispatch and worker closure.
- Disruption between event persistence and creation of the work record can lose an alert. There is no transaction across those writes. Provider acceptance followed by a lost acknowledgment can produce a duplicate. Receivers should deduplicate by event ID. Very large installations should monitor queue lag, index health, delivery retention and aggregation cost.

## Destinations and privacy

**In-app and email** use active workspace members only. Email uses the account address. Event-specific titles and a shared template render available monitor, incident number, status, severity, detection time, latency, category, failure count and authorized dashboard link. HTML is escaped. Raw monitoring responses and request headers are excluded.

**Slack** accepts only the Slack incoming webhook host and services path. Paste the URL from the authorized Slack app into a Slack channel. Block Kit uses plain text for event values. Rotate the URL through Edit or delete the channel to remove it.

**Custom webhook** posts a JSON event with eventId, eventType, workspaceId, severity, timestamp, status and applicable monitorId, monitorName, incidentId, incidentNumber, anomalyId, category, responseTimeMs, failures and measuredPercent. Empty event selection allows all rule events. Optional authentication uses a bearer token. The HTTP client uses HTTPS on port 443, checks public DNS at save and delivery, pins a validated address, verifies TLS, never follows redirects, and limits response size to 16 KiB.

When signing is configured, `X-APIWatch-Timestamp` is Unix seconds. `X-APIWatch-Signature` contains `sha256=` followed by lowercase hex HMAC-SHA256 over the timestamp, a literal dot and the exact raw UTF-8 request body. Verify before parsing the body. Reject invalid or stale timestamps, for example outside five minutes. Recompute with the shared secret, compare equal-length signatures using a constant-time comparison, then deduplicate the event ID. Never log secrets or full destination URLs.

**Preferences** control email, inbox, incident, anomaly and recovery categories, minimum severity, monitor interests and local quiet hours. Empty monitor selection includes all. Quiet hours use an IANA timezone with inclusive start and exclusive end, including overnight spans. Equal times suppress all day. Critical alerts bypass quiet hours only when the user explicitly enables it. Suppression skips delivery. Shared destinations and deliberate channel tests operate independently. Phase 9 automatic incident inbox entries remain available for members without a matching personal inbox route and respect personal preferences.

## API and authorization

Use a bearer token and workspaceId query parameter or x-workspace-id header under `/api/v1`. List pages start at 1 with a default of 20 and a maximum of 50. Owners, admins and developers manage rules. Only owners and admins manage channels, inspect sanitized delivery history and retry. Inbox and preferences are scoped to the authenticated member.

| Operation | Endpoint |
| --- | --- |
| GET, POST | /alerts |
| GET, PATCH, DELETE | /alerts/:id |
| POST | /alerts/:id/enable or /alerts/:id/disable |
| GET | /alerts/options and /alerts-metrics |
| GET, POST | /notification-channels |
| PATCH, DELETE | /notification-channels/:id |
| POST | /notification-channels/:id/test |
| GET | /notifications and /notifications/unread-count |
| PATCH | /notifications/:id/read |
| POST | /notifications/read-all |
| GET | /notification-deliveries |
| POST | /notification-deliveries/:id/retry |
| GET, PATCH | /notification-preferences |

Use the shared Zod contracts in `server/src/types/alerts.ts` for rule and preference fields. Channel input accepts name, channelType (in_app, email, slack or webhook), enabled, eventTypes and relevant url, token and secret. List filters include search, enabled, triggerType, monitorId and sort for rules, search and status for deliveries, severity, type, monitorId, read, from and to for inbox. Tests and retries share six requests per minute per user per API process. Changes record audit entries without credentials.

The dashboard counts enabled configured rules and distinct eligible non-test events. Eligible deliveries exclude suppressed and cancelled rows. Acceptance rate is sent divided by sent plus failed. Average acceptance duration measures the last provider attempt through acceptance. Empty denominators return null. Counts include explicit test deliveries and inbox writes. Charts show the latest 60 observed UTC days, statuses, channel totals and severity counts.

### Socket.IO

The existing Redis bridge validates strict payloads. Private notification:created, notification:read and notification:all-read events require the authenticated user room and an authorized workspace subscription. Shared notification:delivery-updated, alert:triggered and alert:suppressed events contain only routing and invalidation metadata. Clients refetch scoped queries and deduplicate event IDs. Private content stays in the recipient REST API.

## Verification

Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` and `npm run test:alerts`. The browser demonstration requires local Chrome, MongoDB and Redis. It uses an isolated database and a controlled loopback HTTP API. It creates an in-app channel, requests a test, creates an outage rule, drives three failures plus a repeated failure and two successes through the monitoring processor, checks BullMQ delivery, then reads the inbox. Provider tests mock SMTP and HTTPS. No external messages are needed.


## Implementation map

No new dependencies were required. The server and client use the existing workspaces and lockfile.

| Area | Files |
| --- | --- |
| Shared contracts and storage | server/src/types/alerts.ts, server/src/models/AlertRule.ts, Notification.ts, Delivery.ts |
| Server configuration | server/.env.example, server/src/configuration/env.ts, notifications.ts |
| Rule and channel operations | server/src/routes/index.ts, alertRoutes.ts, notificationRoutes.ts |
| Evaluation and delivery | server/src/services/alertEngine.ts, deliveryService.ts, notificationProviders.ts, healthCheckService.ts, incidentDetection.ts, incidentService.ts, server/src/workers/notificationWorker.ts |
| Real-time events | server/src/sockets/contract.ts, socketServer.ts, client/src/hooks/useRealtime.ts |
| Client | client/src/App.tsx, client/src/pages/AlertsPage.tsx, client/src/components/alerts/AlertForms.tsx, data.ts, client/src/components/layout/Topbar.tsx |
| Tests | server/tests/notifications.test.ts, remainingModules.test.ts, realtime.test.ts, incidentBrowser.ts |
| Runtime and guides | package.json, server/package.json, README.md, docs/REALTIME-ARCHITECTURE.md, this guide and the three browser captures |

[Alert dashboard](alerts-desktop.png) ? [Delivery history](alerts-history.png) ? [Private inbox](alerts-mobile.png)
