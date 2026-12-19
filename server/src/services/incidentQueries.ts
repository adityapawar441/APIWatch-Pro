import { Types, type FilterQuery } from 'mongoose';
import { z } from 'zod';
import {
  IncidentModel,
  MonitorModel,
  MonitoringLogModel,
  UserModel,
  WorkspaceMemberModel,
  type IIncident,
} from '../models/index.js';
import {
  TimelineArchive,
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  INCIDENT_TYPES,
} from '../models/Incident.js';
import { active, getDoc, serialize } from './incidentService.js';
import { AppError } from '../utilities/appError.js';

type Id = Types.ObjectId;
export const oid = z.string().regex(/^[0-9a-f]{24}$/i);
const date = z.iso.datetime({ offset: true }).transform((v) => new Date(v));
export const filters = z
  .object({
    workspaceId: oid.optional(),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    status: z.enum([...INCIDENT_STATUSES, 'active']).optional(),
    severity: z.enum(INCIDENT_SEVERITIES).optional(),
    incidentType: z.enum(INCIDENT_TYPES).optional(),
    monitorId: oid.optional(),
    assignedTo: oid.optional(),
    source: z.enum(['automatic', 'manual']).optional(),
    from: date.optional(),
    to: date.optional(),
    resolvedFrom: date.optional(),
    resolvedTo: date.optional(),
    search: z.string().trim().max(100).optional(),
    sort: z.enum(['newest', 'oldest', 'severity', 'updated']).default('newest'),
  })
  .strict();
export type Filters = z.infer<typeof filters>;
function match(workspaceId: Id, f: Filters) {
  const q: FilterQuery<IIncident> = { workspaceId };
  if (f.status) q.status = f.status === 'active' ? { $in: active } : f.status;
  for (const k of ['source', 'incidentType', 'severity'] as const) if (f[k]) q[k] = f[k];
  if (f.monitorId) q.monitorId = new Types.ObjectId(f.monitorId);
  if (f.assignedTo) q.assignedTo = new Types.ObjectId(f.assignedTo);
  function span(from?: Date, to?: Date) {
    if (from && to && from >= to) throw new AppError('Invalid date range', 400);
    return { ...(from && { $gte: from }), ...(to && { $lt: to }) };
  }
  if (f.from || f.to) q.createdAt = span(f.from, f.to);
  if (f.resolvedFrom || f.resolvedTo) q.resolvedAt = span(f.resolvedFrom, f.resolvedTo);
  if (f.search) {
    const regex = new RegExp(f.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    q.$or = [{ incidentNumber: regex }, { title: regex }];
  }
  return q;
}
export async function options(workspaceId: Id) {
  const [monitors, members] = await Promise.all([
    MonitorModel.find({ workspaceId, deletedAt: null }).select('name').sort({ name: 1 }).lean(),
    WorkspaceMemberModel.find({ workspaceId, role: { $ne: 'viewer' } })
      .select('userId')
      .lean(),
  ]);
  const users = await UserModel.find({
    _id: { $in: members.map((m) => m.userId) },
    accountStatus: 'active',
  })
    .select('name')
    .lean();
  const choice = (r: { _id: Id; name: string }) => ({ id: String(r._id), name: r.name });
  return { monitors: monitors.map(choice), responders: users.map(choice) };
}
export async function listIncidents(workspaceId: Id, f: Filters) {
  const q = match(workspaceId, f);
  const sort: Record<string, 1 | -1> =
    f.sort === 'severity'
      ? { rank: 1, startedAt: -1 }
      : f.sort === 'updated'
        ? { updatedAt: -1 }
        : { startedAt: f.sort === 'oldest' ? 1 : -1 };
  const [rows, total, openCount] = await Promise.all([
    IncidentModel.aggregate([
      { $match: q },
      ...(f.sort === 'severity'
        ? [{ $addFields: { rank: { $indexOfArray: [INCIDENT_SEVERITIES, '$severity'] } } }]
        : []),
      { $sort: { ...sort, _id: -1 } },
      { $skip: (f.page - 1) * f.limit },
      { $limit: f.limit },
      {
        $project: {
          timeline: { $slice: [{ $ifNull: ['$timeline', []] }, -5] },
          ...Object.fromEntries(
            [
              'resolutionSummary',
              'rootCause',
              'correctiveActions',
              'preventiveActions',
              'followUp',
              'investigation',
            ].map((field) => [field, 1]),
          ),
          workspaceId: 1,
          monitorId: 1,
          incidentNumber: 1,
          title: 1,
          description: 1,
          incidentType: 1,
          severity: 1,
          source: 1,
          status: 1,
          assignedTo: 1,
          startedAt: 1,
          detectedAt: 1,
          resolvedAt: 1,
          recoveredAt: 1,
          acknowledgedAt: 1,
          closedAt: 1,
          durationMs: 1,
          failureReason: 1,
          createdAt: 1,
          updatedAt: 1,
          isDemo: 1,
          __v: 1,
        },
      },
    ]),
    IncidentModel.countDocuments(q),
    IncidentModel.countDocuments({ workspaceId, status: { $in: active } }),
  ]);
  const monitors = await MonitorModel.find({
    workspaceId,
    _id: { $in: rows.map((r) => r.monitorId) },
  })
    .select('name')
    .lean();
  const names = new Map(monitors.map((m) => [String(m._id), m.name]));
  return {
    items: rows.map((r) => ({
      ...serialize(IncidentModel.hydrate(r)),
      monitorName: names.get(String(r.monitorId)) ?? 'Removed monitor',
    })),
    openCount,
    pagination: {
      page: f.page,
      limit: f.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / f.limit)),
    },
  };
}

export async function detail(workspaceId: Id, id: Id) {
  const doc = await getDoc(workspaceId, id);
  const row = serialize(doc);
  const scope = { workspaceId, monitorId: doc.monitorId };
  const query = {
    ...scope,
    source: 'scheduled',
    isInfrastructureFailure: false,
    isDemo: doc.isDemo,
    checkedAt: {
      $gte: new Date(+doc.startedAt - 600000),
      $lte: new Date(Math.min(Date.now(), +(doc.resolvedAt ?? new Date()) + 600000)),
    },
  };
  const fields = 'checkedAt statusCode errorType responseTimeMs success';
  const [monitor, first, last, related, archived] = await Promise.all([
    MonitorModel.findOne({ workspaceId, _id: doc.monitorId }).select('name').lean(),
    MonitoringLogModel.find(query).select(fields).sort({ checkedAt: 1 }).limit(80).lean(),
    MonitoringLogModel.find(query).select(fields).sort({ checkedAt: -1 }).limit(80).lean(),
    IncidentModel.find({
      ...scope,
      _id: { $ne: id },
      startedAt: { $lte: doc.resolvedAt ?? new Date() },
      $or: [{ resolvedAt: null }, { resolvedAt: { $gte: doc.startedAt } }],
    })
      .select('incidentNumber title status')
      .limit(10)
      .lean(),
    TimelineArchive.find({ workspaceId, incidentId: id })
      .sort({ 'entry.timestamp': -1 })
      .limit(300)
      .lean(),
  ]);
  const logs = Array.from(
    new Map([...first, ...last].map((l) => [String(l._id), l])).values(),
  ).sort((a, b) => +a.checkedAt - +b.checkedAt);
  const timeline = [
    ...archived.reverse().map((a) => ({
      ...a.entry,
      workspaceId,
      incidentId: id,
      actorType: a.entry.actorId ? 'user' : 'system',
    })),
    ...row.timeline,
  ];
  return {
    ...row,
    timeline: Array.from(new Map(timeline.map((t) => [String(t._id), t])).values()),
    monitorName: monitor?.name ?? 'Removed monitor',
    logs,
    related,
  };
}
export function mergeDowntime(
  rows: { monitorId: Id | string; startedAt: Date; recoveredAt: Date }[],
) {
  const ends = new Map<string, number>();
  let sum = 0;
  for (const row of [...rows].sort((a, b) => +a.startedAt - +b.startedAt)) {
    const key = String(row.monitorId),
      end = ends.get(key) ?? 0;
    sum += Math.max(0, +row.recoveredAt - Math.max(end, +row.startedAt));
    ends.set(key, Math.max(end, +row.recoveredAt));
  }
  return rows.length ? sum : null;
}
export async function analytics(workspaceId: Id, f: Filters) {
  const q = match(workspaceId, f);
  const group = (field: string) => [
    { $group: { _id: '$' + field, count: { $sum: 1 } } },
    { $sort: { count: -1 as const } },
  ];
  const duration = (end: string, start: string) => ({
    $cond: [
      {
        $and: [
          { $ne: [{ $ifNull: [end, null] }, null] },
          { $ne: [{ $ifNull: [start, null] }, null] },
          { $gte: [end, start] },
        ],
      },
      { $subtract: [end, start] },
      null,
    ],
  });
  const count = (condition: object) => ({ $sum: { $cond: [condition, 1, 0] } });
  const isActive = { $in: ['$status', active] };
  const [r] = await IncidentModel.aggregate([
    { $match: q },
    {
      $set: {
        ack: duration('$acknowledgedAt', '$detectedAt'),
        recovery: {
          $cond: [
            { $in: ['$status', ['resolved', 'closed']] },
            duration('$recoveredAt', '$startedAt'),
            null,
          ],
        },
        detection: {
          $cond: [
            {
              $and: [
                { $eq: ['$source', 'automatic'] },
                { $ne: [{ $ifNull: ['$triggeringMonitoringLogId', null] }, null] },
              ],
            },
            duration('$detectedAt', '$startedAt'),
            null,
          ],
        },
        duration: duration('$resolvedAt', '$startedAt'),
      },
    },
    {
      $facet: {
        totals: [
          {
            $group: {
              _id: null,
              total: { $sum: 1 },
              active: count(isActive),
              critical: count({ $and: [isActive, { $eq: ['$severity', 'critical'] }] }),
              resolved: count({ $eq: ['$status', 'resolved'] }),
              closed: count({ $eq: ['$status', 'closed'] }),
              ...Object.fromEntries(
                ['ack', 'recovery', 'detection', 'duration'].flatMap((k) => [
                  [k, { $avg: '$' + k }],
                  [k + 'Samples', count({ $ne: ['$' + k, null] })],
                ]),
              ),
            },
          },
        ],
        severity: group('severity'),
        activeSeverity: [{ $match: { status: { $in: active } } }, ...group('severity')],
        types: group('incidentType'),
        monitors: group('monitorId'),
        frequency: [
          {
            $group: {
              _id: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d' } },
              count: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
        ],
        trend: [
          { $match: { recovery: { $ne: null } } },
          {
            $group: {
              _id: { $dateToString: { date: '$recoveredAt', format: '%Y-%m-%d' } },
              mttr: { $avg: '$recovery' },
              count: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
        ],
        recoveries: [
          { $match: { recovery: { $ne: null } } },
          { $sort: { recoveredAt: -1 } },
          { $limit: 60 },
          { $project: { incidentNumber: 1, recovery: 1 } },
        ],
        recurrence: [
          { $group: { _id: { monitor: '$monitorId', type: '$incidentType' }, n: { $sum: 1 } } },
          { $group: { _id: null, count: { $sum: { $subtract: ['$n', 1] } } } },
        ],
        downtime: [
          { $match: { estimatedDowntimeMs: { $ne: null }, recovery: { $ne: null } } },
          { $project: { monitorId: 1, startedAt: 1, recoveredAt: 1 } },
        ],
        recent: [
          { $match: { resolvedAt: { $ne: null } } },
          { $sort: { resolvedAt: -1 } },
          { $limit: 5 },
          { $project: { incidentNumber: 1, title: 1, resolvedAt: 1 } },
        ],
      },
    },
  ]);
  const totals = r.totals[0] ?? {
    total: 0,
    active: 0,
    critical: 0,
    resolved: 0,
    closed: 0,
    ack: null,
    recovery: null,
    detection: null,
    duration: null,
    ackSamples: 0,
    recoverySamples: 0,
    detectionSamples: 0,
    durationSamples: 0,
  };
  return {
    ...totals,
    recurrence: r.recurrence[0]?.count ?? 0,
    downtime: mergeDowntime(r.downtime),
    downtimeSamples: r.downtime.length,
    severity: r.severity,
    activeSeverity: r.activeSeverity,
    types: r.types,
    monitors: r.monitors,
    frequency: r.frequency,
    trend: r.trend,
    recoveries: r.recoveries.reverse(),
    recent: r.recent,
  };
}
