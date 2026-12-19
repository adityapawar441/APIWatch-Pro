# APIWatch Pro – Implementation Roadmap

This document outlines the incremental development plan for APIWatch Pro. Each phase builds cleanly on the previous one and is verified before proceeding.

---

## Phase 1 – Project Initialization and Foundation _(Current)_

- Monorepo structure (`client/`, `server/`, `docs/`, `.github/workflows/`)
- npm workspaces with root-level dev, lint, typecheck, format, and build commands
- React + Vite + TypeScript + Tailwind CSS frontend shell
- Minimal temporary status screen showing Frontend, Backend, and Database connectivity
- Reusable API request client powered by `VITE_API_BASE_URL`
- Node.js + Express + TypeScript backend API
- Restricted development CORS, JSON middleware, centralized error handler, and 404 handler
- Reusable Mongoose connection module with credential-safe logging
- `GET /api/v1/health` endpoint reporting accurate service and database status
- Environment templates (`.env.example`), `.gitignore`, ESLint, Prettier, and documentation

---

## Phase 2 – Authentication, Users, and Workspace Foundation

- User registration, login, logout, and session/token refresh
- Password hashing and secure HTTP-only cookie / JWT strategy
- Request validation middleware (e.g. Zod)
- Protected route middleware and client auth context
- Basic workspace/organization model and role foundation (`owner`, `admin`, `member`, `viewer`)
- Authentication UI pages and application layout shell

---

## Phase 3 – Monitor Management and Core Data Models

- Mongoose schemas for Workspaces, Monitors, CheckResults, and Incidents
- Full CRUD APIs for API endpoint monitors (URL, HTTP method, headers, interval, timeout, expected status)
- Monitor validation, pause/resume controls, and manual test-check endpoint
- Frontend monitors list, create/edit forms, and monitor detail views

---

## Phase 4 – Automated Monitoring Engine (Redis & BullMQ)

- Redis connection module and configuration
- BullMQ job queues for scheduled and on-demand API health checks
- Dedicated worker process for executing HTTP checks with latency/DNS/TLS timing capture
- Retry/failure confirmation logic to reduce false-positive alerts
- Storage optimization and retention strategy (TTL / aggregation)

---

## Phase 5 – Performance Analytics and Anomaly Detection

- Aggregation pipelines for uptime %, average/p95/p99 latency, and error rates
- Time-range filtering (`1h`, `24h`, `7d`, `30d`)
- Baseline calculation and anomaly detection rules for latency spikes and error-rate surges
- Interactive charts and performance dashboards

---

## Phase 6 – Real-Time Dashboards and Incident Management

- Socket.IO server and client integration scoped by workspace
- Live check result streaming and dashboard state updates
- Automatic incident creation on confirmed outages and auto-resolution on recovery
- Incident timeline, acknowledgement, severity levels, notes, and post-mortem summary fields

---

## Phase 7 – Alerting, Notifications, and Downloadable Reports

- Notification channel configuration (email, webhook, Slack-compatible payloads)
- Alert routing rules and cooldown/deduplication controls
- Scheduled and on-demand downloadable reports (CSV and PDF exports)

---

## Phase 8 – Team Management and Public Status Pages

- Team member invitations, role updates, and access revocation
- Audit log of key workspace actions
- Public status page configuration (custom slug, selected monitors, incident announcements)
- Public read-only status page UI

---

## Phase 9 – Testing, Security Hardening, CI/CD, and Deployment

- Unit, integration, and end-to-end test suites
- Security headers (Helmet), rate limiting, and input sanitization audit
- GitHub Actions CI pipeline (lint, typecheck, test, build)
- Dockerfiles and deployment configuration for production hosting
