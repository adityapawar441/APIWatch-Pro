# Phase 12 handoff

[Certificate monitoring](SSL-MONITORING.md) and [public status pages](PUBLIC-STATUS-PAGES.md) describe the REST endpoints, storage, operating limits and test commands. [Reporting](REPORTING.md) covers the Phase 11 follow-up and scheduling. No new dependencies are required.

## Verification

The automated suite passed 98 backend and 3 frontend tests. The Chrome report workflow generated a [PDF](../report-samples/performance.pdf) and [CSV](../report-samples/performance.csv) from test observations and exercised scheduled delivery with a mock. These local samples live in the ignored report-samples directory. Run npm run test:reports to regenerate them.

The availability workflow uses isolated MongoDB and Redis with synthetic certificate observations. It exercises page creation, publication, anonymous viewing, approved updates, maintenance and unpublication. TLS transport and reminder tests use mocks. Live SMTP, Slack, external webhooks and production destinations were not exercised.

| View | Desktop | Tablet | Mobile |
|---|---|---|---|
| ssl | [1440](ssl-1440.png) | [820](ssl-820.png) | [390](ssl-390.png) |
| certificate | [1440](certificate-1440.png) | [820](certificate-820.png) | [390](certificate-390.png) |
| editor | [1440](editor-1440.png) | [820](editor-820.png) | [390](editor-390.png) |
| status-admin | [1440](status-admin-1440.png) | [820](status-admin-820.png) | [390](status-admin-390.png) |
| public | [1440](public-1440.png) | [820](public-820.png) | [390](public-390.png) |

## Files changed

This inventory includes the reporting follow-up. It excludes the pre-existing local Redis dump.

### Created

- docs/PHASE-12.md
- client/src/services/availability.ts
- docs/PUBLIC-STATUS-PAGES.md
- docs/REPORTING.md
- docs/SSL-MONITORING.md
- docs/certificate-1440.png
- docs/certificate-390.png
- docs/certificate-820.png
- docs/editor-1440.png
- docs/editor-390.png
- docs/editor-820.png
- docs/public-1440.png
- docs/public-390.png
- docs/public-820.png
- docs/ssl-1440.png
- docs/ssl-390.png
- docs/ssl-820.png
- docs/status-admin-1440.png
- docs/status-admin-390.png
- docs/status-admin-820.png
- server/src/models/Maintenance.ts
- server/src/routes/ssl.ts
- server/src/services/certificates.ts
- server/src/services/publicStatus.ts
- server/src/types/status.ts
- server/src/workers/certificates.ts
- server/tests/availabilityBrowser.ts

### Modified

- README.md
- client/src/App.tsx
- client/src/hooks/useRealtime.ts
- client/src/pages/DashboardPage.tsx
- client/src/pages/PublicStatusPage.tsx
- client/src/pages/ReportsPage.tsx
- client/src/pages/SslPage.tsx
- client/src/pages/StatusPagesPage.tsx
- docs/REALTIME-ARCHITECTURE.md
- docs/reports-dashboard.png
- docs/reports-history.png
- docs/reports-mobile.png
- docs/reports-preview.png
- server/.env.example
- server/src/models/StatusPage.ts
- server/src/reports/data.ts
- server/src/reports/settings.ts
- server/src/routes/index.ts
- server/src/routes/observabilityRoutes.ts
- server/src/routes/statusPageRoutes.ts
- server/src/services/alertEngine.ts
- server/src/services/notificationProviders.ts
- server/src/sockets/contract.ts
- server/src/types/alerts.ts
- server/src/types/reports.ts
- server/src/workers/monitoringWorker.ts
- server/tests/helpers/testDatabase.ts
- server/tests/incidentBrowser.ts
- server/tests/remainingModules.test.ts
- server/tests/reportBrowser.ts
- server/tests/reports.test.ts
