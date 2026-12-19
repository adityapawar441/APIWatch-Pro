import { createHash } from 'node:crypto';
import { getSharedRedisClient } from '../configuration/redis.js';
import { Maintenance } from '../models/Maintenance.js';
import { MonitorModel, MonitoringLogModel, type IStatusPage } from '../models/index.js';
import type { Types } from 'mongoose';
const day = 86400000;
export function overall(states: string[], maintenance: boolean) {
  const down = states.filter((s) => s === 'down').length;
  return down
    ? down === states.length
      ? 'Major outage'
      : 'Partial outage'
    : maintenance
      ? 'Scheduled maintenance'
      : states.includes('degraded')
        ? 'Degraded performance'
        : !states.length || states.some((s) => s !== 'operational')
          ? 'Insufficient monitoring data'
          : 'All systems operational';
}
export function state(start: Date, end: Date, now = Date.now()) {
  return now >= +end ? 'Completed' : now >= +start ? 'In progress' : 'Scheduled';
}
type Page = IStatusPage & { _id: Types.ObjectId };
export async function snapshot(p: Page, preview = false) {
  const now = Date.now(),
    today = Math.floor(now / day) * day,
    from = today - (p.historyDays - 1) * day;
  const workspaceId = p.workspaceId;
  const monitors = await MonitorModel.find({
    workspaceId,
    _id: { $in: p.monitorIds },
    deletedAt: null,
    isDemo: { $ne: true },
  })
    .select('status scheduledStatus lastScheduledAt scheduleEnabled isActive intervalSeconds')
    .lean();
  const selected = p.monitorIds.flatMap((id, i) => {
    const m = monitors.find((v) => v._id.equals(id));
    return m && p.publicServiceNames[i]
      ? [
          {
            ...m,
            name: p.publicServiceNames[i],
            group: p.serviceGroups[i],
            health:
              m.isActive &&
              m.status !== 'paused' &&
              m.scheduleEnabled &&
              m.lastScheduledAt &&
              now - +m.lastScheduledAt < 3 * m.intervalSeconds * 1000 &&
              ['down', 'operational', 'degraded'].includes(m.scheduledStatus ?? '')
                ? m.scheduledStatus!
                : 'unknown',
          },
        ]
      : [];
  });
  const name = (id: Types.ObjectId) => selected.find((m) => m._id.equals(id))?.name;
  const maintenance = p.showMaintenance
    ? (
        await Maintenance.find({
          workspaceId,
          pageId: p._id,
          status: { $ne: 'Cancelled' },
          isPublic: true,
          endTime: { $gte: new Date(from) },
        })
          .sort({ startTime: 1 })
          .limit(200)
          .lean()
      ).flatMap((w) => {
        const services = w.affectedMonitorIds.map(name);
        return services.length && services.every(Boolean)
          ? [
              {
                title: w.title,
                description: w.publicDescription,
                impact: w.expectedImpact,
                services,
                start: w.startTime,
                end: w.endTime,
                status: state(w.startTime, w.endTime, now),
              },
            ]
          : [];
      })
    : [];
  const redis = getSharedRedisClient();
  const key =
    'public:v1:' +
    p._id +
    ':' +
    createHash('sha256')
      .update(JSON.stringify([p.updatedAt, p.historyDays, p.updates, selected, maintenance, today]))
      .digest('hex');
  if (!preview && redis?.status === 'ready') {
    const hit = await redis.get(key).catch(() => null);
    if (hit) return JSON.parse(hit) as PublicSnapshot;
  }
  const incidents = [...new Set(p.updates.map((u) => String(u.incidentId)))].flatMap((id) => {
    const updates = p.updates.filter((u) => String(u.incidentId) === id);
    const latest = updates.at(-1)!,
      service = name(latest.monitorId);
    if (!service || (latest.stage === 'Resolved' && (!p.showIncidentHistory || +latest.at < from)))
      return [];
    return [
      {
        service,
        title: latest.title,
        stage: latest.stage,
        startedAt: updates[0].at,
        resolvedAt: latest.stage === 'Resolved' ? latest.at : null,
        timeline: updates.map((u) => ({ at: u.at, stage: u.stage, description: u.description })),
      },
    ];
  });
  const logs =
    p.showUptime && selected.length
      ? await MonitoringLogModel.aggregate<{
          _id: { id: Types.ObjectId; date: Date };
          checks: number;
          success: number;
          seconds: number;
          failed: number;
        }>([
          {
            $match: {
              workspaceId,
              monitorId: { $in: selected.map((m) => m._id) },
              source: 'scheduled',
              isDemo: { $ne: true },
              isInfrastructureFailure: { $ne: true },
              checkedAt: { $gte: new Date(from), $lte: new Date(now) },
            },
          },
          {
            $group: {
              _id: { id: '$monitorId', date: { $dateTrunc: { date: '$checkedAt', unit: 'day' } } },
              checks: { $sum: 1 },
              success: { $sum: { $cond: ['$success', 1, 0] } },
              seconds: { $sum: '$intervalSeconds' },
              failed: { $sum: { $cond: ['$success', 0, '$intervalSeconds'] } },
            },
          },
        ]).option({ maxTimeMS: 10000 })
      : [];
  const services = selected.map((m) => ({
    name: m.name,
    group: m.group,
    status: m.health,
    history: Array.from({ length: p.showUptime ? p.historyDays : 0 }, (_, i) => {
      const start = from + i * day,
        end = start + day;
      const log = logs.find((l) => l._id.id.equals(m._id) && +l._id.date === start);
      return {
        date: new Date(start).toISOString().slice(0, 10),
        checks: log?.checks ?? 0,
        uptime: log ? Number(((100 * log.success) / log.checks).toFixed(2)) : null,
        coverage: log?.seconds
          ? Math.min(
              100,
              Math.round((100000 * log.seconds) / Math.max(1, Math.min(day, now - start))),
            )
          : null,
        downtime: log?.seconds ? Math.min(log.failed, 86400) : null,
        maintenance: maintenance.some(
          (w) => w.services.includes(m.name) && +w.start < end && +w.end > start && +w.start <= now,
        ),
        incidents: incidents
          .filter(
            (u) =>
              u.service === m.name &&
              +u.startedAt < end &&
              (!u.resolvedAt || +u.resolvedAt > start),
          )
          .map((u) => u.title),
      };
    }),
  }));
  const result = {
    name: p.name,
    organizationName: p.organizationName,
    description: p.description,
    primaryColor: p.primaryColor,
    theme: p.theme,
    logoUrl: p.logoUrl,
    services,
    incidents,
    maintenance,
    updatedAt: new Date(now),
    overallStatus: overall(
      [
        ...services.map((s) =>
          s.status === 'operational' &&
          incidents.some((i) => i.service === s.name && i.stage !== 'Resolved')
            ? 'degraded'
            : s.status,
        ),
        ...(selected.length < p.monitorIds.length ? ['unknown'] : []),
      ],
      maintenance.some((w) => w.status === 'In progress'),
    ),
  };
  if (!preview && redis?.status === 'ready')
    await redis.set(key, JSON.stringify(result), 'EX', 20).catch(() => null);
  return result;
}
type PublicSnapshot = {
  name: string;
  organizationName: string;
  description: string;
  primaryColor: string;
  theme: string;
  logoUrl: string;
  services: { name: string; group: string; status: string; history: unknown[] }[];
  incidents: unknown[];
  maintenance: unknown[];
  updatedAt: Date;
  overallStatus: string;
};
