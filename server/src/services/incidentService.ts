import { onIncident, isolate } from './alertEngine.js';
import { Types, type HydratedDocument } from 'mongoose';
import {
  AuditLogModel,
  IncidentModel,
  MonitorModel,
  UserModel,
  WorkspaceMemberModel,
  type IIncident,
} from '../models/index.js';
import {
  transitions,
  type IncidentEvent,
  type IncidentStatus,
  type IncidentSeverity,
} from '../types/incidents.js';
import { publish } from '../sockets/bridge.js';
import { AppError } from '../utilities/appError.js';

export type IncidentDoc = HydratedDocument<IIncident>;
type Id = Types.ObjectId;
export const active = ['open', 'acknowledged', 'investigating', 'monitoring'];
export const duplicate = (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === 11000;
export function append(
  doc: IncidentDoc,
  event: string,
  message: string,
  actorId: Id | null,
  previousStatus?: IncidentStatus,
) {
  doc.timeline.push({
    event,
    message,
    status: doc.status,
    actorId,
    previousStatus,
    timestamp: new Date(),
  });
}
export async function persist(
  doc: IncidentDoc,
  actor: Id | null,
  actions: string[],
  events: IncidentEvent[],
) {
  try {
    await doc.save();
  } catch (error) {
    if (error instanceof Error && error.name === 'VersionError')
      throw new AppError('Incident changed. Refresh and try again.', 409);
    throw error;
  }
  const { workspaceId, monitorId, severity, status, incidentNumber } = doc;
  await Promise.all(
    actions.map((action) =>
      AuditLogModel.create({
        workspaceId,
        performedBy: actor,
        action: 'incident.' + action,
        resourceType: 'incident',
        resourceId: doc._id,
        metadata: {
          monitorId: String(monitorId),
          incidentNumber,
          actorType: actor ? 'user' : 'system',
          severity,
          status,
          assignedTo: doc.assignedTo ? String(doc.assignedTo) : null,
        },
      }),
    ),
  );
  for (const type of new Set(events))
    publish({
      type,
      incidentId: String(doc._id),
      workspaceId: String(workspaceId),
      monitorId: String(monitorId),
      version: doc.__v ?? 0,
      severity,
      status,
    });
  if (events.some((e) => e !== 'incident:updated')) await isolate(() => onIncident(doc, events));
}
export function serialize(doc: IncidentDoc) {
  const { requestKey: _key, correlationKey: _correlation, ...item } = doc.toObject();
  return {
    ...item,
    id: String(doc._id),
    affectedMonitorIds: [String(doc.monitorId)],
    version: doc.__v ?? 0,
    incidentNumber: doc.incidentNumber ?? 'INC-' + String(doc._id).slice(-8).toUpperCase(),
    timeline: item.timeline.map((t) => ({
      ...t,
      incidentId: doc._id,
      workspaceId: doc.workspaceId,
      actorType: t.actorId ? 'user' : 'system',
    })),
  };
}
export async function getDoc(workspaceId: Id, id: Id) {
  const doc = await IncidentModel.findOne({ _id: id, workspaceId });
  if (!doc) throw new AppError('Incident not found', 404);
  return doc;
}
export async function createManual(
  workspaceId: Id,
  actor: Id,
  data: {
    monitorId: string;
    title: string;
    description?: string;
    severity: IncidentSeverity;
    requestId?: string;
  },
) {
  const monitor = await MonitorModel.findOne({ _id: data.monitorId, workspaceId, deletedAt: null })
    .select('name isDemo')
    .lean();
  if (!monitor) throw new AppError('Monitor not found', 404);
  const requestKey = data.requestId ? String(actor) + ':' + data.requestId : undefined;
  const doc = new IncidentModel({
    workspaceId,
    monitorId: monitor._id,
    isDemo: monitor.isDemo,
    source: 'manual',
    incidentType: 'manual',
    requestKey,
    createdBy: actor,
    title: data.title,
    description: data.description,
    severity: data.severity,
    detectedAt: new Date(),
    failureReason: 'Manually reported',
  });
  append(doc, 'created', 'Manually reported', actor);
  try {
    await persist(doc, actor, ['created'], ['incident:created']);
  } catch (error) {
    if (!requestKey || !duplicate(error)) throw error;
    const prior = await IncidentModel.findOne({ workspaceId, requestKey });
    if (
      !prior ||
      String(prior.monitorId) !== data.monitorId ||
      prior.title !== data.title ||
      prior.description !== (data.description ?? '')
    )
      throw new AppError('Creation key already used', 409);
    return serialize(prior);
  }
  return serialize(doc);
}
export const postFields = [
  'rootCause',
  'resolutionSummary',
  'correctiveActions',
  'preventiveActions',
  'followUp',
] as const;
export type IncidentPatch = Partial<Record<(typeof postFields)[number], string>> & {
  status?: IncidentStatus;
  severity?: IncidentSeverity;
  assignedTo?: string | null;
  note?: string;
  comment?: string;
  investigation?: string;
  version?: number;
};
export async function updateIncident(id: Id, workspaceId: Id, actor: Id, patch: IncidentPatch) {
  const doc = await getDoc(workspaceId, id);
  if (patch.version !== undefined && patch.version !== (doc.__v ?? 0))
    throw new AppError('Incident changed. Reload before submitting.', 409);
  const events: IncidentEvent[] = [],
    actions: string[] = [];
  function record(
    action: string,
    message: string,
    type: IncidentEvent = 'incident:updated',
    before?: IncidentStatus,
  ) {
    actions.push(action);
    events.push(type);
    append(doc, action, message, actor, before);
  }
  const before = doc.status;
  if (
    !active.includes(before) &&
    (patch.severity || patch.assignedTo !== undefined || patch.investigation)
  )
    throw new AppError('Investigation is complete', 409);
  if (patch.assignedTo !== undefined) {
    const assigned = patch.assignedTo;
    if (
      assigned &&
      (!(await WorkspaceMemberModel.exists({
        workspaceId,
        userId: assigned,
        role: { $in: ['owner', 'admin', 'developer'] },
      })) ||
        !(await UserModel.exists({ _id: assigned, accountStatus: 'active' })))
    )
      throw new AppError('Assignee must be an active workspace responder', 400);
    doc.assignedTo = assigned ? new Types.ObjectId(assigned) : null;
    record('assigned', assigned ? 'Assigned to ' + assigned : 'Unassigned', 'incident:assigned');
  }
  if (patch.severity && patch.severity !== doc.severity) {
    record('severity-changed', doc.severity + ' → ' + patch.severity, 'incident:severity-changed');
    doc.severity = patch.severity;
  }
  if (patch.investigation) {
    doc.investigation = patch.investigation;
    record('investigation', patch.investigation);
  }
  if (patch.comment || patch.note)
    record('comment-added', patch.comment ?? patch.note!, 'incident:comment-added');
  for (const field of postFields) {
    if (!patch[field] || patch[field] === doc[field]) continue;
    doc[field] = patch[field];
    record(field, 'Updated ' + field);
  }
  const target = patch.status;
  if (target) {
    if (!transitions[before].includes(target))
      throw new AppError('Invalid incident transition', 409);
    const now = new Date();
    doc.status = target;
    if (target === 'acknowledged') doc.acknowledgedAt ??= now;
    if (target === 'investigating') doc.investigatingAt ??= now;
    if (target === 'resolved') {
      doc.resolvedAt = now;
      doc.correlationKey = undefined;
    }
    if (target === 'closed') doc.closedAt = now;
    const type =
      target === 'acknowledged'
        ? 'incident:acknowledged'
        : target === 'resolved'
          ? 'incident:resolved'
          : target === 'closed'
            ? 'incident:closed'
            : 'incident:updated';
    record(target, before + ' → ' + target, type, before);
  }
  if (!actions.length) throw new AppError('No changes supplied', 400);
  await persist(doc, actor, actions, events);
  return serialize(doc);
}
export {
  handleMonitorOutageTransition,
  handleMonitorRecoveryTransition,
} from './incidentDetection.js';
