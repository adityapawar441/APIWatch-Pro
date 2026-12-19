import type { Types } from 'mongoose';
import { MonitoringLogModel, MonitorModel } from '../models/index.js';
import type { MetricRange } from './monitoringMetricsService.js';

const RANGE_MS: Record<MetricRange, number> = {
  '1h': 3_600_000,
  '24h': 24 * 3_600_000,
  '7d': 7 * 24 * 3_600_000,
  '30d': 30 * 24 * 3_600_000,
};

const BUCKET_MS: Record<MetricRange, number> = {
  '1h': 5 * 60_000,
  '24h': 2 * 3_600_000,
  '7d': 24 * 3_600_000,
  '30d': 2 * 24 * 3_600_000,
};

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(sorted.length - 1, idx))];
}

export interface DetectedAnomaly {
  id: string;
  monitorId: string;
  monitorName: string;
  type: 'latency_spike' | 'error_rate_surge';
  severity: 'warning' | 'critical';
  message: string;
  observedValue: number;
  baselineValue: number;
  detectedAt: string;
}

export async function getWorkspaceAnalytics(workspaceId: Types.ObjectId, range: MetricRange) {
  const since = new Date(Date.now() - RANGE_MS[range]);
  const [logs, monitors] = await Promise.all([
    MonitoringLogModel.find({
      workspaceId,
      isInfrastructureFailure: false,
      checkedAt: { $gte: since },
    })
      .sort({ checkedAt: 1 })
      .select('monitorId source checkedAt responseTimeMs statusCode success degraded')
      .lean(),
    MonitorModel.find({ workspaceId, deletedAt: null }).select('name').lean(),
  ]);

  const monitorNames = new Map(monitors.map((m) => [String(m._id), m.name]));

  const totalChecks = logs.length;
  const successfulChecks = logs.filter((l) => l.success).length;
  const failedChecks = totalChecks - successfulChecks;
  const latencies = logs
    .map((l) => l.responseTimeMs)
    .filter((v) => Number.isFinite(v))
    .sort((a, b) => a - b);

  const avgMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((sum, v) => sum + v, 0) / latencies.length)
      : null;

  // Compute exact percentiles directly from sorted raw check samples.
  const p50Ms = percentile(latencies, 50);
  const p95Ms = percentile(latencies, 95);
  const p99Ms = percentile(latencies, 99);

  const statusCounts = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 };
  const bucketSize = BUCKET_MS[range];
  const buckets = new Map<
    number,
    { label: string; latencies: number[]; ok: number; total: number }
  >();
  const perMonitor = new Map<
    string,
    Array<{ responseTimeMs: number; success: boolean; checkedAt: Date }>
  >();

  for (const log of logs) {
    if (log.statusCode !== null) {
      if (log.statusCode >= 200 && log.statusCode < 300) statusCounts['2xx'] += 1;
      else if (log.statusCode >= 300 && log.statusCode < 400) statusCounts['3xx'] += 1;
      else if (log.statusCode >= 400 && log.statusCode < 500) statusCounts['4xx'] += 1;
      else if (log.statusCode >= 500) statusCounts['5xx'] += 1;
    }

    const bKey = Math.floor(new Date(log.checkedAt).getTime() / bucketSize) * bucketSize;
    const existing = buckets.get(bKey);
    const label =
      range === '1h' || range === '24h'
        ? new Date(bKey).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : new Date(bKey).toLocaleDateString([], { month: 'short', day: 'numeric' });

    if (existing) {
      existing.latencies.push(log.responseTimeMs);
      existing.total += 1;
      if (log.success) existing.ok += 1;
    } else {
      buckets.set(bKey, {
        label,
        latencies: [log.responseTimeMs],
        total: 1,
        ok: log.success ? 1 : 0,
      });
    }

    const mId = String(log.monitorId);
    const list = perMonitor.get(mId) ?? [];
    list.push({
      responseTimeMs: log.responseTimeMs,
      success: log.success,
      checkedAt: log.checkedAt,
    });
    perMonitor.set(mId, list);
  }

  const orderedBuckets = Array.from(buckets.entries()).sort((a, b) => a[0] - b[0]);

  const responseTimeSeries = orderedBuckets.map(([, b]) => {
    const sorted = [...b.latencies].sort((a, c) => a - c);
    return {
      label: b.label,
      avgMs: Math.round(sorted.reduce((s, v) => s + v, 0) / sorted.length),
      p95Ms: percentile(sorted, 95) ?? 0,
    };
  });

  const uptimeSeries = orderedBuckets.map(([, b]) => ({
    label: b.label,
    uptime: Math.round((b.ok / b.total) * 10_000) / 100,
  }));

  // Simple, explainable statistical anomaly detection (requires >= 6 samples per monitor).
  const anomalies: DetectedAnomaly[] = [];
  for (const [monitorId, samples] of perMonitor.entries()) {
    if (samples.length < 6) continue;
    const monitorName = monitorNames.get(monitorId) ?? 'API Monitor';
    const midpoint = Math.floor(samples.length * 0.7);
    const baselineSlice = samples.slice(0, midpoint);
    const recentSlice = samples.slice(midpoint);

    if (baselineSlice.length === 0 || recentSlice.length === 0) continue;

    const baselineAvg =
      baselineSlice.reduce((s, v) => s + v.responseTimeMs, 0) / baselineSlice.length;
    const recentAvg = recentSlice.reduce((s, v) => s + v.responseTimeMs, 0) / recentSlice.length;

    if (baselineAvg > 0 && recentAvg > baselineAvg * 2 && recentAvg - baselineAvg >= 150) {
      anomalies.push({
        id: `lat-${monitorId}`,
        monitorId,
        monitorName,
        type: 'latency_spike',
        severity: recentAvg > baselineAvg * 3 ? 'critical' : 'warning',
        message: `Recent average latency (${Math.round(recentAvg)} ms) is more than 2× baseline (${Math.round(baselineAvg)} ms).`,
        observedValue: Math.round(recentAvg),
        baselineValue: Math.round(baselineAvg),
        detectedAt: new Date(recentSlice[recentSlice.length - 1].checkedAt).toISOString(),
      });
    }

    const recentFailRate =
      (recentSlice.filter((s) => !s.success).length / recentSlice.length) * 100;
    const baselineFailRate =
      (baselineSlice.filter((s) => !s.success).length / baselineSlice.length) * 100;

    if (recentFailRate >= 25 && recentFailRate > baselineFailRate + 15) {
      anomalies.push({
        id: `err-${monitorId}`,
        monitorId,
        monitorName,
        type: 'error_rate_surge',
        severity: recentFailRate >= 50 ? 'critical' : 'warning',
        message: `Recent error rate surged to ${Math.round(recentFailRate)}% vs ${Math.round(baselineFailRate)}% baseline.`,
        observedValue: Math.round(recentFailRate),
        baselineValue: Math.round(baselineFailRate),
        detectedAt: new Date(recentSlice[recentSlice.length - 1].checkedAt).toISOString(),
      });
    }
  }

  return {
    range,
    summary: {
      totalChecks,
      successfulChecks,
      failedChecks,
      uptimePercent:
        totalChecks > 0 ? Math.round((successfulChecks / totalChecks) * 10_000) / 100 : null,
      errorRatePercent:
        totalChecks > 0 ? Math.round((failedChecks / totalChecks) * 10_000) / 100 : null,
      avgResponseTimeMs: avgMs,
      p50ResponseTimeMs: p50Ms,
      p95ResponseTimeMs: p95Ms,
      p99ResponseTimeMs: p99Ms,
    },
    responseTimeSeries,
    uptimeSeries,
    statusCodes: [
      { code: '2xx', count: statusCounts['2xx'], tone: 'success' as const },
      { code: '3xx', count: statusCounts['3xx'], tone: 'neutral' as const },
      { code: '4xx', count: statusCounts['4xx'], tone: 'warning' as const },
      { code: '5xx', count: statusCounts['5xx'], tone: 'danger' as const },
    ].filter((entry) => totalChecks > 0 || entry.count > 0),
    anomalies,
  };
}
