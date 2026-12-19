# APIWatch Pro

**Intelligent API Observability, Performance Monitoring and Incident Management Platform**

APIWatch Pro is a MERN stack SaaS platform built incrementally to help engineering teams monitor API availability, track response performance, detect anomalies, manage incidents, notify stakeholders, generate reports, collaborate across teams, and publish public status pages.

## Alerts and notifications

Run `npm run dev:all` to start both workers with the API and client. In **Alerts**, configure a channel, send an explicit test and create a rule. Use the bell for your private inbox. External integrations require a shared persistent encryption key. See the [configuration and delivery guide](docs/ALERTS-AND-NOTIFICATIONS.md), [dashboard](docs/alerts-desktop.png) and [mobile inbox](docs/alerts-mobile.png). Run `npm run test:alerts` for the isolated in-app demonstration.

## Incident management

Open Incidents to manage confirmed outages, opt-in latency degradation and manual reports. See the [Phase 9 guide](docs/INCIDENT-MANAGEMENT.md) for recovery thresholds, API contracts, metric definitions and the [desktop queue](docs/incidents-desktop.png). Run `npm run test:incidents` for the isolated Chrome demonstration.

## Performance analytics

Open Analytics to compare recorded latency, availability, coverage, timeout rates and anomalies by monitor and check source. See the [metric definitions and detection rules](docs/PERFORMANCE-ANALYTICS.md) and [browser capture](docs/analytics-dashboard.png).

## Live monitoring

Run `npm run dev:all` after configuring MongoDB 7+, Redis, and matching server and worker secrets. The API serves REST and Socket.IO on the same port. The Live indicator tracks workspace delivery. The Monitoring Engine panel shows worker and queue health.

```mermaid
flowchart LR
  Worker[BullMQ worker] -->|Persist| DB[(MongoDB)]
  Worker -->|Publish| Redis[Redis Pub/Sub]
  Redis --> API[Express and Socket.IO]
  API -->|Authorized room| Client[React]
  Client -->|Refetch| API
  API -->|Read| DB
```

See [Real-time architecture](docs/REALTIME-ARCHITECTURE.md) for the event contract, trust boundaries, deployment requirements and test commands. Run `npm test` for both suites and `npm run test:browser` for the isolated Chrome scenario.

## Problem Statement

Modern applications depend on dozens of internal and third-party APIs. Silent downtime, creeping latency, and intermittent errors often reach end users before teams notice. Existing observability tools can be complex to set up or expensive for small-to-medium teams.

APIWatch Pro aims to provide a clean, unified platform that continuously monitors API endpoints, surfaces actionable performance metrics, flags anomalies early, and streamlines incident response from detection to resolution.

## Planned Features

- Automated scheduled API health checks (HTTP/HTTPS, methods, headers, assertions)
- Performance analytics (latency percentiles, uptime, error rates, throughput trends)
- Anomaly detection for latency spikes and failure surges
- Real-time observability dashboards via WebSockets
- Incident lifecycle management (detection, acknowledgement, resolution, post-mortems)
- Multi-channel alerting and notifications (email, webhooks, Slack-style integrations)
- Downloadable uptime and SLA reports (CSV / PDF)
- Multi-user team management and role-based access control (RBAC)
- Public status pages for customer-facing service transparency

See [`docs/ROADMAP.md`](docs/ROADMAP.md) for the phased delivery plan.

## Initial Technology Stack (Phase 1)

| Layer           | Technologies                                                |
| --------------- | ----------------------------------------------------------- |
| Frontend        | React 19, Vite 6, TypeScript, Tailwind CSS v4, Lucide Icons |
| Backend         | Node.js, Express 4, TypeScript, tsx                         |
| Database        | MongoDB, Mongoose 8                                         |
| Configuration   | dotenv                                                      |
| Tooling         | npm workspaces, ESLint 9, Prettier 3, concurrently          |
| Version Control | Git                                                         |

## Project Structure

```text
APIWatch-Pro/
├── client/                     # React + Vite + TypeScript frontend
│   ├── src/
│   │   ├── components/         # Reusable UI components
│   │   ├── features/           # Domain-specific feature modules
│   │   ├── hooks/              # Custom React hooks
│   │   ├── layouts/            # Application layout shells
│   │   ├── pages/              # Route-level pages
│   │   ├── routes/             # Client routing definitions
│   │   ├── services/           # API client and service wrappers
│   │   ├── store/              # Client state management
│   │   ├── types/              # Shared frontend TypeScript types
│   │   ├── utilities/          # Helper functions
│   │   ├── App.tsx
│   │   ├── index.css
│   │   ├── main.tsx
│   │   └── vite-env.d.ts
│   ├── .env.example
│   ├── index.html
│   ├── package.json
│   ├── tsconfig.json
│   └── vite.config.ts
├── server/                     # Node.js + Express + TypeScript backend
│   ├── src/
│   │   ├── configuration/      # Environment and database setup
│   │   ├── controllers/        # Express request handlers
│   │   ├── middleware/         # Error, 404, and future auth middleware
│   │   ├── models/             # Mongoose data models
│   │   ├── queues/             # Future job queue definitions
│   │   ├── routes/             # Express route registration
│   │   ├── services/           # Business logic layer
│   │   ├── sockets/            # Socket.IO, shared event contract and Redis bridge
│   │   ├── types/              # Backend TypeScript types
│   │   ├── utilities/          # Shared helpers and error classes
│   │   ├── validators/         # Request validation schemas
│   │   ├── workers/            # Future background monitoring workers
│   │   ├── app.ts              # Express app factory
│   │   └── server.ts           # Server bootstrap and graceful shutdown
│   ├── .env.example
│   ├── package.json
│   └── tsconfig.json
├── docs/
│   ├── ROADMAP.md              # Phased implementation roadmap
│   └── CODE0-USAGE.md          # Blank template for recording Code0 usage
├── .github/
│   └── workflows/              # Future CI/CD workflow definitions
├── .gitignore
├── .prettierignore
├── .prettierrc
├── eslint.config.js
├── package.json
└── README.md
```

## Prerequisites

- **Node.js** `>= 20.0.0`
- **npm** `>= 10.0.0`
- **MongoDB** (optional for verifying Phase 1 startup; required for connected DB status)

## Installation

Clone the repository and install dependencies from the monorepo root:

```bash
npm install
```

## Environment Variable Setup

Copy the example environment files for both the backend and frontend:

```bash
cp server/.env.example server/.env
cp client/.env.example client/.env
```

On Windows PowerShell:

```powershell
Copy-Item server/.env.example server/.env
Copy-Item client/.env.example client/.env
```

### Backend (`server/.env`)

| Variable                        | Default                 | Description                                                        |
| ------------------------------- | ----------------------- | ------------------------------------------------------------------ |
| `PORT`                          | `5000`                  | Port for the Express API server                                    |
| `NODE_ENV`                      | `development`           | Runtime environment (`development`, `test`, `production`)          |
| `MONGODB_URI`                   | _(empty)_               | MongoDB connection URI (Atlas or local). Never commit credentials. |
| `TEST_MONGODB_URI`              | _(empty)_               | Optional isolated test DB URI (must end in `_test` or `-test`)     |
| `MONITORING_LOG_RETENTION_DAYS` | `30`                    | TTL retention window (in days) for raw `MonitoringLog` records     |
| `CLIENT_URL`                    | `http://localhost:5173` | Allowed CORS origin(s), comma-separated for multiple origins       |

### Frontend (`client/.env`)

| Variable            | Default                        | Description                            |
| ------------------- | ------------------------------ | -------------------------------------- |
| `VITE_API_BASE_URL` | `http://localhost:5000/api/v1` | Base URL for backend REST API requests |

## Development Commands

Run all commands from the repository root:

| Command                | Description                                                 |
| ---------------------- | ----------------------------------------------------------- |
| `npm run dev`          | Start frontend (`:5173`) and backend (`:5000`) concurrently |
| `npm run dev:client`   | Start only the frontend dev server                          |
| `npm run dev:server`   | Start only the backend dev server with `tsx watch`          |
| `npm run lint`         | Run ESLint across the monorepo                              |
| `npm run lint:fix`     | Auto-fix lint issues                                        |
| `npm run format`       | Format files with Prettier                                  |
| `npm run format:check` | Check code formatting                                       |
| `npm run typecheck`    | Run TypeScript type checks for both `client` and `server`   |
| `npm test`             | Run automated backend database tests (Vitest, isolated DB)  |
| `npm run seed:dev`     | Seed demo workspace, users, monitors, logs, and alerts      |
| `npm run build`        | Build both `client` and `server` for production             |

## Documentation

- [`docs/DATABASE.md`](docs/DATABASE.md) — Schema reference, ER diagram, indexing strategy, TTL retention policy, MongoDB setup, and seed script details.
- [`docs/AUTHENTICATION.md`](docs/AUTHENTICATION.md) — JWT & refresh token rotation, reuse detection, cookie/CSRF protections, RBAC permission matrix, SMTP password reset setup, and API endpoint reference.
- [`docs/UI-DESIGN.md`](docs/UI-DESIGN.md) — Design tokens, dark/light/system theme management, application layout, reusable UI primitives, Recharts visualizations, and preview-data behavior.
- [`docs/MONITORING.md`](docs/MONITORING.md) — Monitor configuration, CRUD APIs, AES-256-GCM encryption, SSRF protections, safe assertions, manual health checks, and audit logging.
- [`docs/MONITORING-ENGINE.md`](docs/MONITORING-ENGINE.md) — Redis + BullMQ v6 architecture, recurring job schedulers, standalone worker, state machine, concurrency locks, reconciliation, and Docker Redis setup.

```bash
# Run isolated database tests (uses TEST_MONGODB_URI if set, else ephemeral local mongod)
npm test

# After setting MONGODB_URI in server/.env (development only; safe to rerun)
npm run seed:dev
```

## Health Check Endpoint

Once the backend is running, verify it at:

```http
GET http://localhost:5000/api/v1/health
```

Example response when `MONGODB_URI` is not yet configured:

```json
{
  "service": "APIWatch Pro API",
  "status": "degraded",
  "timestamp": "2026-12-18T17:45:00.000Z",
  "environment": "development",
  "uptimeSeconds": 12,
  "database": {
    "status": "not_configured",
    "connected": false
  }
}
```
