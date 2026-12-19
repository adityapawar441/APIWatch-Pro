# APIWatch Pro – Database Documentation

This document describes the MongoDB & Mongoose database architecture introduced in **Phase 2 – MongoDB Integration and Database Foundation**.

---

## 1. Collections & Schema Descriptions

All models live under `server/src/models/` and are exported from `server/src/models/index.ts`. Every workspace-owned record carries a required `workspaceId` reference to `Workspace`.

| Model             | Collection         | Timestamps                | Purpose & Key Fields                                                                                                                                                                                                                                                                                                                         |
| ----------------- | ------------------ | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `User`            | `users`            | `createdAt`, `updatedAt`  | Account identity (`name`, unique normalized lowercase `email`, `passwordHash` with `select: false`, `avatar`, `accountStatus`, `isEmailVerified`, `lastLoginAt`).                                                                                                                                                                            |
| `Workspace`       | `workspaces`       | `createdAt`, `updatedAt`  | Multi-tenant container (`name`, unique `slug`, `description`, `ownerId`, embedded `settings`, `isDemo`).                                                                                                                                                                                                                                     |
| `WorkspaceMember` | `workspacemembers` | `createdAt`, `updatedAt`  | Maps users to workspaces with RBAC `role` (`owner`, `admin`, `developer`, `viewer`) and `joinedAt`.                                                                                                                                                                                                                                          |
| `Monitor`         | `monitors`         | `createdAt`, `updatedAt`  | API endpoint configuration (`workspaceId`, `createdBy`, `name`, `description`, HTTP/HTTPS `url`, `method`, `intervalSeconds`, `timeoutMs`, `expectedStatusCode`, `responseTimeThresholdMs`, `consecutiveFailureThreshold`, `status`, `isActive`, `lastCheckedAt`, `lastResponseTimeMs`, `isDemo`). **No plaintext auth credentials stored.** |
| `MonitoringLog`   | `monitoringlogs`   | `checkedAt` (append-only) | High-volume check execution logs stored separately from `Monitor` to prevent unbounded document growth (`workspaceId`, `monitorId`, unique `executionId`, `checkedAt`, `responseTimeMs`, `statusCode`, `success`, `errorType`, `errorMessage`, `responseSizeBytes`, `isDemo`).                                                               |
| `Incident`        | `incidents`        | `createdAt`, `updatedAt`  | Outage and degradation records (`workspaceId`, `monitorId`, `title`, `description`, `severity`, `status`, `failureReason`, `startedAt`, `resolvedAt`, `assignedTo`, computed `durationMs`, `timeline[]`, `isDemo`).                                                                                                                          |
| `AlertRule`       | `alertrules`       | `createdAt`, `updatedAt`  | Alert evaluation policies (`workspaceId`, optional `monitorId`, `name`, `condition`, `threshold`, `channels[]`, `cooldownSeconds`, `enabled`, `isDemo`).                                                                                                                                                                                     |
| `Notification`    | `notifications`    | `createdAt`               | Per-user alert/incident inbox records (`workspaceId`, `userId`, optional `incidentId`, `title`, `message`, `type`, `deliveryStatus`, `readAt`).                                                                                                                                                                                              |
| `AuditLog`        | `auditlogs`        | `timestamp` (immutable)   | Security/action trail (`workspaceId`, `performedBy`, `action`, `resourceType`, `resourceId`, auto-sanitized `metadata`).                                                                                                                                                                                                                     |
| `StatusPage`      | `statuspages`      | `createdAt`, `updatedAt`  | Customer-facing status page config (`workspaceId`, `name`, unique `slug`, `description`, `monitorIds[]`, `publicationStatus`, `isDemo`).                                                                                                                                                                                                     |
| `MetricAggregate` | `metricaggregates` | `createdAt`, `updatedAt`  | Additive time-bucket rollups (`workspaceId`, `monitorId`, `period`: `minute` \| `hour` \| `day`, `bucketStart`, `totalChecks`, `successfulChecks`, `failedChecks`, `totalResponseTimeMs`, `minResponseTimeMs`, `maxResponseTimeMs`).                                                                                                         |

> **Important Note on Percentiles:** `MetricAggregate` intentionally does **not** store pre-averaged `p95` or `p99` fields. Averaging percentiles across different time buckets is mathematically inaccurate. Percentile analytics in later phases should compute directly from raw logs or mergeable quantile sketches (such as histograms / t-digest).

---

## 2. Entity Relationships

```mermaid
erDiagram
  USER ||--o{ WORKSPACE : owns
  USER ||--o{ WORKSPACE_MEMBER : joins
  WORKSPACE ||--o{ WORKSPACE_MEMBER : has
  WORKSPACE ||--o{ MONITOR : contains
  USER ||--o{ MONITOR : creates
  MONITOR ||--o{ MONITORING_LOG : produces
  MONITOR ||--o{ INCIDENT : triggers
  USER ||--o{ INCIDENT : assigned_to
  WORKSPACE ||--o{ ALERT_RULE : defines
  MONITOR ||--o{ ALERT_RULE : scoped_to
  WORKSPACE ||--o{ NOTIFICATION : scopes
  USER ||--o{ NOTIFICATION : receives
  INCIDENT ||--o{ NOTIFICATION : generates
  WORKSPACE ||--o{ AUDIT_LOG : records
  USER ||--o{ AUDIT_LOG : performs
  WORKSPACE ||--o{ STATUS_PAGE : publishes
  STATUS_PAGE }o--o{ MONITOR : displays
  MONITOR ||--o{ METRIC_AGGREGATE : rolls_up_into
```

---

## 3. Indexing Strategy

Indexes are kept minimal and purpose-built to match core query patterns without wasting write throughput or RAM:

| Collection        | Index                                                     | Unique / TTL | Purpose                                                            |
| ----------------- | --------------------------------------------------------- | ------------ | ------------------------------------------------------------------ |
| `User`            | `{ email: 1 }`                                            | Unique       | Fast normalized email lookup and duplicate account prevention.     |
| `Workspace`       | `{ slug: 1 }`                                             | Unique       | Fast workspace slug routing.                                       |
| `Workspace`       | `{ ownerId: 1 }`                                          | —            | Lists workspaces owned by a user.                                  |
| `WorkspaceMember` | `{ workspaceId: 1, userId: 1 }`                           | Unique       | Prevents duplicate memberships and powers auth/role checks.        |
| `WorkspaceMember` | `{ userId: 1 }`                                           | —            | Lists all workspaces a user belongs to.                            |
| `Monitor`         | `{ workspaceId: 1, status: 1, isActive: 1 }`              | —            | Workspace dashboard filtering by monitor state.                    |
| `Monitor`         | `{ isActive: 1, lastCheckedAt: 1 }`                       | —            | Future scheduler polling for active monitors due to run.           |
| `MonitoringLog`   | `{ executionId: 1 }`                                      | Unique       | Idempotency guard preventing duplicate logs on job retries.        |
| `MonitoringLog`   | `{ monitorId: 1, checkedAt: -1 }`                         | —            | Reverse-chronological log timelines per monitor.                   |
| `MonitoringLog`   | `{ workspaceId: 1, checkedAt: -1 }`                       | —            | Workspace log queries and pre-expiry aggregation scans.            |
| `MonitoringLog`   | `{ checkedAt: 1 }`                                        | TTL          | Automatically removes expired raw check logs.                      |
| `Incident`        | `{ workspaceId: 1, status: 1, startedAt: -1 }`            | —            | Workspace incident queues filtered by status, newest-first.        |
| `Incident`        | `{ monitorId: 1, startedAt: -1 }`                         | —            | Incident history for a single monitor.                             |
| `AlertRule`       | `{ workspaceId: 1, enabled: 1 }`                          | —            | Lists enabled alert rules per workspace.                           |
| `AlertRule`       | `{ monitorId: 1, enabled: 1 }`                            | —            | Evaluates active rules after a monitor check finishes.             |
| `Notification`    | `{ workspaceId: 1, userId: 1, readAt: 1, createdAt: -1 }` | —            | Unread/recent inbox queries scoped to workspace & user.            |
| `Notification`    | `{ incidentId: 1 }`                                       | —            | Trace notifications associated with an incident.                   |
| `AuditLog`        | `{ workspaceId: 1, timestamp: -1 }`                       | —            | Reverse-chronological workspace audit trail.                       |
| `AuditLog`        | `{ resourceType: 1, resourceId: 1, timestamp: -1 }`       | —            | Audit history for a specific resource.                             |
| `StatusPage`      | `{ slug: 1 }`                                             | Unique       | Fast public status page URL resolution (`/status/:slug`).          |
| `StatusPage`      | `{ workspaceId: 1, publicationStatus: 1 }`                | —            | Workspace status page management views.                            |
| `MetricAggregate` | `{ monitorId: 1, period: 1, bucketStart: 1 }`             | Unique       | Enforces one rollup document per monitor, granularity, and bucket. |
| `MetricAggregate` | `{ workspaceId: 1, period: 1, bucketStart: -1 }`          | —            | Workspace-wide historical rollup charts.                           |

---

## 4. Data Retention Policy

- Raw check results in `MonitoringLog` use a **TTL index** on `checkedAt`.
- The expiration window is controlled by `MONITORING_LOG_RETENTION_DAYS` in `server/.env` (default: `30` days, valid integer range `1`–`3650`).
- **Important:** MongoDB automatically deletes raw `MonitoringLog` documents once they pass the configured TTL. Before enabling long-term historical reporting in later phases, background aggregation jobs must roll raw logs into `MetricAggregate` **prior to expiry**.

> Note: Changing `MONITORING_LOG_RETENTION_DAYS` after the TTL index already exists in a database requires updating the index with `collMod` or running `MonitoringLogModel.syncIndexes()`.

---

## 5. Security Safeguards

- **Workspace scoping:** All workspace-owned schemas require `workspaceId`. Use `workspaceFilter(workspaceId, extra)` in `server/src/utilities/database.ts` for validated ObjectId filters.
- **Authorization disclaimer:** Database schemas and query helpers **do not** provide authorization on their own. Full authentication and RBAC enforcement will be implemented in the authentication phase.
- **Mass assignment prevention:** Use `pickAllowedFields(input, allowList)` before creating or updating documents from request payloads.
- **Sensitive field exclusion:** `User.passwordHash` uses `select: false` and is stripped from both `toJSON` and `toObject` along with `__v`.
- **Credential-safe logging & metadata:**
  - `sanitizeMongoErrorMessage()` redacts `mongodb://` / `mongodb+srv://` URIs and password parameters before logging.
  - `AuditLog` automatically runs `sanitizeMetadata()` on `pre('validate')` to redact sensitive keys (passwords, tokens, API keys, cookies, URIs).
  - Monitor URLs reject embedded credentials (`https://user:pass@host`).

---

## 6. MongoDB Atlas Setup (Cloud)

1. Create a free/shared cluster in [MongoDB Atlas](https://www.mongodb.com/atlas).
2. Create a database user with **readWrite** permissions scoped to the `apiwatch-pro` database (never commit the password).
3. Configure **Network Access** (IP allowlist) to permit your development machine's IP address.
4. Copy your SRV connection string and place it in `server/.env`:
   ```env
   MONGODB_URI=mongodb+srv://<username>:<password>@<cluster-url>/apiwatch-pro?retryWrites=true&w=majority
   ```
5. Start the backend (`npm run dev:server`) and check `GET http://localhost:5000/api/v1/health` — `database.status` should report `"connected"` and `database.connected: true`.

---

## 7. Local Development Setup

1. Install **MongoDB Community Server** locally (or run MongoDB in Docker) listening on `127.0.0.1:27017`.
2. Copy the server environment template:
   ```powershell
   Copy-Item server\.env.example server\.env
   ```
3. Set `MONGODB_URI` in `server/.env`:
   ```env
   MONGODB_URI=mongodb://127.0.0.1:27017/apiwatch-pro
   ```
4. Verify connection with `npm run dev:server` and `GET http://localhost:5000/api/v1/health`.

---

## 8. Development Seed Script

Run the idempotent, development-only seed script from the repository root:

```bash
npm run seed:dev
```

What it creates (all demo domain records are flagged with `isDemo: true` and prefixed with `[DEMO]` where user-visible):

- 1 demo workspace (`apiwatch-demo`)
- 4 sample users (`owner`, `admin`, `developer`, `viewer`) with **randomly generated `scrypt` password hashes** (no plaintext credentials committed)
- 4 workspace membership records
- 5 sample API monitors (`operational`, `degraded`, `operational`, `down`, `paused`)
- 60 deterministic historical monitoring logs (`executionId` prefixed with `demo-seed-`) and matching hourly `MetricAggregate` buckets
- 2 sample incidents (1 `investigating`, 1 `resolved` with auto-computed `durationMs`)
- 3 sample alert rules
- 1 sample published status page (`apiwatch-demo-status`)

**Safety guarantees:**

- Refuses to execute when `NODE_ENV=production`.
- Refuses to execute when `MONGODB_URI` is empty.
- Safe to rerun repeatedly (`upsert` / deterministic keys produce zero duplicate records).

---

## 9. Database Testing

Automated tests live in `server/tests/database.test.ts` and run with Vitest:

```bash
npm test
```

Test database isolation:

- If `TEST_MONGODB_URI` is set, tests connect to that database **only if** its name ends with `_test` or `-test` (prevents accidental destructive runs against production databases).
- If `TEST_MONGODB_URI` is omitted, the test harness starts an isolated ephemeral local `mongod` instance inside a temporary OS directory on a free localhost port, runs the suite, and removes the temporary directory afterward.
- Tests refuse to run when `NODE_ENV=production`.
