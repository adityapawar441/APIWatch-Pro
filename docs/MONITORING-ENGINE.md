# APIWatch Pro – Automated Monitoring Engine (Phase 6)

This document explains the distributed background monitoring architecture powered by **Redis** and **BullMQ v6**.

---

## 1. System Architecture

```text
Express API (producer)  ──►  Redis (BullMQ v6 JobSchedulers)  ──►  Standalone Worker Process
        │                                                                   │
        ▼                                                                   ▼
   MongoDB (authoritative monitor config, logs, state machine & audit trail)
```

- **MongoDB** is the single source of truth for desired monitor configuration (`configVersion`, `intervalSeconds`, `status`, `isActive`, `scheduleEnabled`, encrypted auth secrets).
- **Redis + BullMQ v6** manages recurring `JobScheduler` definitions (`upsertJobScheduler` / `removeJobScheduler`), retries, retention, worker heartbeats, and distributed locks.
- **Standalone Worker (`server/src/workers/monitoringWorker.ts`)** executes scheduled checks completely independently of the Express request lifecycle and reuses `executeHealthCheck()` from Phase 5 (full SSRF protection, DNS pinning, AES-256-GCM decryption, declarative assertions).

---

## 2. Secret-Free Queue Payloads

Only identifiers and metadata are stored in Redis:

```json
{
  "monitorId": "...",
  "workspaceId": "...",
  "configVersion": 2,
  "source": "scheduled",
  "enqueuedAt": 1797622000000,
  "intervalSeconds": 60
}
```

Plaintext credentials, custom headers, and request bodies are **never** pushed into Redis. Workers load the authoritative monitor document directly from MongoDB and decrypt secrets strictly in memory immediately before sending the outbound request.

---

## 3. Scheduler & Reconciliation Lifecycle

Each schedulable monitor uses a deterministic BullMQ v6 scheduler ID: `monitor-<monitorId>`.

- **Create monitor:** Calls `syncMonitorSchedule()` (registers scheduler if active & allowed).
- **Edit monitor:** Increments `configVersion`, calls `syncMonitorSchedule()` (updates interval in place — zero duplicate schedules).
- **Pause / Soft delete:** Calls `removeMonitorSchedule()` and sets `scheduleEnabled: false`.
- **Resume:** Increments `configVersion`, resets counters, restores schedule.
- **Boot & periodic reconciliation:** `reconcileSchedules()` compares active MongoDB monitors against `queue.getJobSchedulers()` to restore missing/outdated schedules and purge orphaned/paused/deleted entries.
- **Mutating HTTP methods (`POST`, `PUT`, `PATCH`, `DELETE`):** Never auto-scheduled unless both `authorizationConfirmed` and `allowScheduledExecution` are explicitly `true`.

---

## 4. Monitor Status State Machine

Implemented in `server/src/services/monitorStateMachine.ts`:

- `paused` monitors never transition via stale worker results.
- Infrastructure failures never modify API availability status or counters.
- `pending` → `operational` (or `degraded` if slow) on first successful scheduled check.
- `operational` → `degraded` when response exceeds `responseTimeThresholdMs`.
- `operational` / `degraded` → `down` when `consecutiveFailures >= consecutiveFailureThreshold`.
- `down` → `operational` / `degraded` only when `consecutiveSuccesses >= consecutiveRecoveryThreshold`.
- Manual checks record separate `lastManual*` fields and never modify scheduled consecutive counters or uptime percentages.

---

## 5. Idempotency, Concurrency & Failure Handling

- **External API failures** (HTTP 500, timeout, DNS, TLS, assertion failure) complete the BullMQ job cleanly as recorded unsuccessful `MonitoringLog` entries — they are **never** speculatively retried by the queue.
- **Infrastructure failures** (transient DB/worker faults) trigger bounded exponential backoff retries (`MONITOR_MAX_RETRIES`).
- **Duplicate prevention:** Deterministic `executionId` (`sched-<monitorId>-<jobId>`) + unique MongoDB index prevents duplicate logs across worker restarts or retries.
- **Overlapping execution prevention:** Redis atomic lock (`SET key token PX ttl NX`) with Lua compare-and-delete ownership release.
- **Scoped concurrency:** Separate per-workspace (`MONITOR_PER_WORKSPACE_CONCURRENCY`) and per-destination (`MONITOR_PER_DESTINATION_CONCURRENCY`) slot counters.
- **Mid-flight staleness guard:** Monitor state and `configVersion` are re-verified right before sending the request AND before persisting status updates.

---

## 6. Monitoring Engine REST APIs

| Method | Path                                                   | Permission       | Purpose                                                                          |
| ------ | ------------------------------------------------------ | ---------------- | -------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/monitoring/health?workspaceId=...`            | `workspace:read` | Engine health (Redis, DB, active workers) + workspace 24h check stats & coverage |
| `GET`  | `/api/v1/monitoring/summary?workspaceId=...&range=24h` | `analytics:read` | Workspace scheduled uptime %, avg latency, error rate                            |
| `GET`  | `/api/v1/monitors/:id/schedule`                        | `monitor:read`   | Scheduler registration state, interval, estimated next check                     |
| `GET`  | `/api/v1/monitors/:id/metrics?range=24h`               | `analytics:read` | Per-monitor scheduled metrics, coverage, failure/recovery counters               |

Uptime is defined strictly as `successfulValidScheduledChecks / totalValidScheduledChecks * 100` and returns `null` when zero valid scheduled checks exist. Next-check timestamps are always flagged as **estimates**.

---

## 7. Local Development (Docker Redis + API + Worker)

`docker-compose.yml` runs Redis 7.4 Alpine bound strictly to `127.0.0.1:6379` with AOF persistence and a healthcheck.

```powershell
# 1. Start local Redis (requires Docker)
npm run redis:up

# 2. Check Redis health
npm run redis:health

# 3. Configure REDIS_URL in server/.env
# REDIS_URL=redis://127.0.0.1:6379

# 4. Run frontend, API server, and monitoring worker together
npm run dev:all

# Or run separately
npm run dev:server
npm run dev:worker
npm run dev:client

# Stop Redis
npm run redis:down
```

---

## 8. Environment Variables

| Variable                              | Default   | Description                                              |
| ------------------------------------- | --------- | -------------------------------------------------------- |
| `REDIS_URL`                           | _(empty)_ | Redis connection string (`redis://` or TLS `rediss://`)  |
| `TEST_REDIS_URL`                      | _(empty)_ | Optional isolated Redis URL for live queue tests         |
| `MONITOR_WORKER_CONCURRENCY`          | `5`       | Simultaneous jobs processed per worker process           |
| `MONITOR_MAX_RETRIES`                 | `3`       | Max retry attempts for transient infrastructure failures |
| `MONITOR_MIN_INTERVAL_SECONDS`        | `30`      | Minimum allowed recurring interval                       |
| `MONITOR_MAX_ACTIVE_PER_WORKSPACE`    | `50`      | Maximum active monitors per workspace                    |
| `MONITOR_RECONCILE_INTERVAL_SECONDS`  | `120`     | Periodic MongoDB ↔ Redis reconciliation interval         |
| `MONITOR_JOB_RETENTION`               | `100`     | Completed job count retained in Redis (`2×` for failed)  |
| `MONITOR_PER_WORKSPACE_CONCURRENCY`   | `5`       | Max simultaneous scheduled checks per workspace          |
| `MONITOR_PER_DESTINATION_CONCURRENCY` | `2`       | Max simultaneous scheduled checks per target hostname    |
| `MONITOR_LOCK_TTL_MS`                 | `45000`   | Distributed monitor lock TTL (ms)                        |

---

## 9. Production Scaling & Known Limitations

- Multiple stateless worker processes can safely share one Redis queue because locking, `executionId` uniqueness, and atomic state transitions prevent duplicate work and races.
- Real-time WebSocket streaming (Socket.IO), automatic incident creation, anomaly detection, and alert delivery are deferred to **Phase 7+**.
- Frontend currently refreshes live monitoring metrics via **TanStack Query polling** (`15s`–`30s`).
