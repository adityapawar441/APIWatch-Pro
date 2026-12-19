import type { Types } from 'mongoose';
import { z } from 'zod';
import { env } from '../configuration/env.js';
import { MonitoringLogModel, MonitorModel } from '../models/index.js';
import { AppError } from '../utilities/appError.js';
import { cachedAnalytics } from './analyticsCache.js';
import { AnomalyDetector, type Finding } from './anomalyDetector.js';
import {
  PerformanceStats,
  comparePeriods,
  expectedChecks,
  failedDuration,
  percent,
  rounded,
} from './performanceStats.js';
import { RANGE_MS, type MetricRange } from './monitoringMetricsService.js';

export const analyticsOptions = z.object({
  range: z.enum(['1h', '24h', '7d', '30d']).default('24h'),
  source: z.enum(['scheduled', 'manual']).default('scheduled'),
  monitorId: z
    .string()
    .regex(/^[0-9a-f]{24}$/i)
    .transform((id) => id.toLowerCase())
    .optional(),
});
type Source = z.infer<typeof analyticsOptions>['source'];
interface Sample {
  monitorId: Types.ObjectId;
  at: number;
  ms: number;
  success: boolean;
  timeout: boolean;
  code: number | null;
  version: number;
  interval?: number;
}
const messages = {
  latency_spike: 'Inspect the slow request and compare upstream response times.',
  sustained_degradation:
    'Compare recent deployments and dependency latency across the affected period.',
  error_rate_surge: 'Review recent failed checks, timeouts and HTTP status codes.',
};

export function getWorkspaceAnalytics(
  workspaceId: Types.ObjectId,
  range: MetricRange,
  source: Source = 'scheduled',
  monitorId?: string,
) {
  return cachedAnalytics(String(workspaceId), [range, source, monitorId ?? 'all'].join(':'), () =>
    aggregate(workspaceId, range, source, monitorId),
  );
}
async function aggregate(
  workspaceId: Types.ObjectId,
  range: MetricRange,
  source: Source,
  monitorId?: string,
) {
  const end = Date.now(),
    start = end - RANGE_MS[range],
    width = RANGE_MS[range] / 60;
  const scheduled = source === 'scheduled';
  const monitors = await MonitorModel.find({ workspaceId, isDemo: { $ne: true }, deletedAt: null })
    .select('name intervalSeconds scheduleEnabled isActive createdAt status')
    .sort({ name: 1, _id: 1 })
    .lean();
  const selected = monitors.filter((m) => !monitorId || String(m._id) === monitorId);
  if (monitorId && !selected.length) throw new AppError('Monitor not found', 404);
  const states = new Map(
    selected.map((m) => {
      const interval = 1000 * Math.max(m.intervalSeconds, env.monitorMinIntervalSeconds);
      return [
        String(m._id),
        {
          name: m.name,
          interval,
          detector: new AnomalyDetector(interval),
          checks: 0,
          expected:
            m.isActive && m.scheduleEnabled && m.status !== 'paused'
              ? expectedChecks(start, end, m.createdAt.getTime(), interval)
              : 0,
          failure: null as null | { at: number; interval: number },
        },
      ];
    }),
  );
  const filter = {
    workspaceId,
    monitorId: { $in: selected.map((m) => m._id) },
    isDemo: { $ne: true },
    checkedAt: { $gte: new Date(start), $lt: new Date(end) },
  };
  const counts = await MonitoringLogModel.aggregate<{ _id: string; count: number }>([
    { $match: filter },
    {
      $group: {
        _id: { $cond: ['$isInfrastructureFailure', 'infrastructure', '$source'] },
        count: { $sum: 1 },
      },
    },
  ]);
  const count = (key: string) => counts.find((r) => r._id === key)?.count ?? 0;
  const cursor = MonitoringLogModel.aggregate<Sample>([
    { $match: { ...filter, source, isInfrastructureFailure: false } },
    { $sort: { checkedAt: 1, _id: 1 } },
    {
      $project: {
        _id: 0,
        monitorId: 1,
        at: { $toLong: '$checkedAt' },
        ms: '$responseTimeMs',
        success: 1,
        timeout: { $eq: ['$errorType', 'timeout'] },
        code: '$statusCode',
        version: '$configVersion',
        interval: '$intervalSeconds',
      },
    },
  ])
    .allowDiskUse(true)
    .option({ maxTimeMS: 60000 })
    .cursor({ batchSize: 2000 });
  const overall = new PerformanceStats();
  const halves = [new PerformanceStats(), new PerformanceStats()];
  const codes = [0, 0, 0, 0, 0, 0];
  let downtime = 0,
    anomalyCount = 0;
  const recent: Array<{ id: string; monitorId: string; monitorName: string; event: Finding }> = [];
  function point(
    at: number,
    stats: PerformanceStats,
    baseline: number | null,
    threshold: number | null,
  ) {
    const metrics = stats.snapshot();
    return {
      at,
      label: new Date(at).toISOString(),
      avgMs: metrics.avgResponseTimeMs!,
      p50Ms: metrics.p50ResponseTimeMs!,
      p95Ms: metrics.p95ResponseTimeMs!,
      p99Ms: metrics.p99ResponseTimeMs!,
      uptime: metrics.uptimePercent!,
      errorRate: metrics.errorRatePercent!,
      checks: stats.count,
      baseline,
      threshold,
    };
  }
  const series: ReturnType<typeof point>[] = [];
  const samples: {
    at: number;
    ms: number;
    baseline: number | null;
    threshold: number | null;
    gap: boolean;
  }[] = [];
  let bucket = new PerformanceStats(),
    bucketAt = start;
  let baseline: number | null = null,
    threshold: number | null = null;
  for await (const row of cursor) {
    const id = String(row.monitorId),
      state = states.get(id);
    if (!state || !Number.isFinite(row.ms) || row.ms < 0) continue;
    const at = start + Math.floor((row.at - start) / width) * width;
    if (at !== bucketAt) {
      if (bucket.count) series.push(point(bucketAt, bucket, baseline, threshold));
      bucketAt = at;
      bucket = new PerformanceStats();
      baseline = null;
      threshold = null;
    }
    state.checks++;
    overall.add(row.ms, row.success, row.timeout);
    halves[Number(row.at >= start + RANGE_MS[range] / 2)].add(row.ms, row.success);
    bucket.add(row.ms, row.success);
    if (row.code !== null && row.code >= 100 && row.code < 600) codes[Math.floor(row.code / 100)]++;
    if (selected.length === 1 && overall.count <= 120) {
      const previous = samples.at(-1);
      samples.push({
        at: row.at,
        ms: row.ms,
        baseline: null,
        threshold: null,
        gap: Boolean(previous && row.at - previous.at > state.interval * 3),
      });
    }
    if (!scheduled) continue;
    if (state.failure) downtime += failedDuration(state.failure.at, row.at, state.failure.interval);
    state.failure = row.success
      ? null
      : { at: row.at, interval: row.interval ? row.interval * 1000 : state.interval };
    const detection = state.detector.observe(
      row.at,
      row.version,
      row.ms,
      row.success,
      row.interval ? row.interval * 1000 : state.interval,
    );
    if (selected.length === 1) {
      baseline = detection.baseline?.center ?? null;
      threshold = detection.baseline?.threshold ?? null;
      const sample = samples.at(-1);
      if (sample && overall.count <= 120) {
        sample.baseline = baseline;
        sample.threshold = threshold;
      }
    }
    for (const event of detection.findings) {
      anomalyCount++;
      recent.push({
        id: [id, event.at, event.type].join('-'),
        monitorId: id,
        monitorName: state.name,
        event,
      });
      if (recent.length > 50) recent.shift();
    }
  }
  if (bucket.count) series.push(point(bucketAt, bucket, baseline, threshold));
  let expected = 0,
    covered = 0,
    ready = 0;
  for (const state of states.values()) {
    if (state.failure) downtime += failedDuration(state.failure.at, end, state.failure.interval);
    expected += state.expected;
    covered += Math.min(state.expected, state.checks);
    if (state.detector.ready) ready++;
  }
  const anomalies = recent
    .map(({ event, ...item }) => ({
      ...item,
      ...event,
      detectedAt: new Date(event.at).toISOString(),
      message: messages[event.type],
    }))
    .sort((a, b) => b.at - a.at);
  const tones = ['neutral', 'neutral', 'success', 'neutral', 'warning', 'danger'] as const;
  return {
    range,
    source,
    workspaceId: String(workspaceId),
    start,
    end,
    bucketMs: width,
    monitors: monitors.map((m) => ({ id: String(m._id), name: m.name })),
    summary: {
      ...overall.snapshot(),
      totalScheduledChecks: scheduled ? overall.count : count('scheduled'),
      manualChecks: scheduled ? count('manual') : overall.count,
      infrastructureFailures: count('infrastructure'),
      monitoringCoveragePercent: scheduled ? percent(covered, expected) : null,
      expectedChecks: scheduled ? expected : null,
      estimatedDowntimeSeconds: scheduled && overall.count ? rounded(downtime / 1000) : null,
      ...comparePeriods(halves[0].snapshot(), halves[1].snapshot()),
      anomalyCount,
      readyMonitors: ready,
    },
    samples: overall.count <= 120 ? samples : [],
    responseTimeSeries: series,
    uptimeSeries: series.map(({ label, uptime }) => ({ label, uptime })),
    statusCodes: codes.flatMap((n, i) => (n ? [{ code: i + 'xx', count: n, tone: tones[i] }] : [])),
    anomalies,
  };
}
