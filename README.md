# APIWatch Pro

API failures and slowdowns often surface as customer complaints. APIWatch Pro schedules HTTP checks independently of browser sessions, separates missing observations from successful checks, and gives teams one workflow for investigating incidents and sharing approved updates.

**Release status** · Local release candidate. No verified hosted application URL. [Source repository](https://github.com/adityapawar441/APIWatch-Pro) · [OpenAPI](docs/openapi.yaml) · [Demo and interview guide](docs/SUBMISSION.md) · [Code0 record](docs/CODE0-USAGE.md)

![Workspace dashboard showing scheduled checks](docs/realtime-dashboard.png)

## What works

- Accounts, rotated refresh sessions, password recovery with SMTP, workspaces, owner/admin/developer/viewer permissions and audit history.
- [HTTP monitoring](docs/MONITORING.md) with assertions, manual checks, pause/resume, encrypted authentication fields, bounded responses, public IP validation and scheduled execution.
- [Analytics](docs/PERFORMANCE-ANALYTICS.md) with latency percentiles, observed availability, coverage, anomaly detection and separate manual evidence.
- [Incidents](docs/INCIDENT-MANAGEMENT.md) with confirmation thresholds, recovery, assignment, investigation notes and timelines. [Alerts](docs/ALERTS-AND-NOTIFICATIONS.md) support in-app, email, Slack and webhook delivery history.
- [Reporting](docs/REPORTING.md) with private PDF/CSV exports, previews, scheduled delivery, expiry and cleanup. [Certificate monitoring](docs/SSL-MONITORING.md) includes daily TLS checks and expiry reminders.
- [Status pages](docs/PUBLIC-STATUS-PAGES.md) start as drafts. Only selected public names, observed health, approved updates and maintenance are published. Anonymous access ends at unpublication.

| Analytics | Incident response |
|---|---|
| ![Latency evidence](docs/analytics-dashboard.png) | ![Incident timeline](docs/incidents-timeline.png) |
| ![Certificate inventory](docs/ssl-1440.png) | ![Public demo](docs/public-1440.png) |

Captures use test workspaces. More examples include [alert history](docs/alerts-history.png), [report preview](docs/reports-preview.png) and [mobile status](docs/public-390.png).

## Architecture

React 19, TypeScript, Vite, Tailwind CSS, Redux Toolkit, TanStack Query, React Hook Form, Zod, Lucide and Recharts form the client. Express, Mongoose, Node TLS/crypto, BullMQ, ioredis, Socket.IO, Nodemailer, PDFKit and csv-stringify run on Node.js.

```mermaid
flowchart LR
  UI[React dashboard] -->|REST and authenticated sockets| API[Express API]
  Visitor[Public status] -->|Read only polling| API
  API --> DB[(MongoDB)]
  API --> R[(Redis and BullMQ)]
  R --> M[Monitoring and TLS worker]
  M -->|Validated destinations| S[Registered services]
  M --> DB
  M -->|Events| R
  R -->|Pub Sub| API
  DB --> N[Notification worker]
  N --> C[Inbox and configured providers]
  DB --> W[Report worker]
  W --> F[(Private report files)]
  API -->|Access checked downloads| F
  N -->|Optional attachments| F
```

MongoDB holds configuration and observations. Queue jobs carry identifiers. Workers reconcile schedules on startup and periodically. Redis publishes changes and stores short-lived caches. [Workspace sockets](docs/REALTIME-ARCHITECTURE.md) trigger authorized refetches. Visitors poll separately every 20 seconds.

```mermaid
erDiagram
  USER ||--o{ SESSION : owns
  USER ||--o{ WORKSPACE_MEMBER : joins
  WORKSPACE ||--o{ WORKSPACE_MEMBER : authorizes
  WORKSPACE ||--o{ MONITOR : manages
  MONITOR ||--o{ MONITORING_LOG : records
  MONITOR ||--o{ INCIDENT : affects
  WORKSPACE ||--o{ SSL_CERTIFICATE : observes
  WORKSPACE ||--o{ ALERT_RULE : defines
  ALERT_RULE o|--o{ DELIVERY : triggers
  USER ||--o{ NOTIFICATION : receives
  WORKSPACE ||--o{ REPORT_SCHEDULE : schedules
  REPORT_SCHEDULE o|--o{ REPORT : generates
  WORKSPACE ||--o{ STATUS_PAGE : publishes
  STATUS_PAGE }o--o{ MONITOR : selects
  STATUS_PAGE ||--o{ MAINTENANCE_WINDOW : announces
  WORKSPACE ||--o{ AUDIT_LOG : records
```

## Run locally

Use Node 22, npm 10+, MongoDB 7+, Redis 7.4 and Chrome for browser tests. Start from the APIWatch-Pro directory. Copy examples only if the target files do not already exist.

```powershell
npm ci
if (!(Test-Path server/.env)) { Copy-Item server/.env.example server/.env }
if (!(Test-Path client/.env)) { Copy-Item client/.env.example client/.env }
node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Set the first generated value as JWT_ACCESS_SECRET and the second as MONITOR_ENCRYPTION_KEY in server/.env. Keep the keys private, stable and identical across processes. Changing the encryption key makes existing stored secrets unreadable. Use the following development values with local services.

```dotenv
MONGODB_URI=mongodb://127.0.0.1:27017/apiwatch
REDIS_URL=redis://127.0.0.1:6379
CLIENT_URL=http://localhost:5173
APP_PUBLIC_URL=http://localhost:5173
TRUST_PROXY=false
```

Keep VITE_API_BASE_URL=http://localhost:5000/api/v1 in client/.env. Never put secrets in VITE variables. Configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD and SMTP_FROM for email. The [server example](server/.env.example) contains limits and defaults. Leave test database URLs empty unless using disposable isolated services.

```sh
npm run redis:up
npm run dev:all
```

Skip redis:up if Redis is running. Start MongoDB separately. Open [the local app](http://localhost:5173) and [readiness](http://localhost:5000/api/v1/health/ready). Register, create a workspace and add an authorized service. Individual scripts are dev:client, dev:server, dev:worker, dev:notifications and dev:reports. Only the explicitly labeled dashboard preview uses sample data.

## Docker Compose

Use Docker Compose 2.24+ with the generated secrets in server/.env. The base stack overrides connection strings, port and origins. Stop any development Redis container before switching stacks.

```sh
npm run redis:down
docker compose config --quiet
docker compose up --build --wait --wait-timeout 180
docker compose ps
curl -fsS http://localhost:8080/api/v1/health/ready
docker compose down
```

Open [localhost:8080](http://localhost:8080) before stopping. Nginx serves the SPA and proxies REST and WebSockets. Only the frontend binds a loopback host port. MongoDB and Redis are on an internal network with named volumes. The reports volume is shared by the API and report worker and mounted read-only for notifications. The monitoring process runs both HTTP and certificate queues. Worker probes check recent database and Redis connectivity. Use down without -v to retain data.

The base stack is for a single trusted Docker host. Its private database services rely on network isolation. For external use, provide TLS termination, set PUBLIC_ORIGIN to the exact HTTPS origin, configure the trusted proxy chain, restrict database access, back up the volumes and use managed authentication.

## API and verification

Import [docs/openapi.yaml](docs/openapi.yaml) into a local Swagger-compatible viewer. The contract covers 104 operations across 81 paths. Use POST /auth/register or /auth/login under /api/v1, then supply the returned access token as a bearer token. Select workspaceId via query or X-Workspace-Id. Browser refresh requires cookies and X-Requested-With set to APIWatchPro. Use the encrypted Authentication fields for credentials. Never place secrets in names, URLs, custom headers or JSON bodies.

Run `npm run verify:local` from the project root before pushing. Install Chrome and make sure `redis-server` and `mongod` are available locally. On Windows the test runner also searches the default MongoDB installation directory. Leave `TEST_MONGODB_URI` and `TEST_REDIS_URL` unset to use disposable services.

The command runs lint, TypeScript checks, server and client tests, both production builds, a production-mode smoke test, all five browser suites and a dependency audit. It stops at the first failure. The smoke test checks readiness, origin denial, refresh rotation, private sockets, scheduled processing and authenticated PDF downloads.

To repeat just the Chrome tests, run `npm run test:browser:all`. Screenshots go to the ignored `.local/screenshots/` directory. Copy selected captures into `docs/` to refresh the demo images. The real-time browser suite requests example.com. Failure and recovery use a controlled loopback fixture. External email delivery is mocked.

[CI](.github/workflows/ci.yml) runs the checks and a disposable Compose smoke test on GitHub Actions. The Docker runtime and hosted CI have not been exercised locally. The Compose, Render, Vercel, OpenAPI and workflow files passed schema validation.

## Hosting plan

No deployment has been performed. Proceed only after approval for paid resources. Use two HTTPS subdomains of the same registrable domain, for example app.example.org and api.example.org. The production refresh cookie is HttpOnly, Secure and [SameSite Strict](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie). Unrelated provider default domains can prevent refresh. Leave COOKIE_DOMAIN blank.

1. Create a dedicated [MongoDB Atlas](https://www.mongodb.com/docs/atlas/connect-to-database-deployment/) database user with readWrite on apiwatch only. Obtain the SRV URI including /apiwatch, encode credentials and allow only the application egress addresses. Choose a region close to the backend.
2. Review [render.yaml](render.yaml) from the repository root as a [Render Blueprint](https://render.com/docs/blueprint-spec). It requests paid Standard web compute, a 2 GB private disk and a Starter Key Value instance in Singapore. Confirm available plans and price before applying. Set MONGODB_URI, MONITOR_ENCRYPTION_KEY and CLIENT_URL to the exact frontend origin. Render generates the JWT secret. The Blueprint uses the private [Key Value](https://render.com/docs/key-value) connection with noeviction. Add the web service outbound ranges to Atlas and restart if the first connection was blocked. Set APP_PUBLIC_URL to the frontend origin for email links. Configure SMTP only when ready.
3. Configure the API custom domain on Render. The Docker command is node server/release.mjs. It supervises the API and three child workers, forwards shutdown signals and exits on child failure. Keep one instance. [Persistent disks](https://render.com/docs/disks) belong to one instance and prevent zero-downtime redeploys. [Free instances](https://render.com/docs/free) sleep after 15 minutes of idle traffic and lack the required disk. [WebSockets](https://render.com/docs/websocket) use the API host over WSS.
4. Import the repository root on [Vercel](https://vercel.com/docs/frameworks/frontend/vite). The [configuration](vercel.json) uses npm ci, npm run build:client and client/dist with SPA rewrites. Set VITE_API_BASE_URL to https://api.example.org/api/v1 using your actual domain. Attach the frontend domain and rebuild after changing this value. Never expose server keys to the build.
5. Before announcing the release, verify /api/v1/health/ready, register a disposable workspace, reload to exercise refresh and verify Live in two tabs. Close both tabs for two check intervals. Reopen and confirm new scheduled evidence, generate a PDF, restart the backend and confirm the file still downloads for its owner. Verify an outsider is denied, then publish a test-only page and confirm anonymous 404 after unpublication.

## Limits

- Raw history defaults to 30 days. A 90-day display can include missing days. Coverage and downtime are estimates.
- Certificate checks observe expiry and replacement. They do not renew certificates. Alert delivery depends on configured recipients, channel access and provider availability.
- Live Atlas, managed Redis, external notification providers, provider-specific proxy behavior and hosted storage remain unverified. The main frontend bundle triggers Vite's 500 kB advisory.
- Review the historical Redis dump exposure before sharing Git history. Keep new credentials and runtime data out of source control.
