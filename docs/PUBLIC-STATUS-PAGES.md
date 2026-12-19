# Public status pages

## Publication and privacy

Owners and admins create drafts at /status-pages. Enter an organization, title, slug and optional description. Select up to 50 workspace monitors and explicitly give each a unique public name. Group and reorder them, choose appearance and visibility, then save to preview. Review the entire preview before confirming publication. Copy /status/:slug for visitors. Unpublish before changing the page configuration. Existing records without the explicit isPublished flag stay private until reviewed and published. The /s/:slug alias remains available.

StatusPage stores the workspace, unique slug, branding, ordered monitorIds with parallel publicServiceNames and serviceGroups, visibility flags, publicationStatus, isPublished, actor IDs, timestamps and approved updates. An administrator can select an internal incident for a listed service and separately approve each public timeline entry. A resolved entry's text is the resolution summary. Withdrawal removes the entire public timeline. Internal titles, notes, endpoints, headers, member identities, raw logs and IDs are never mapped into the public response. Administrators must review free text for confidential material. Logo URLs are HTTPS raster images loaded by the visitor with no referrer. Use a trusted public host. The server never fetches logos. Text is rendered through React and colors are six-digit hex values.

MaintenanceWindow records workspace, page, affected monitor IDs, start and end, timezone, impact, public description, visibility, state and authors. The editor uses UTC. Cancelled and private windows are excluded. The worker advances states each minute and public reads derive state from the clock. The maintenance report selects overlapping windows. Monitoring continues during maintenance and no observations are removed from SLA totals.

## Public read model

The public read path checks MongoDB publication before reading Redis and verifies visibility and version again before responding. Only an allowlisted projection is cached for 20 seconds. Page identity, revision time, history period, approved updates, current selected health, maintenance and UTC day determine the cache key. Changes invalidate by selecting a different key. Old versions expire without being served. Responses use no-store. Anonymous clients poll every 20 seconds while active and clear the display on error. Previously downloaded content cannot be recalled. No public socket joins are allowed. Private status-page:updated, maintenance:scheduled, maintenance:started and maintenance:completed events refresh workspace queries.

Only scheduled status within three configured intervals counts. Paused, disabled, missing, pending and stale services cannot establish health. All selected services down means major outage, some down means partial outage. Then active maintenance takes priority, followed by degraded performance (including otherwise healthy services with an open public incident), insufficient data and finally all operational.

The UTC history contains 7, 30 or 90 calendar days including today. MongoDB groups scheduled checks excluding demo and infrastructure failures. Uptime is successes divided by checks. Gray means no checks, green all successful, amber mixed and red all failed. Blue indicates an announced maintenance overlap. Focus a bar for check counts, incidents, estimated failed interval seconds and estimated coverage. Coverage sums recorded intervals over elapsed day time capped at 100%. Interval estimates may overlap or be incomplete for older records. No observations means unknown. MongoDB retention determines actual history. The page reads up to 200 maintenance windows, and up to 500 approved entries per page. Public reads never initiate checks.

## API

Use /api/v1 and the same authenticated workspace header as [SSL monitoring](SSL-MONITORING.md) for protected routes. Readers can list and preview. Only status_page:manage can write. See server/src/types/status.ts for shared Zod request schemas.

| Methods | Path | Purpose |
|---|---|---|
| GET, POST | /status-pages | List or create a draft |
| GET | /status-pages/options | Eligible monitors and latest 200 incidents for editors |
| GET, PATCH, DELETE | /status-pages/:id | Read, edit unpublished configuration or delete |
| GET | /status-pages/:id/preview | Uncached public projection |
| POST | /status-pages/:id/publish or /unpublish | Publication requires confirm set to true |
| POST | /status-pages/:id/incidents | Approve incidentId, title, description and stage |
| DELETE | /status-pages/:id/incidents/:incidentId | Withdraw |
| GET, POST | /maintenance | List or create windows |
| PATCH, DELETE | /maintenance/:id | Edit or cancel |
| GET | /public/status/:slug | Anonymous snapshot or 404 |
| GET | /public/status/:slug/history, /incidents, /maintenance | Anonymous subsets |

Public reads are limited to 90 per IP per minute. Management actions are audited. Run npm test and node --import tsx server/tests/incidentBrowser.ts --availability with local MongoDB, Redis and Chrome. This creates an isolated demo, captures 1440, 820 and 390 pixel views and unpublishes it. Synthetic certificate and check fixtures are test-only. No real organization data is needed.