import type { Types } from 'mongoose';
import { getDatabaseStatus } from '../configuration/database.js';
import { getRedisStatus, getSharedRedisClient } from '../configuration/redis.js';
import { AuditLogModel, MonitoringLogModel, MonitorModel } from '../models/index.js';
import { getQueueBacklogSummary } from '../queues/monitoringQueue.js';

export type MetricRange = '1h' | '24h' | '7d' | '30d';

export const RANGE_MS: Record<MetricRange, number> = {
  '1h': 3_600_000,
  '24h': 24 * 3_600_000,
  '7d': 7 * 24 * 3_600_000,
  '30d': 30 * 24 * 3_600_000,
};

export function parseMetricRange(raw: unknown): MetricRange {
  if (raw === '1h' || raw === '24h' || raw === '7d' || raw === '30d') {
    return raw;
  }
  return '24h';
}

export async function getActiveWorkerCount(): Promise<number> {
  const redis = getSharedRedisClient();
  if (!redis || redis.status !== 'ready') {
    return 0;
  }
  try {
    const keys = await redis.keys('apiwatch:worker:heartbeat:*');
    return keys.length;
  } catch {
    return 0;
  }
}

export async function getWorkspaceMonitoringHealth(workspaceId: Types.ObjectId) {
  const since = new Date(Date.now() - RANGE_MS['24h']);
  const [database, redis, queue, activeWorkers, activeMonitors, scheduledAgg] = await Promise.all([
    Promise.resolve(getDatabaseStatus()),
    Promise.resolve(getRedisStatus()),
    getQueueBacklogSummary(),
    getActiveWorkerCount(),
    MonitorModel.countDocuments({
      workspaceId,
      deletedAt: null,
      isActive: true,
      status: { $ne: 'paused' },
    }),
    MonitoringLogModel.aggregate<{
      totalScheduledChecks: number;
      successfulChecks: number;
      failedChecks: number;
      infrastructureFailures: number;
      avgQueueDelayMs: number | null;
      avgWorkerDurationMs: number | null;
    }>([
      {
        $match: {
          workspaceId,
          source: 'scheduled',
          checkedAt: { $gte: since },
        },
      },
      {
        $group: {
          _id: null,
          totalScheduledChecks: { $sum: 1 },
          successfulChecks: {
            $sum: {
              $cond: [{ $and: ['$success', { $eq: ['$isInfrastructureFailure', false] }] }, 1, 0],
            },
          },
          failedChecks: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$success', false] },
                    { $eq: ['$isInfrastructureFailure', false] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          infrastructureFailures: {
            $sum: { $cond: ['$isInfrastructureFailure', 1, 0] },
          },
          avgQueueDelayMs: { $avg: '$queueDelayMs' },
          avgWorkerDurationMs: { $avg: '$workerProcessingDurationMs' },
        },
      },
    ]),
  ]);

  const stats = scheduledAgg[0] ?? {
    totalScheduledChecks: 0,
    successfulChecks: 0,
    failedChecks: 0,
    infrastructureFailures: 0,
    avgQueueDelayMs: null,
    avgWorkerDurationMs: null,
  };

  // Compute approximate expected checks over last 24h for active monitors to expose coverage honestly.
  const activeMonitorDocs = await MonitorModel.find({
    workspaceId,
    deletedAt: null,
    isActive: true,
    status: { $ne: 'paused' },
    scheduleEnabled: true,
  })
    .select('intervalSeconds createdAt')
    .lean();

  let expectedChecks = 0;
  const nowMs = Date.now();
  for (const m of activeMonitorDocs) {
    const windowStart = Math.max(since.getTime(), new Date(m.createdAt).getTime());
    const elapsedSec = Math.max(0, (nowMs - windowStart) / 1000);
    expectedChecks += Math.floor(elapsedSec / Math.max(1, m.intervalSeconds));
  }

  const coveragePercent =
    expectedChecks > 0
      ? Math.min(100, Math.round((stats.totalScheduledChecks / expectedChecks) * 10000) / 100)
      : null;

  const engineAvailable = database.connected && redis.connected;
  const engineStatus: 'operational' | 'degraded' | 'unavailable' = !database.connected
    ? 'unavailable'
    : redis.connected && activeWorkers > 0
      ? 'operational'
      : 'degraded';

  return {
    engine: {
      status: engineStatus,
      available: engineAvailable,
      database,
      redis,
      activeWorkers,
      queueAvailable: queue.available,
    },
    workspace: {
      activeMonitors,
      scheduledChecks24h: stats.totalScheduledChecks,
      successfulChecks24h: stats.successfulChecks,
      failedChecks24h: stats.failedChecks,
      infrastructureFailures24h: stats.infrastructureFailures,
      avgQueueDelayMs: stats.avgQueueDelayMs !== null ? Math.round(stats.avgQueueDelayMs) : null,
      avgWorkerDurationMs:
        stats.avgWorkerDurationMs !== null ? Math.round(stats.avgWorkerDurationMs) : null,
      monitoringCoveragePercent: coveragePercent,
    },
    // Note: Global queue internals are intentionally withheld from workspace-scoped users.
    windowHours: 24,
  };
}

async function activity(workspaceId: Types.ObjectId, since: Date, monitorId?: Types.ObjectId) {
  const filter = {
    workspaceId,
    checkedAt: { $gte: since },
    isInfrastructureFailure: false,
    ...(monitorId ? { monitorId } : {}),
  };
  const [checks, changes, actions, incidents] = await Promise.all([
    MonitoringLogModel.find(filter)
      .select('monitorId checkedAt source success degraded')
      .sort({ checkedAt: -1 })
      .limit(12)
      .lean(),
    MonitoringLogModel.find({ ...filter, changedTo: { $exists: true } })
      .select('monitorId checkedAt source previousStatus changedTo')
      .sort({ checkedAt: -1 })
      .limit(25)
      .lean(),
    AuditLogModel.find({
      workspaceId,
      resourceType: 'monitor',
      timestamp: { $gte: since },
      ...(monitorId ? { resourceId: monitorId } : {}),
    })
      .select('resourceId action timestamp')
      .sort({ timestamp: -1 })
      .limit(20)
      .lean(),
    AuditLogModel.find({
      workspaceId,
      resourceType: 'incident',
      timestamp: { $gte: since },
      'metadata.monitorId': monitorId ? String(monitorId) : { $exists: true },
    })
      .select('action metadata timestamp')
      .sort({ timestamp: -1 })
      .limit(15)
      .lean(),
  ]);
  const rows = [
    ...incidents.map((a) => ({
      id: String(a._id),
      monitorId: String(a.metadata.monitorId),
      at: a.timestamp,
      type: 'Incident',
      status: String(a.metadata.incidentNumber) + ' ' + a.action.split('.')[1],
    })),
    ...changes.map((c) => ({
      id: 'change' + c._id,
      monitorId: String(c.monitorId),
      at: c.checkedAt,
      type: 'Status',
      source: c.source,
      status: c.changedTo,
      previous: c.previousStatus,
    })),
    ...actions
      .filter((a) => a.resourceId)
      .map((a) => ({
        id: String(a._id),
        monitorId: String(a.resourceId),
        at: a.timestamp,
        type: 'Configuration',
        status: a.action.split('.')[1],
      })),
    ...checks.map((c) => ({
      id: String(c._id),
      monitorId: String(c.monitorId),
      at: c.checkedAt,
      type: 'Check',
      source: c.source,
      status: !c.success ? 'failed' : c.degraded ? 'degraded' : 'passed',
    })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  const monitors = await MonitorModel.find({
    workspaceId,
    _id: { $in: rows.map((r) => r.monitorId) },
  })
    .select('name')
    .lean();
  const names = new Map(monitors.map((m) => [String(m._id), m.name]));
  return rows.map((row) => ({ ...row, name: names.get(row.monitorId) ?? 'Removed monitor' }));
}

async function history(workspaceId: Types.ObjectId, since: Date, range: MetricRange) {
  const width = RANGE_MS[range] / 60;
  const [result] = await MonitoringLogModel.collection
    .aggregate<{
      points: { _id: number; avgMs: number; p95: number[]; error: number }[];
      codes: { _id: number; count: number }[];
    }>([
      {
        $match: {
          workspaceId,
          source: 'scheduled',
          isInfrastructureFailure: false,
          checkedAt: { $gte: since, $lte: new Date() },
        },
      },
      {
        $facet: {
          points: [
            {
              $group: {
                _id: { $floor: { $divide: [{ $toLong: '$checkedAt' }, width] } },
                avgMs: { $avg: '$responseTimeMs' },
                p95: {
                  $percentile: { input: '$responseTimeMs', p: [0.95], method: 'approximate' },
                },
                error: { $avg: { $cond: ['$success', 0, 100] } },
              },
            },
            { $sort: { _id: 1 } },
            { $limit: 61 },
          ],
          codes: [
            { $match: { statusCode: { $gte: 100 } } },
            { $group: { _id: { $floor: { $divide: ['$statusCode', 100] } }, count: { $sum: 1 } } },
            { $sort: { _id: 1 } },
          ],
        },
      },
    ])
    .toArray();
  return {
    points: result.points.map((p) => ({
      at: p._id * width,
      avgMs: Math.round(p.avgMs),
      p95Ms: Math.round(p.p95[0]),
      error: p.error,
    })),
    codes: result.codes.map((c) => ({
      code: c._id + 'xx',
      count: c.count,
      tone: c._id >= 5 ? 'danger' : c._id === 4 ? 'warning' : c._id === 2 ? 'success' : 'neutral',
    })),
  };
}

export async function getWorkspaceMonitoringSummary(
  workspaceId: Types.ObjectId,
  range: MetricRange,
) {
  const since = new Date(Date.now() - RANGE_MS[range]);
  const [monitorCounts, logsAgg, series, recent] = await Promise.all([
    MonitorModel.aggregate<{ _id: string; count: number }>([
      { $match: { workspaceId, deletedAt: null } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    MonitoringLogModel.aggregate<{
      totalValidChecks: number;
      successfulChecks: number;
      failedChecks: number;
      avgResponseTimeMs: number | null;
      lastSuccessfulCheckAt: Date | null;
      lastCheckAt: Date | null;
    }>([
      {
        $match: {
          workspaceId,
          source: 'scheduled',
          isInfrastructureFailure: false,
          checkedAt: { $gte: since },
        },
      },
      {
        $group: {
          _id: null,
          totalValidChecks: { $sum: 1 },
          successfulChecks: { $sum: { $cond: ['$success', 1, 0] } },
          failedChecks: { $sum: { $cond: ['$success', 0, 1] } },
          avgResponseTimeMs: { $avg: '$responseTimeMs' },
          lastSuccessfulCheckAt: {
            $max: { $cond: ['$success', '$checkedAt', null] },
          },
          lastCheckAt: { $max: '$checkedAt' },
        },
      },
    ]),
    history(workspaceId, since, range),
    activity(workspaceId, since),
  ]);

  const statusDistribution = {
    operational: 0,
    degraded: 0,
    down: 0,
    pending: 0,
    paused: 0,
  };
  let totalMonitors = 0;
  for (const row of monitorCounts) {
    totalMonitors += row.count;
    if (row._id in statusDistribution) {
      statusDistribution[row._id as keyof typeof statusDistribution] = row.count;
    }
  }

  const agg = logsAgg[0];
  const totalScheduled = agg?.totalValidChecks ?? 0;
  const successfulScheduled = agg?.successfulChecks ?? 0;
  const failedScheduled = agg?.failedChecks ?? 0;

  const uptimePercent =
    totalScheduled > 0 ? Math.round((successfulScheduled / totalScheduled) * 10_000) / 100 : null;

  const errorRatePercent =
    totalScheduled > 0 ? Math.round((failedScheduled / totalScheduled) * 10_000) / 100 : null;

  return {
    workspaceId: String(workspaceId),
    range,
    totalMonitors,
    series,
    activity: recent,
    statusDistribution,
    scheduled: {
      totalChecks: totalScheduled,
      successfulChecks: successfulScheduled,
      failedChecks: failedScheduled,
      uptimePercent,
      errorRatePercent,
      avgResponseTimeMs:
        agg?.avgResponseTimeMs !== null && agg?.avgResponseTimeMs !== undefined
          ? Math.round(agg.avgResponseTimeMs)
          : null,
      lastSuccessfulCheckAt: agg?.lastSuccessfulCheckAt
        ? new Date(agg.lastSuccessfulCheckAt).toISOString()
        : null,
      lastCheckAt: agg?.lastCheckAt ? new Date(agg.lastCheckAt).toISOString() : null,
    },
  };
}

export async function getMonitorMetrics(
  monitorId: Types.ObjectId,
  workspaceId: Types.ObjectId,
  range: MetricRange,
) {
  const monitor = await MonitorModel.findOne({
    _id: monitorId,
    workspaceId,
    deletedAt: null,
  }).lean();

  if (!monitor) {
    return null;
  }

  const since = new Date(Date.now() - RANGE_MS[range]);
  const [aggResult, latestScheduled] = await Promise.all([
    MonitoringLogModel.aggregate<{
      totalScheduledChecks: number;
      successfulScheduledChecks: number;
      failedScheduledChecks: number;
      avgResponseTimeMs: number | null;
    }>([
      {
        $match: {
          monitorId,
          workspaceId,
          source: 'scheduled',
          isInfrastructureFailure: false,
          checkedAt: { $gte: since },
        },
      },
      {
        $group: {
          _id: null,
          totalScheduledChecks: { $sum: 1 },
          successfulScheduledChecks: { $sum: { $cond: ['$success', 1, 0] } },
          failedScheduledChecks: { $sum: { $cond: ['$success', 0, 1] } },
          avgResponseTimeMs: { $avg: '$responseTimeMs' },
        },
      },
    ]),
    MonitoringLogModel.findOne({
      monitorId,
      workspaceId,
      source: 'scheduled',
    })
      .sort({ checkedAt: -1 })
      .lean(),
  ]);

  const agg = aggResult[0];
  const totalScheduledChecks = agg?.totalScheduledChecks ?? 0;
  const successfulScheduledChecks = agg?.successfulScheduledChecks ?? 0;
  const failedScheduledChecks = agg?.failedScheduledChecks ?? 0;

  const uptimePercent =
    totalScheduledChecks > 0
      ? Math.round((successfulScheduledChecks / totalScheduledChecks) * 10_000) / 100
      : null;

  const windowStart = Math.max(since.getTime(), new Date(monitor.createdAt).getTime());
  const elapsedSeconds = Math.max(0, (Date.now() - windowStart) / 1000);
  const expectedChecks =
    monitor.scheduleEnabled && monitor.isActive && monitor.status !== 'paused'
      ? Math.floor(elapsedSeconds / Math.max(1, monitor.intervalSeconds))
      : 0;
  const coveragePercent =
    expectedChecks > 0
      ? Math.min(100, Math.round((totalScheduledChecks / expectedChecks) * 10_000) / 100)
      : null;

  return {
    activity: await activity(workspaceId, since, monitorId),
    monitorId: String(monitor._id),
    range,
    totalScheduledChecks,
    successfulScheduledChecks,
    failedScheduledChecks,
    latestResponseTimeMs: monitor.lastResponseTimeMs ?? null,
    avgResponseTimeMs:
      agg?.avgResponseTimeMs !== null && agg?.avgResponseTimeMs !== undefined
        ? Math.round(agg.avgResponseTimeMs)
        : null,
    observedUptimePercent: uptimePercent,
    monitoringCoveragePercent: coveragePercent,
    lastSuccessfulCheckAt: monitor.lastSuccessfulCheckAt
      ? new Date(monitor.lastSuccessfulCheckAt).toISOString()
      : null,
    nextEstimatedCheckAt: monitor.nextEstimatedCheckAt
      ? new Date(monitor.nextEstimatedCheckAt).toISOString()
      : null,
    nextCheckIsEstimate: true,
    consecutiveFailures: monitor.consecutiveFailures ?? 0,
    consecutiveSuccesses: monitor.consecutiveSuccesses ?? 0,
    consecutiveFailureThreshold: monitor.consecutiveFailureThreshold ?? 3,
    consecutiveRecoveryThreshold: monitor.consecutiveRecoveryThreshold ?? 2,
    latestScheduledCheck: latestScheduled
      ? {
          id: String(latestScheduled._id),
          executionId: latestScheduled.executionId,
          checkedAt: new Date(latestScheduled.checkedAt).toISOString(),
          scheduledAt: latestScheduled.scheduledAt
            ? new Date(latestScheduled.scheduledAt).toISOString()
            : null,
          statusCode: latestScheduled.statusCode,
          responseTimeMs: latestScheduled.responseTimeMs,
          success: latestScheduled.success,
          degraded: Boolean(latestScheduled.degraded),
          errorType: latestScheduled.errorType,
          errorMessage: latestScheduled.errorMessage,
          queueDelayMs: latestScheduled.queueDelayMs ?? null,
          workerProcessingDurationMs: latestScheduled.workerProcessingDurationMs ?? null,
        }
      : null,
  };
}

export async function getUptime24h(workspaceId: Types.ObjectId, items: { _id: Types.ObjectId }[]) {
  const rates = await MonitoringLogModel.aggregate<{ _id: Types.ObjectId; rate: number }>([
    {
      $match: {
        workspaceId,
        monitorId: { $in: items.map((m) => m._id) },
        source: 'scheduled',
        isInfrastructureFailure: false,
        checkedAt: { $gte: new Date(Date.now() - 86400000) },
      },
    },
    { $group: { _id: '$monitorId', rate: { $avg: { $cond: ['$success', 100, 0] } } } },
  ]);
  return new Map(rates.map((r) => [String(r._id), r.rate]));
}
