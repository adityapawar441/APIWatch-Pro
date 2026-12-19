import { type Types } from 'mongoose';
import { Report, ReportSchedule } from '../models/Report.js';
import { AuditLogModel, UserModel, WorkspaceMemberModel, WorkspaceModel } from '../models/index.js';
import { Delivery } from '../models/Delivery.js';
import { hasPermission } from '../configuration/permissions.js';
import { AppError } from '../utilities/appError.js';
import { publish } from '../sockets/bridge.js';
import {
  names,
  base,
  reportEvents,
  scheduleSchema,
  type DataSpec,
  type Spec,
  type Schedule,
  type Period,
} from '../types/reports.js';
import { monitorsFor, clean } from './data.js';
import { previous, nextRun } from './settings.js';
type Id = string | Types.ObjectId;
export type ReportDoc = InstanceType<typeof Report>;
type ScheduleDoc = InstanceType<typeof ReportSchedule>;
export function specOf(r: ReportDoc | ScheduleDoc): Spec {
  const fields = r.toObject();
  return base.parse({
    ...Object.fromEntries(
      Object.keys(base.shape).map((k) => [k, fields[k as keyof typeof fields]]),
    ),
    selectedMonitorIds: (r.selectedMonitorIds ?? []).map(String),
  });
}
export function dataSpec(r: ReportDoc): DataSpec {
  return {
    ...specOf(r),
    workspaceId: String(r.workspaceId),
    startDate: r.startDate,
    endDate: r.endDate,
    cutoff: r.cutoff,
  };
}
export function scheduleOf(doc: ScheduleDoc) {
  return scheduleSchema.parse({
    ...specOf(doc),
    frequency: doc.frequency,
    dayOfWeek: doc.dayOfWeek,
    dayOfMonth: doc.dayOfMonth,
    deliveryTime: doc.deliveryTime,
    enabled: doc.enabled,
    recipients: (doc.recipients ?? []).map(String),
  });
}
export function event(type: (typeof reportEvents)[number], workspace: Id, user: Id, id: Id) {
  publish({ type, workspaceId: String(workspace), userId: String(user), reportId: String(id) });
}
export function audit(workspaceId: Id, performedBy: Id | null, resourceId: Id, action: string) {
  return AuditLogModel.create({
    workspaceId,
    performedBy,
    resourceId,
    resourceType: 'report',
    action: 'report.' + action,
  });
}
export async function permitted(workspaceId: Id, userId: Id, reportType: string, schedule = false) {
  const member = await WorkspaceMemberModel.findOne({ workspaceId, userId }).select('role').lean();
  return Boolean(
    member &&
    hasPermission(
      member.role,
      schedule || reportType === 'notifications' ? 'member:manage' : 'analytics:read',
    ) &&
    (await UserModel.exists({ _id: userId, accountStatus: 'active' })) &&
    (await WorkspaceModel.exists({ _id: workspaceId })),
  );
}
export async function validateScope(
  workspace: string,
  user: string,
  s: Spec,
  recipients?: string[],
) {
  if (!(await permitted(workspace, user, s.reportType, !!recipients)))
    throw new AppError('Report access denied', 403);
  await monitorsFor(workspace, s);
  if (
    recipients &&
    !(await Promise.all(recipients.map((u) => permitted(workspace, u, s.reportType)))).every(
      Boolean,
    )
  )
    throw new AppError('Recipients must have report access', 400);
}
export async function createReport(
  workspaceId: string,
  generatedBy: string,
  spec: Spec,
  period: Period,
  key?: string,
  schedule?: ScheduleDoc,
) {
  const input = {
    ...base.parse(
      Object.fromEntries(Object.keys(base.shape).map((k) => [k, spec[k as keyof Spec]])),
    ),
    ...period,
    workspaceId,
    generatedBy,
    cutoff: new Date(),
    requestKey: key,
    scheduleId: schedule?._id,
    recipients: schedule?.recipients ?? [],
  };
  let r: ReportDoc;
  try {
    r = await Report.create(input);
  } catch (e) {
    if (!key || !(e instanceof Error && 'code' in e && e.code === 11000)) throw e;
    return Report.findOne({ workspaceId, requestKey: key, generatedBy }).orFail();
  }
  await audit(workspaceId, generatedBy, r._id, 'requested');
  event('report:queued', workspaceId, generatedBy, r._id);
  return r;
}
export async function runDue(now = new Date()) {
  const due = await ReportSchedule.find({ enabled: true, nextScheduledAt: { $lte: now } })
    .sort({ nextScheduledAt: 1 })
    .limit(100);
  for (const doc of due) {
    const guard = {
      _id: doc._id,
      version: doc.version,
      nextScheduledAt: doc.nextScheduledAt,
      enabled: true,
    };
    try {
      const s = scheduleOf(doc),
        range = previous(s, doc.nextScheduledAt!);
      await validateScope(String(doc.workspaceId), String(doc.createdBy), s, s.recipients);
      if (!(await ReportSchedule.exists(guard))) continue;
      const r = await createReport(
        String(doc.workspaceId),
        String(doc.createdBy),
        s,
        range,
        'schedule-' + doc._id + '-' + +range.startDate,
        doc,
      );
      await ReportSchedule.updateOne(guard, {
        $set: { nextScheduledAt: nextRun(s, now), lastReportId: r._id },
      });
      event('report:schedule-updated', doc.workspaceId, doc.createdBy, doc._id);
    } catch (error) {
      if (error instanceof AppError) {
        await ReportSchedule.updateOne(guard, { $set: { enabled: false, nextScheduledAt: null } });
        await audit(doc.workspaceId, null, doc._id, 'schedule-disabled');
      } else console.warn('Report schedule deferred');
    }
  }
}
export async function queueMail(r: ReportDoc) {
  if (!r.scheduleId || r.mailQueued || r.generationStatus !== 'completed') return;
  const schedule = await ReportSchedule.findOne({
    _id: r.scheduleId,
    workspaceId: r.workspaceId,
    enabled: true,
  });
  if (schedule) {
    const workspace = await WorkspaceModel.findById(r.workspaceId).select('name').orFail();
    for (const user of r.recipients ?? []) {
      if (
        !schedule.recipients?.some((u) => String(u) === String(user)) ||
        !(await permitted(r.workspaceId, user, r.reportType))
      )
        continue;
      const title = 'Scheduled report · ' + names[r.reportType];
      const notice = {
        eventId: 'report-' + r._id,
        eventType: 'report',
        reportId: String(r._id),
        workspaceId: String(r.workspaceId),
        severity: 'low',
        timestamp: r.generatedAt!.toISOString(),
        status:
          clean(workspace.name) +
          ' · ' +
          names[r.reportType] +
          ' · ' +
          r.startDate.toISOString() +
          ' to ' +
          r.endDate.toISOString() +
          ' · ' +
          r.summary,
      };
      await Delivery.updateOne(
        { deduplicationKey: notice.eventId + '/' + user },
        {
          $setOnInsert: {
            workspaceId: r.workspaceId,
            userId: user,
            notificationChannelId: r.scheduleId,
            channelType: 'email',
            channelName: 'Scheduled reports',
            title,
            notice,
            deliveryStatus: 'pending',
          },
        },
        { upsert: true },
      );
    }
    await ReportSchedule.updateOne(
      { _id: r.scheduleId, lastReportId: r._id },
      { $set: { lastGeneratedAt: r.generatedAt } },
    );
  }
  await Report.updateOne({ _id: r._id }, { $set: { mailQueued: true } });
}
export async function reportRecipient(workspaceId: Id, reportId: string, userId: Id) {
  const r = await Report.findOne({
    _id: reportId,
    workspaceId,
    recipients: userId,
    generationStatus: 'completed',
    deletedAt: null,
    expiresAt: { $gt: new Date() },
  });
  return !!(
    r &&
    (await permitted(workspaceId, userId, r.reportType)) &&
    (await ReportSchedule.exists({
      _id: r.scheduleId,
      workspaceId,
      enabled: true,
      recipients: userId,
    }))
  );
}
export async function saveSchedule(
  workspaceId: string,
  createdBy: string,
  s: Schedule,
  current?: ScheduleDoc,
) {
  await validateScope(workspaceId, createdBy, s, s.recipients);
  const values = { ...s, nextScheduledAt: s.enabled ? nextRun(s) : null };
  const doc = current
    ? await ReportSchedule.findOneAndUpdate(
        { _id: current._id, workspaceId, createdBy, version: current.version },
        { $set: values, $inc: { version: 1 } },
        { new: true },
      )
    : await ReportSchedule.create({ workspaceId, createdBy, ...values });
  if (!doc) throw new AppError('Schedule changed, reload first', 409);
  await audit(
    workspaceId,
    createdBy,
    doc._id,
    !current ? 'schedule-created' : s.enabled ? 'schedule-updated' : 'schedule-disabled',
  );
  event('report:schedule-updated', workspaceId, createdBy, doc._id);
  return doc;
}
