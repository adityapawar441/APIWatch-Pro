# APIWatch Pro – API Monitor Management & Security Documentation

This document details **Phase 5 – Complete API Monitor Management and Secure Manual Health Checks**.

---

## 1. Monitor Configuration

Monitors support:

- **General:** `name`, `description`, `workspaceId`, `createdBy`, public HTTP/HTTPS `url`, `tags` (up to 10 normalized tags)
- **HTTP Request:** `GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`, up to 20 non-restricted custom headers, optional JSON request body (64 KB max)
- **Authentication:** `none`, `bearer`, `basic`, `api_key` (header or query parameter)
- **Parameters:** `intervalSeconds` (`30`, `60`, `300`, `600`, `900`), `timeoutMs` (`1000`–`30000`), `expectedStatusCodes` (1–10 codes), `responseTimeThresholdMs` (`50`–`60000`), `consecutiveFailureThreshold`, `consecutiveRecoveryThreshold`, `followRedirects` (disabled by default, max `5` hops)
- **Non-read-only safety:** `POST`, `PUT`, `PATCH`, and `DELETE` require explicit `authorizationConfirmed: true`. `allowScheduledExecution` defaults to `false` for non-read-only methods.

> Scheduled monitoring intervals are stored now and marked as awaiting background scheduling implementation (Phase 6).

---

## 2. REST API Endpoints

All routes require Bearer JWT authentication, active workspace membership, and RBAC permission checks (`server/src/routes/monitorRoutes.ts`).

| Method   | Path                          | Permission       | Description                                                                                                 |
| -------- | ----------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------- |
| `POST`   | `/api/v1/monitors`            | `monitor:create` | Create monitor with encrypted secret & audit log                                                            |
| `GET`    | `/api/v1/monitors`            | `monitor:read`   | Paginated list (`workspaceId`, `page`, `limit`, `search`, `status`, `method`, `tag`, `sortBy`, `sortOrder`) |
| `GET`    | `/api/v1/monitors/:id`        | `monitor:read`   | Fetch safe monitor details (no secrets)                                                                     |
| `PATCH`  | `/api/v1/monitors/:id`        | `monitor:update` | Update monitor (preserves stored secret unless replaced or cleared)                                         |
| `DELETE` | `/api/v1/monitors/:id`        | `monitor:delete` | Soft-delete monitor (`deletedAt` timestamp)                                                                 |
| `POST`   | `/api/v1/monitors/:id/pause`  | `monitor:update` | Pause monitor                                                                                               |
| `POST`   | `/api/v1/monitors/:id/resume` | `monitor:update` | Resume monitor                                                                                              |
| `POST`   | `/api/v1/monitors/:id/check`  | `monitor:update` | Execute rate-limited, SSRF-protected manual health check                                                    |
| `GET`    | `/api/v1/monitors/:id/logs`   | `monitor:read`   | Paginated historical `MonitoringLog` entries                                                                |

Paused monitors reject manual checks with HTTP `409 MONITOR_PAUSED` until resumed.

---

## 3. Credential Encryption (AES-256-GCM)

Implemented in `server/src/utilities/encryption.ts`:

- Key loaded from `MONITOR_ENCRYPTION_KEY` (32 bytes as 64 hex characters or base64; mandatory in production).
- Unique random 12-byte IV per encryption operation.
- 16-byte authentication tag verified on every decryption.
- Stored format: `v1:<iv_base64>:<tag_base64>:<ciphertext_base64>` inside `auth.encryptedSecret` (`select: false` and explicitly stripped during JSON serialization).
- API responses expose only `auth.hasSecret: boolean`. Sensitive custom headers are redacted (`[REDACTED]`).

---

## 4. SSRF & Outbound Request Safeguards

Implemented in `server/src/utilities/ssrfGuard.ts` and `server/src/services/healthCheckService.ts`:

- **Protocol allowlist:** `http:` and `https:` only.
- **No embedded credentials:** Rejects URLs containing `user:pass@`.
- **Port allowlist:** `80`, `443`, `8080`, `8443` only.
- **IP & hostname blocking:** Rejects `localhost`, `*.local`, loopback (`127.0.0.0/8`, `::1`), RFC 1918 private (`10/8`, `172.16/12`, `192.168/16`), link-local / cloud metadata (`169.254.0.0/16`, `metadata.google.internal`, `fe80::/10`), CGNAT (`100.64/10`), multicast/reserved, and IPv4-mapped IPv6 (`::ffff:*`).
- **DNS rebinding protection:** Resolves hostname once, validates **every** returned address, and pins the outbound socket directly to the validated IP via custom `lookup` while preserving TLS SNI (`servername`) and strict certificate verification (`rejectUnauthorized: true`).
- **Redirects:** Disabled by default. When enabled, every redirect hop is revalidated against SSRF rules and sensitive headers (`Authorization`, `Cookie`, API keys) are stripped across origin changes.
- **Header restrictions:** Prevents overriding `Host`, `Connection`, `Transfer-Encoding`, `Forwarded`, `X-Forwarded-*`, `Proxy-*`, etc.
- **Limits:** Per-user & per-workspace rate limits, concurrency limit (`MANUAL_CHECK_MAX_CONCURRENCY`), strict timeouts, request body cap (64 KB), and response size cap (`MONITOR_MAX_RESPONSE_BYTES`).

> Deployment recommendation: pair application-level SSRF checks with egress firewall rules blocking access to RFC 1918 and cloud metadata CIDRs.

---

## 5. Response Assertions

Evaluated declaratively in `server/src/utilities/assertions.ts` (zero dynamic code execution):

- `status_code` — Matches expected HTTP status code(s)
- `response_time_lt` — Latency below threshold (ms)
- `body_contains` — Substring match in body
- `json_field_exists` — Safe dot-path lookup (max depth 6; blocks `__proto__`, `constructor`, `prototype`)
- `json_field_equals` — Safe dot-path value comparison

Availability and slow latency are classified distinctly:

- Failed status or assertion → `status: 'down'`, `success: false`
- Passed checks exceeding `responseTimeThresholdMs` → `status: 'degraded'`, `success: true`, `degraded: true`, `errorType: 'slow_response'`
- Passed checks within threshold → `status: 'operational'`, `success: true`, `degraded: false`

---

## 6. Known Limitations

- Recurring background monitoring (Redis/BullMQ), automatic incident creation, anomaly detection, and alert delivery are deferred to subsequent phases.
- Dashboard uptime percentage and error rate remain unavailable (`—`) until continuous scheduling is active.
- Manual check logs are stored in `MonitoringLog` and respect the configurable TTL retention index (`MONITORING_LOG_RETENTION_DAYS`).
