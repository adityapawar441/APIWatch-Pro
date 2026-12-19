# Performance analytics

Open **Analytics** to compare a workspace or an individual API over 1 hour, 24 hours, 7 days or 30 days. Scheduled checks are the default. The manual tab supports troubleshooting without affecting uptime, coverage, downtime or anomaly detection. Choose **Latency** for response times, **Percentiles** for the tail and **Availability** for success and error rates. Select a monitor name on a finding to inspect its check history.

## API and data path

`GET /api/v1/analytics/overview?workspaceId=<id>&range=24h&source=scheduled&monitorId=<id>` requires an authenticated user with `analytics:read`. Omit the optional monitor ID for a workspace summary. A foreign or deleted monitor returns 404. Unsupported ranges, sources or malformed monitor IDs return 400. The response includes the time boundaries, source, monitor choices, summary, series, HTTP status buckets and recent findings.

- The existing BullMQ worker stores measured duration, effective interval, source, config version, status and error category in MongoDB. The API reads non-demo logs for current, non-deleted, non-demo monitors. The interval starts inclusively and ends exclusively at the server timestamp. Demo records and infrastructure failures are excluded from all API statistics. The excluded count covers both sources.
- MongoDB groups counts by source and infrastructure outcome. A second pipeline projects only measurement fields in timestamp and ID order. The partial index on workspace, source, time and ID supports this scan. No headers, credentials, response bodies or raw error messages enter the analytics cache.
- The API streams batches of 2,000 records. Frequency maps retain distinct latency values for exact percentiles. The active bucket and two half-window summaries are computed in the same pass. The response contains at most 60 occupied buckets and 50 recent anomaly episodes. For a single monitor with up to 120 observations the latency view also shows individual readings. Missing buckets stay empty.
- Redis caches results for 20 seconds by workspace, generation, source, range and monitor. Monitor events rotate the generation before Socket.IO delivery. API processes coalesce concurrent reads of the same key locally. Redis unavailability falls back to MongoDB. The existing live hook invalidates scoped queries and lets an in-progress analytics scan finish. A later event or periodic reconciliation picks up intervening checks.

## Reading the numbers

| Metric                    | Definition                                                                                                                                                                                                                                      |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Success, failure, timeout | Percent of valid checks in the selected source. A timeout has error type `timeout`. HTTP status counts exclude checks without HTTP responses.                                                                                                   |
| Latency                   | All valid durations in milliseconds, including measured time spent on failed checks. Population standard deviation uses Welford's online update.                                                                                                |
| P50, P95, P99             | Exact nearest ranks from the distribution of individual samples. Median averages the two middle values for an even count.                                                                                                                       |
| Change                    | Second half of the time window against the first. Latency uses relative percent and uptime uses percentage points. Missing comparison data produces no trend.                                                                                   |
| Coverage                  | Estimated scheduled observations divided by expected checks. Each currently scheduled monitor contributes at most its expected count. Expectations use its current interval and creation time, so pauses or schedule edits can affect accuracy. |
| Downtime                  | Each failed check contributes time to the next observation, capped at one recorded interval and the end of the window. Legacy logs use the current interval. Across APIs this sums monitor-seconds, so overlapping outages count separately.    |

No-data rates and unavailable estimates are null. Retention limits apply to long windows. Cold scans scale with the number of retained observations. Benchmark production-sized workspaces before raising retention or monitor limits.

## Anomaly rules

These are explainable heuristics computed on demand within the selected window. Baselines are independent per monitor. A config change or a gap longer than three intervals resets the detector. Findings do not create incidents or send alerts.

- Latency uses the median of up to 24 prior successful checks after a minimum of six. The threshold is the median plus the largest of 50 ms, half the median or 3.5 times the scaled median absolute deviation (scale 1.4826). The first 12 elevated readings in a run are withheld from training. Later readings allow adaptation.
- One elevated run produces one finding. Four consecutive elevated successes make it sustained degradation. The displayed timestamp and value mark the peak. A twofold increase or four elevated readings makes severity medium. A threefold increase or eight readings makes it high. Smaller spikes are low.
- An error surge requires at least 40% failures in the latest five checks and an increase of at least 25 percentage points over the preceding 6–24 checks. It is high severity at 80% or more. A continuing surge produces one finding until the condition clears.
- Review the monitor, observed value, threshold and timestamp before attributing a cause. A changing time range can change the baseline. The severity filter applies to the latest 50 episodes.

## Verification

Run `npm test` for statistics, anomaly rules, Redis generation changes, MongoDB filtering, permissions and regressions. Run `npm run test:browser` with local Chrome, MongoDB and Redis available for a scheduled check and reconnect scenario, monitor and range selection, all three chart modes, manual separation and a 390-pixel viewport. The [browser capture](analytics-dashboard.png) uses the scheduled results of the isolated run.
