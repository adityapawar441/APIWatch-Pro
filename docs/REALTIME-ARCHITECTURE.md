# Live monitoring in APIWatch Pro

### Alerts and inbox

After a scheduled result or incident change, rule evaluation writes pending delivery records in MongoDB. The separate notification worker claims those records, dispatches identifier-only BullMQ jobs and publishes delivery changes over the existing Redis bridge. Each authenticated socket joins a server-selected user room. Private inbox notices require a user match in addition to the active authorized workspace. Shared events invalidate operational counters without message bodies. See [alerts and notifications](ALERTS-AND-NOTIFICATIONS.md).

### Incident response

The worker evaluates accepted scheduled logs after updating monitor health. API actions and automatic transitions publish sanitized incident events through the same Redis subscriber and authorized workspace rooms. The client invalidates matching incident lists, metrics, detail, activity and notification queries. See the [incident guide](INCIDENT-MANAGEMENT.md) for payloads, lifecycle and delivery limits.

### Delivery path

```mermaid
flowchart LR
  Q[BullMQ] --> W[Monitoring worker]
  W -->|Check log and guarded state update| M[(MongoDB)]
  A[Express API] -->|Configuration and manual checks| M
  W -->|Validated event| R[(Redis Pub/Sub)]
  A -->|Validated event| R
  R --> S[Subscriber per API process]
  S --> G[Check local room and MongoDB permissions]
  G -->|Socket.IO| C[Authenticated React app]
  C -->|Batched REST refetch| A
  A -->|Read metrics and activity| M
```

The Express HTTP listener serves Socket.IO at `/socket.io`. The worker loads the monitor from MongoDB and writes a log with a unique execution ID. The state update checks activation, configuration version and prior check time. A successful transition annotates the log for the activity feed. The worker publishes only after applying state. A failed publish cannot fail the job. Manual checks use the same path with their own source and leave scheduled counters alone.

API processes reuse the existing Redis producer and duplicate it once for subscription to `apiwatch:monitoring:v1`. Each process forwards only to its local sockets. No cross-node Socket.IO adapter is required for this pattern. Adding a second cluster broadcast to that path would multiply deliveries. Use a private Redis service per deployment with restricted credentials and TLS where appropriate. Redis database numbers do not isolate Pub/Sub channels.

### Connection and access

The app mounts one `useRealtime` hook above route changes. Socket.IO receives the in-memory JWT through `auth.token`. Credentials stay out of URLs. Handshakes use the REST verifier, validate expiry, session ownership, revocation and account status, and attach user and session IDs. The API accepts configured browser origins from `CLIENT_URL` and permits native clients without an Origin header. All connections require authentication. Limits are 60 transport handshakes per peer IP per minute, 12 joins per socket per minute, 8 KiB per incoming message, 10 seconds to connect and a 15 second ping timeout.

| Direction     | Message             | Meaning                                                                                                                                   |
| ------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Client to API | `workspace:join`    | Workspace ID with acknowledgement `(authorized, bridgeReady)`. A new valid request leaves the previous room and supersedes pending joins. |
| Client to API | `workspace:leave`   | Drop the active workspace and cancel pending joins.                                                                                       |
| API to client | `workspace:revoked` | Clear cached workspace data and reload memberships.                                                                                       |
| API to client | `bridge:ready`      | Boolean subscriber connectivity. Worker availability is shown separately.                                                                 |
| API to client | `auth:expired`      | Disconnect and use the single in-flight HTTP refresh workflow.                                                                            |

The server verifies workspace existence, membership, monitor read permission, account and session on join and again before each batch. It removes revoked sockets before delivery. Browsers have no monitoring publish handler. Logout, workspace changes and token rotation tear down the old listeners, timers and connection. A rejected refreshed token ends the session. Refresh cookies remain HttpOnly.

### Monitoring contract

Both ends import the strict Zod schema and inferred type in [contract.ts](../server/src/sockets/contract.ts). Socket event names match the payload's `type`. Every event carries a UUID `eventId`, a 24-character hexadecimal `workspaceId` and ISO UTC `timestamp`. Additional keys are rejected. The API resolves names and chart values through authorized REST queries. No URL, secret, headers, response body or Redis connection details enter these events.

| Names                                                                                        | Additional fields                                                                                                                                                     |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `monitor:created`, `monitor:updated`, `monitor:paused`, `monitor:resumed`, `monitor:deleted` | `monitorId`, positive integer `configVersion`, `status`                                                                                                               |
| `monitor:check-completed`, `monitor:status-changed`                                          | All monitor fields plus `resultId` (log ID), `resultVersion` (completion epoch milliseconds), `previousStatus`, `source` (manual or scheduled), `success`, `degraded` |
| `workspace:membership-changed`                                                               | Refresh workspace membership and permissions.                                                                                                                         |
| `monitoring:engine-status`                                                                   | Local reconciliation signal every 30 seconds for occupied rooms. Fetch engine health and reconcile missed changes.                                                    |

### Consistency and recovery

The server groups up to 256 signals per room per 100 ms. Each browser remembers up to 512 event IDs and 512 monitor version pairs. Older versions, mismatched workspaces and duplicates are ignored. A 750 ms timer combines updates for active workspace queries and affected monitor IDs. REST owns the displayed data. Search, sorting, pagination and form state stay in the UI. The editor uses a separate cache key.

The client retries transport failures six times with randomized exponential backoff capped at 15 seconds. While waiting for an authorized room and healthy bridge, it flags potentially stale data and invalidates matching queries every 15 seconds. A successful join or bridge recovery stops that timer and triggers REST reconciliation. The browser online event can restart an exhausted connection. If the server stays unavailable past retries, REST fallback continues until reconnection or session teardown.

Scheduled charts exclude manual and infrastructure results. MongoDB aggregates at most 61 time buckets for 1h, 24h, 7d or 30d, including approximate p95 latency. Check logs on a monitor include both sources and offer 20, 50 or 100 samples. Activity combines 25 transitions, 20 audit actions and 12 checks, displays 12 rows and limits routine passes in Highlights. Transitions before log annotation was introduced cannot be reconstructed reliably.

### Run and verify

Use Node 22, MongoDB 7 or newer for `$percentile`, and Redis 7 or newer. Configure the server's `MONGODB_URI`, `REDIS_URL`, `CLIENT_URL`, `JWT_ACCESS_SECRET` and `MONITOR_ENCRYPTION_KEY`. Use the same secrets and database settings on every API and worker. Set `VITE_API_BASE_URL` to the API URL ending in `/api/v1`. Forward WebSocket upgrades to Express. Run `npm ci` and `npm run dev:all` from the project root.

- Run `npm run lint`, `npm run typecheck`, `npm test` and `npm run build`. The suites use isolated local mongod and redis-server processes. CI can supply dedicated `TEST_MONGODB_URI` and `TEST_REDIS_URL`. Use a disposable database ending in `_test` or `-test` because tests clear collections.
- Run `npm run test:browser` with Chrome, mongod and redis-server installed. It builds a temporary frontend, starts a separate API and worker, and uses three isolated browser contexts. It schedules an HTTPS GET to example.com, counts received frames, disconnects one context, checks REST recovery and verifies isolation. The run writes [a dashboard screenshot](realtime-dashboard.png).
- Inspect the browser Network panel for the Socket.IO upgrade, check event and subsequent summary request. Check the engine panel independently for worker heartbeat and coverage.

### Operational limits

Pub/Sub is best effort. Separate database writes, transition annotation and publishing are not atomic. Reconciliation recovers stored history, but cannot recreate an annotation that failed to persist. Coverage is an estimate based on current active intervals. Rate limits are process-local and a reverse proxy can share one peer IP across clients. Before scaling, test two API replicas, broker failover, permission revocation and query load under bursts. The application uses WebSocket transport. Enable sticky sessions if adding HTTP long polling across replicas. Multi-instance behavior has not been load-tested.

See the [Socket.IO server API](https://socket.io/docs/v4/server-api/), [client connection options](https://socket.io/docs/v4/client-options/), [Redis Pub/Sub semantics](https://redis.io/docs/latest/develop/pubsub/), [TanStack Query invalidation](https://tanstack.com/query/v5/docs/framework/react/guides/query-invalidation) and [MongoDB percentile aggregation](https://www.mongodb.com/docs/manual/reference/operator/aggregation/percentile/).

### Phase 7 verification

On December 19, 2026, the isolated run passed 64 server tests and 3 client tests. Lint, TypeScript checks and production builds passed. Chrome recorded one check event in each authorized context and zero in the unrelated workspace. While the second context was offline, a second scheduled check completed and the monitor was paused. After REST reconciliation the three dashboards showed 2, 2 and 0 checks. The test used one API process and one independent worker.

The runtime already included Socket.IO, its client, Zod, ioredis, BullMQ and TanStack Query. Client development dependencies added for verification were Vitest, jsdom, Testing Library for React and playwright-core.

#### Created files

```text
client/src/components/dashboard/ActivityFeed.tsx
client/tests/realtime.test.tsx
docs/REALTIME-ARCHITECTURE.md
docs/realtime-dashboard.png
server/src/sockets/bridge.ts
server/src/sockets/contract.ts
server/tests/browser.ts
server/tests/realtime.test.ts
```

#### Modified files

```text
README.md
client/package.json
client/src/App.tsx
client/src/components/charts/ResponseTimeChart.tsx
client/src/components/charts/StatusCodesChart.tsx
client/src/components/charts/StatusDistributionChart.tsx
client/src/components/charts/UptimeTrendChart.tsx
client/src/components/dashboard/RecentIncidentsPanel.tsx
client/src/components/dashboard/RecentMonitorsTable.tsx
client/src/components/layout/Sidebar.tsx
client/src/components/layout/Topbar.tsx
client/src/hooks/useRealtime.ts
client/src/layouts/AppLayout.tsx
client/src/pages/DashboardPage.tsx
client/src/pages/MonitorDetailPage.tsx
client/src/pages/MonitorFormPage.tsx
client/src/pages/MonitorsPage.tsx
client/src/pages/OnboardingPage.tsx
client/src/services/axiosClient.ts
client/src/store/uiSlice.ts
client/src/types/dashboard.ts
client/src/types/monitor.ts
client/src/types/monitoring.ts
package-lock.json
package.json
server/src/models/MonitoringLog.ts
server/src/routes/workspaceAdminRoutes.ts
server/src/server.ts
server/src/services/healthCheckService.ts
server/src/services/incidentService.ts
server/src/services/monitorService.ts
server/src/services/monitoringMetricsService.ts
server/src/services/workspaceService.ts
server/src/sockets/socketServer.ts
server/tests/helpers/testDatabase.ts
server/vitest.config.ts
```

## Certificate and publication events

The monitoring process runs the certificate queue beside the health worker. Authenticated workspace events invalidate availability queries. The public route uses a separate allowlisted HTTP projection with no socket membership. See [SSL monitoring](SSL-MONITORING.md), [status pages](PUBLIC-STATUS-PAGES.md) and [reports](REPORTING.md).
