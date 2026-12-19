import type { FilterQuery, Types } from 'mongoose';
import {
  AlertRuleModel,
  AuditLogModel,
  IncidentModel,
  NotificationModel,
  WorkspaceMemberModel,
  type IIncident,
  type IncidentSeverity,
  type IncidentStatus,
} from '../models/index.js';
import { emitWorkspaceEvent } from '../sockets/socketServer.js';
import { AppError } from '../utilities/appError.js';

export interface IncidentDTO {
  id: string;
  workspaceId: string;
  monitorId: string;
  monitorName: string;
  title: string;
  description: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  failureReason: string;
  startedAt: string;
  resolvedAt: string | null;
  assignedTo: string | null;
  durationMs: number | null;
  timeline: Array<{
    status: IncidentStatus;
    message: string;
    actorId: string | null;
    timestamp: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

function serializeIncident(
  doc: IIncident & {
    _id: Types.ObjectId;
    monitorId: Types.ObjectId | { _id: Types.ObjectId; name: string };
  },
): IncidentDTO {
  const monitorObj =
    typeof doc.monitorId === 'object' && doc.monitorId !== null && 'name' in doc.monitorId
      ? doc.monitorId
      : null;

  return {
    id: String(doc._id),
    workspaceId: String(doc.workspaceId),
    monitorId: monitorObj ? String(monitorObj._id) : String(doc.monitorId),
    monitorName: monitorObj?.name ?? 'API Monitor',
    title: doc.title,
    description: doc.description,
    severity: doc.severity,
    status: doc.status,
    failureReason: doc.failureReason,
    startedAt: new Date(doc.startedAt).toISOString(),
    resolvedAt: doc.resolvedAt ? new Date(doc.resolvedAt).toISOString() : null,
    assignedTo: doc.assignedTo ? String(doc.assignedTo) : null,
    durationMs: doc.durationMs ?? null,
    timeline: (doc.timeline ?? []).map((t) => ({
      status: t.status,
      message: t.message,
      actorId: t.actorId ? String(t.actorId) : null,
      timestamp: new Date(t.timestamp).toISOString(),
    })),
    createdAt: new Date(doc.createdAt).toISOString(),
    updatedAt: new Date(doc.updatedAt).toISOString(),
  };
}

/**
 * Automatically creates an incident and in-app notifications when a scheduled monitor
 * transitions into `down` state. Deduplicates against any existing unresolved incident.
 */
export async function handleMonitorOutageTransition(params: {
  workspaceId: Types.ObjectId;
  monitorId: Types.ObjectId;
  monitorName: string;
  failureReason: string;
}): Promise<IncidentDTO | null> {
  const existing = await IncidentModel.findOne({
    workspaceId: params.workspaceId,
    monitorId: params.monitorId,
    status: { $ne: 'resolved' },
  }).lean();

  if (existing) {
    return null;
  }

  const now = new Date();
  const incident = await IncidentModel.create({
    workspaceId: params.workspaceId,
    monitorId: params.monitorId,
    title: `${params.monitorName} is down`,
    description: `Automated detection opened this incident after confirmed consecutive failures.`,
    severity: 'critical',
    status: 'open',
    failureReason: params.failureReason || 'Consecutive health checks failed',
    startedAt: now,
    timeline: [
      {
        status: 'open',
        message: `Incident opened automatically: ${params.failureReason || 'Check failure threshold reached'}.`,
        actorId: null,
        timestamp: now,
      },
    ],
  });

  // Evaluate enabled alert rules matching this monitor/workspace.
  const matchingRules = await AlertRuleModel.find({
    workspaceId: params.workspaceId,
    enabled: true,
    condition: { $in: ['status_down', 'consecutive_failures_gte'] },
    $or: [{ monitorId: params.monitorId }, { monitorId: null }],
  }).lean();

  if (matchingRules.length > 0 || true) {
    const members = await WorkspaceMemberModel.find({ workspaceId: params.workspaceId })
      .select('userId')
      .lean();

    if (members.length > 0) {
      await NotificationModel.insertMany(
        members.map((m) => ({
          workspaceId: params.workspaceId,
          userId: m.userId,
          incidentId: incident._id,
          title: `Outage: ${params.monitorName}`,
          message: params.failureReason || 'Endpoint failed consecutive health checks.',
          type: 'incident_opened',
          deliveryStatus: 'delivered',
        })),
      );
    }
  }

  const dto = serializeIncident({
    ...incident.toObject(),
    monitorId: { _id: params.monitorId, name: params.monitorName },
  });

  emitWorkspaceEvent(String(params.workspaceId), 'incident:created', dto);
  emitWorkspaceEvent(String(params.workspaceId), 'notification:new', {
    title: `Outage: ${params.monitorName}`,
    incidentId: dto.id,
  });

  return dto;
}

/**
 * Automatically resolves any open incident when a scheduled monitor recovers.
 */
export async function handleMonitorRecoveryTransition(params: {
  workspaceId: Types.ObjectId;
  monitorId: Types.ObjectId;
  monitorName: string;
}): Promise<void> {
  const openIncidents = await IncidentModel.find({
    workspaceId: params.workspaceId,
    monitorId: params.monitorId,
    status: { $ne: 'resolved' },
  });

  if (openIncidents.length === 0) {
    return;
  }

  const now = new Date();
  const members = await WorkspaceMemberModel.find({ workspaceId: params.workspaceId })
    .select('userId')
    .lean();

  for (const incident of openIncidents) {
    incident.status = 'resolved';
    incident.resolvedAt = now;
    incident.timeline.push({
      status: 'resolved',
      message: `${params.monitorName} recovered and passed consecutive recovery checks.`,
      actorId: null,
      timestamp: now,
    });
    await incident.save();

    if (members.length > 0) {
      await NotificationModel.insertMany(
        members.map((m) => ({
          workspaceId: params.workspaceId,
          userId: m.userId,
          incidentId: incident._id,
          title: `Recovered: ${params.monitorName}`,
          message: 'Incident resolved automatically after consecutive healthy checks.',
          type: 'incident_resolved',
          deliveryStatus: 'delivered',
        })),
      );
    }

    emitWorkspaceEvent(
      String(params.workspaceId),
      'incident:updated',
      serializeIncident({
        ...incident.toObject(),
        monitorId: { _id: params.monitorId, name: params.monitorName },
      }),
    );
  }
}

export async function listIncidents(
  workspaceId: Types.ObjectId,
  options: { status?: IncidentStatus; severity?: IncidentSeverity; page: number; limit: number },
) {
  const filter: FilterQuery<IIncident> = { workspaceId };
  if (options.status) filter.status = options.status;
  if (options.severity) filter.severity = options.severity;

  const skip = (options.page - 1) * options.limit;
  const [items, total, openCount] = await Promise.all([
    IncidentModel.find(filter)
      .sort({ startedAt: -1 })
      .skip(skip)
      .limit(options.limit)
      .populate<{ monitorId: { _id: Types.ObjectId; name: string } }>('monitorId', 'name')
      .lean(),
    IncidentModel.countDocuments(filter),
    IncidentModel.countDocuments({ workspaceId, status: { $ne: 'resolved' } }),
  ]);

  return {
    items: items.map((item) => serializeIncident(item)),
    openCount,
    pagination: {
      page: options.page,
      limit: options.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / options.limit)),
    },
  };
}

export async function getIncidentById(
  incidentId: Types.ObjectId,
  workspaceId: Types.ObjectId,
): Promise<IncidentDTO> {
  const doc = await IncidentModel.findOne({ _id: incidentId, workspaceId })
    .populate<{ monitorId: { _id: Types.ObjectId; name: string } }>('monitorId', 'name')
    .lean();
  if (!doc) {
    throw new AppError('Incident not found', 404, { code: 'INCIDENT_NOT_FOUND' });
  }
  return serializeIncident(doc);
}

export async function updateIncident(
  incidentId: Types.ObjectId,
  workspaceId: Types.ObjectId,
  actorId: Types.ObjectId,
  patch: {
    status?: IncidentStatus;
    severity?: IncidentSeverity;
    note?: string;
    assignedTo?: string | null;
  },
): Promise<IncidentDTO> {
  const doc = await IncidentModel.findOne({ _id: incidentId, workspaceId });
  if (!doc) {
    throw new AppError('Incident not found', 404, { code: 'INCIDENT_NOT_FOUND' });
  }

  const now = new Date();
  if (patch.severity) doc.severity = patch.severity;
  if (patch.assignedTo !== undefined) {
    doc.assignedTo = patch.assignedTo ? (patch.assignedTo as unknown as Types.ObjectId) : null;
  }

  if (patch.status) {
    doc.status = patch.status;
    if (patch.status === 'resolved' && !doc.resolvedAt) {
      doc.resolvedAt = now;
    } else if (patch.status !== 'resolved') {
      doc.resolvedAt = null;
    }
  }

  if (patch.note?.trim() || patch.status) {
    doc.timeline.push({
      status: doc.status,
      message: patch.note?.trim() || `Incident status updated to ${doc.status}.`,
      actorId,
      timestamp: now,
    });
  }

  await doc.save();

  await AuditLogModel.create({
    workspaceId,
    performedBy: actorId,
    action: 'incident.updated',
    resourceType: 'incident',
    resourceId: doc._id,
    metadata: { status: doc.status, severity: doc.severity },
  });

  const populated = await getIncidentById(doc._id, workspaceId);
  emitWorkspaceEvent(String(workspaceId), 'incident:updated', populated);
  return populated;
}
