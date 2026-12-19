# Incident management and recovery

Open **Incidents** in the active workspace. Search by number or title and use the filters to narrow the queue and analytics together. Switch between table and board for the same page of results. Choose an incident to review evidence and assign a responder. Actions are available through a keyboard-accessible menu.

The [desktop queue](incidents-desktop.png), [timeline](incidents-timeline.png), [mobile evidence](incidents-mobile.png) and [mobile summary](incidents-summary.png) show the isolated Incident Test Lab with a controlled local HTTP endpoint. Timing reflects accelerated checks.

## Data flow

1. BullMQ invokes the existing monitor worker under the per-monitor Redis lock. The health check service persists a log with unique execution ID. The monitor update checks configuration version, activity, ordering and previous state. Manual checks may change the visual status while scheduled state and consecutive counters stay separate.
2. The evaluator requires the current scheduled log pointer, matching configuration and an active, unpaused monitor. It excludes demo data and known internal failures such as credential preparation failures, blocked targets and oversized responses. Infrastructure errors that prevent log creation cannot open incidents.
3. An availability incident requires the scheduled down state and the configured consecutive failure threshold backed by applied scheduled logs. The first failure in the qualifying run starts the incident. Detection is the threshold observation. HTTP mismatch, timeout, DNS, TLS and assertion classifications come from the check. Other confirmed failures use the generic outage category. Failures describe observations from the worker's location. Only responders enter a confirmed root cause.
4. Enable performance incidents in the monitor form to use the Phase 8 latency baseline. For a configured run of N slow successes (2–12, default 4), select the preceding 24 checks in the same continuous configuration, excluding failures from training. A gap larger than three intervals breaks history. Require at least six successful baseline observations. Every candidate must exceed median + max(50 ms, half the median, 3.5 × 1.4826 × median absolute deviation). Store the threshold and a reference derived from the triggering log.
5. Availability and performance use distinct correlation keys. The detail page links overlapping incidents on the same API. A failure resets recovery progress. Confirmation requires the configured count of consecutive scheduled successes, also at or below the stored latency threshold for performance. The worker records recovery and resolution together. Pausing and manual checks leave investigations open. A human can resolve a report without a confirmed recovery, which leaves recovery measurements unavailable.
6. Writes use Mongoose optimistic concurrency. Lifecycle actions create redacted audit records with workspace, resource, actor, number, monitor, severity, status and time. Redis delivers change notices to the Socket.IO servers. The browser fetches authoritative data through TanStack Query. Existing in-app notifications cover automatic opening and recovery.

### Severity at creation

Start with low 0, normal 1, high 2 or critical 3 from monitor importance. Add one for a qualifying run of five or more and one for DNS/TLS failure, HTTP 5xx or latency at least three times the baseline threshold. Subtract one for performance incidents. Clamp to 0–3 for low, medium, high and critical. Subsequent observations preserve the responder's severity choice. Changes appear in history and audit logs.

## Storage and consistency

The Incident document holds workspace, primary monitor, number, source, type, symptom, severity, status, creator, assignee, triggering references, most recent evidence, counters, lifecycle timestamps, duration, estimated downtime, investigation and postmortem fields. The API exposes the primary monitor as the affected monitor list and Mongoose's version as `version`. Each report concerns one API.

- A workspace counter allocates numbers like INC-0001 using atomic increment. Gaps are possible on retries. Partial unique indexes protect workspace plus number, request key, active correlation key and category plus triggering log. Additional indexes cover workspace, status, start, creation, resolution, severity, monitor and assignee.
- Correlation uses the monitor ID plus availability or performance. Resolution removes that key in the same write. Duplicate execution IDs, repeated evidence and obsolete monitor pointers cannot count as new observations. Version conflicts cause bounded worker retries. Previously resolved runs must age out of the opening window. These measures provide idempotency under normal retries. There is no exactly-once guarantee.
- The API and worker initialize indexes and assign missing numbers at startup. The previous worker's exact automatic description identifies older non-demo outages eligible for continued correlation. Existing duplicates retain their history for manual review. Historical records without measured onset do not gain synthetic downtime.
- The newest 200 events live in the document. Older entries are archived by immutable entry ID. Reads combine up to 300 archived events with the active tail. Entries include incident and workspace context, status, previous status when applicable, event time, user or system actor and plain text. System evidence is limited to a log reference, classification, HTTP code and elapsed milliseconds. The detail page includes up to the first and last 80 scheduled checks from ten minutes before onset through ten minutes after resolution, subject to raw log retention.
- Monitor configuration adds importance, opt-in degradation detection and anomaly run length. Scheduled status and last accepted log ID are separate from presentation status. Monitoring logs record whether the worker applied the result.

## Lifecycle and permissions

| Current state | Permitted next states |
| --- | --- |
| Open | Acknowledged, investigating, resolved |
| Acknowledged | Investigating, monitoring, resolved |
| Investigating | Monitoring, resolved |
| Monitoring | Investigating, resolved |
| Resolved | Closed |
| Closed | None |

The first acknowledgment and investigation timestamps persist. Closed and resolved reports accept comments and postmortem updates. Reopening is unsupported. Owners, admins and developers may manage incidents and assign active responders in their workspace. Viewers can read only. Manual reports require an existing workspace monitor. Manual reports stay private to the workspace and never auto-resolve. The API rejects ownership, evidence and timestamp edits. Comments render as plain text. Keep credentials and response payloads out of free text.

## REST contract

Use bearer authentication and `workspaceId` in the query or `x-workspace-id` header. ID routes derive the workspace from the record and reject mismatched context. The base path is `/api/v1/incidents`. The authenticated router allows 240 requests and 60 mutations per user per minute per API process.

| Method and relative path | Input and result |
| --- | --- |
| GET / | Filtered items, workspace openCount and pagination |
| GET /options | Available monitors and eligible responders |
| GET /summary, /analytics | Filtered totals, sample counts, breakdowns, trends and recent resolutions |
| GET /:id | Incident with timeline, related reports and sanitized logs |
| GET /:id/timeline | Most recent 500 timeline entries |
| POST / | monitorId, title (3–160), optional description, severity and UUID requestId for retry deduplication. Returns 201 with incident |
| PATCH /:id | status, severity, assignedTo, investigation, note or postmortem fields |
| POST /:id/acknowledge | Acknowledge an open incident |
| POST /:id/assign | assignedTo as responder ID or null |
| POST /:id/comments | comment of 1–1000 characters |
| POST /:id/resolve | Optional resolutionSummary, rootCause, correctiveActions, preventiveActions, followUp, each up to 2000 characters |
| POST /:id/close | Close a resolved incident |

Mutations on existing records accept an optional version and return the updated incident. Send the latest version for conflict detection. Invalid input returns 400, unauthenticated access 401, denied access 403, missing records 404, invalid transitions or stale edits 409 and rate limiting 429.

List and metric filters include status (including active), severity, monitorId, incidentType, assignedTo, source (manual or automatic), search, from/to for creation and resolvedFrom/resolvedTo for resolution. Dates are ISO timestamps with inclusive start and exclusive end. List sort accepts newest, oldest, severity or updated. Pages start at 1, with 20 rows by default and a maximum of 50. The UI requests 15 per page.

## Metrics

MongoDB facets apply the selected filters before grouping. Active includes all states before resolution. Critical counts active critical reports. Resolved and closed are separate current states. Frequency uses creation day and daily MTTR uses recovery day in UTC. Recurrence counts incidents beyond the first per monitor and category within the selection.

| Metric | Eligible interval in milliseconds |
| --- | --- |
| MTTD | First observed qualifying failure or degradation to threshold detection, automatic reports with triggering logs only |
| MTTA | Detection to first acknowledgment |
| MTTR | First observed onset to confirmed recovery for resolved or closed reports |
| Average duration | Start to resolution, including manual resolutions |
| Estimated downtime | Union of completed measured availability intervals per monitor, summed across APIs |

Null, incomplete or reversed intervals are excluded. Averages and downtime show sample counts and return null for an empty sample. Downtime is elapsed time through recovery confirmation. It can include gaps between probes or a pause, so it is an estimate. Filtering selects reports and includes their entire eligible durations.

## Live events

The Redis channel `apiwatch:monitoring:v1` carries validated events to authorized workspace sockets. Event names under `incident:` are created, updated, acknowledged, assigned, comment-added, severity-changed, recovered, resolved and closed. Payloads carry eventId, timestamp, type, workspaceId, incidentId, monitorId, severity, status and version. No comments or evidence are broadcast. The browser deduplicates event IDs and invalidates workspace queries. It cannot publish incident events. Polling and reconnect refresh recover missed notices.

## Verification

Run from the repository root with installed dependencies, MongoDB, Redis and Chrome available.

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run test:incidents
```

The browser test starts ephemeral databases, a local API server, built UI, Chrome and a loopback HTTP fixture. It invokes the actual worker processor with a test-only private address allowance. One successful check precedes three 503s. The responder acknowledges, assigns, investigates and records notes. Two 200s confirm recovery. The test checks WebSocket frames and rendered changes and saves the four images linked above. The test then creates a labeled manual report, posts a board comment, verifies a resolution summary and closes the report. It never targets a production endpoint.

The Phase 9 verification run passed 77 server tests and 3 client tests, repository lint, both TypeScript checks, both production builds and the separate Chrome workflow. Vite reported a large main bundle and stripped misplaced dependency annotations.

## Operational limits and next phase

- The check, monitor, incident, audit, notification and Pub/Sub writes span separate operations. A process failure can leave missing history or notices. Redis delivery is best effort. Long pauses and local network failures can affect availability estimates.
- The board uses the current result page and menu actions. Charts show observed days. Large all-time workspaces may require narrower date ranges because MongoDB facet results are bounded. Raw evidence expires with monitoring log retention.
- Phase 10 can consume creation, assignment, severity escalation, recovery and resolution events. Durable outbox processing, recipient routing, delivery deduplication, retries, cooldowns and external channels remain future work. No external delivery or report export is added here.

## Phase 9 file map

- Client routes and views under `client/src` include `App.tsx`, `pages/{IncidentsPage,DashboardPage}.tsx`, `components/incidents/{data.ts,IncidentActions.tsx,IncidentMetrics.tsx}`, `components/dashboard/{ActivityFeed,RecentIncidentsPanel}.tsx`, `components/layout/Topbar.tsx`, `components/monitors/MonitorForm.tsx`, `hooks/useRealtime.ts` and `types/{dashboard,monitor,monitoring}.ts`.
- Server changes under `server/src` include `server.ts`, `workers/monitoringWorker.ts`, `models/{Incident,Monitor,MonitoringLog}.ts`, `types/incidents.ts`, `routes/{incidentRoutes,statusPageRoutes}.ts`, `validators/monitorValidators.ts`, `sockets/contract.ts` and `services/{incidentService,incidentDetection,incidentQueries,incidentUpgrade,healthCheckService,monitorService,monitoringMetricsService,workspaceService}.ts`.
- Tests under `server/tests` include `database.test.ts`, `remainingModules.test.ts` and `incidentBrowser.ts`. Supporting changes include `package.json`, `README.md`, `docs/REALTIME-ARCHITECTURE.md`, this guide and its four browser captures.

