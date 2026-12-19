import { Router, type Request, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { requireWorkspaceAccess } from '../middleware/authorize.js';
import { Report, ReportSchedule } from '../models/Report.js';
import { Delivery } from '../models/Delivery.js';
import { MonitorModel, UserModel, WorkspaceMemberModel } from '../models/index.js';
import { oid, requestSchema, reportTypes, statuses, scheduleSchema } from '../types/reports.js';
import {
  audit,
  createReport,
  event,
  saveSchedule,
  scheduleOf,
  specOf,
  validateScope,
  type ReportDoc,
} from '../reports/service.js';
import { reportData } from '../reports/data.js';
import { resolveDates, settings } from '../reports/settings.js';
import { storage } from '../reports/files.js';
import { AppError } from '../utilities/appError.js';
export const reports = Router(),
  schedules = Router();
const previewLimit = rateLimit({
  windowMs: 60000,
  limit: 15,
  keyGenerator: (r) => r.auth!.userId,
  standardHeaders: true,
  legacyHeaders: false,
});
const limited = rateLimit({
  windowMs: 60000,
  limit: 15,
  keyGenerator: (r) => r.auth!.userId,
  standardHeaders: true,
  legacyHeaders: false,
});
const workspace = (r: Request) => r.workspaceContext!.workspaceId;
const user = (r: Request) => r.auth!.userId;
const admin = (r: Request) => ['owner', 'admin'].includes(r.workspaceContext!.role);
const personal = (r: Request) => ({ workspaceId: workspace(r), createdBy: user(r) });
function visible(r: Request) {
  return {
    workspaceId: workspace(r),
    deletedAt: null,
    $or: [{ generatedBy: user(r) }, { recipients: user(r) }],
    ...(!admin(r) && { reportType: { $ne: 'notifications' } }),
  };
}
function body(r: Request) {
  const data = { ...r.body };
  delete data.workspaceId;
  return data;
}
const scope: RequestHandler = (r, res, next) => {
  if (
    [r.query.workspaceId, r.body?.workspaceId, r.get('x-workspace-id')].some(
      (v) => v !== undefined && v !== workspace(r),
    )
  )
    return next(new AppError('Workspace mismatch', 403));
  res.set('Cache-Control', 'private, no-store');
  next();
};
reports.use(authenticate, requireWorkspaceAccess('analytics:read'), scope);
schedules.use(authenticate, requireWorkspaceAccess('member:manage'), scope);
function api(fn: (r: Request) => Promise<unknown>, status = 200): RequestHandler {
  return async (r, res, next) => {
    try {
      res.status(status).json(await fn(r));
    } catch (e) {
      next(
        e instanceof z.ZodError ? new AppError('Invalid report configuration or filters', 400) : e,
      );
    }
  };
}
const page = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(12),
  page: z.coerce.number().int().min(1).max(10000).default(1),
});
const history = page.extend({
  search: z.string().trim().max(100).optional(),
  reportType: z.enum(reportTypes).optional(),
  status: z.enum(statuses).optional(),
  sort: z.enum(['newest', 'oldest', 'name']).default('newest'),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
});
const pagination = (total: number, p: z.output<typeof page>) => ({
  total,
  page: p.page,
  totalPages: Math.max(1, Math.ceil(total / p.limit)),
});
function dto(r: ReportDoc) {
  const {
    fileStorageKey: _key,
    requestKey: _req,
    lease: _lease,
    recipients: _rec,
    ...data
  } = r.toObject();
  return { ...data, id: String(r._id) };
}
async function get(r: Request, own = false) {
  const row = await Report.findOne({
    ...visible(r),
    _id: oid.parse(r.params.id),
    ...(own && { generatedBy: user(r) }),
  }).select('+fileStorageKey');
  if (!row) throw new AppError('Report not found', 404);
  return row;
}
reports.get(
  '/options',
  api(async (r) => {
    const users = admin(r)
      ? await WorkspaceMemberModel.find({ workspaceId: workspace(r) })
          .select('userId role')
          .lean()
      : [];
    const names = await UserModel.find({
      _id: { $in: users.map((m) => m.userId) },
      accountStatus: 'active',
    })
      .select('name')
      .lean();
    const monitors = await MonitorModel.find({
      workspaceId: workspace(r),
      deletedAt: null,
      isDemo: { $ne: true },
    })
      .select('name')
      .sort({ name: 1 })
      .limit(500)
      .lean();
    return {
      monitors: monitors.map((m) => ({ id: String(m._id), name: m.name })),
      users: names.map((u) => ({
        id: String(u._id),
        name: u.name,
        role: users.find((m) => String(m.userId) === String(u._id))?.role,
      })),
      maxDays: settings.days,
    };
  }),
);
reports.get(
  '/summary',
  api(async (r) => {
    const now = new Date(),
      q = visible(r),
      from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [total, month, active, failed] = await Promise.all([
      Report.countDocuments({ ...q, generatedAt: { $ne: null } }),
      Report.countDocuments({ ...q, generatedAt: { $gte: from } }),
      ReportSchedule.countDocuments({ ...personal(r), enabled: true }),
      Report.countDocuments({ ...q, generationStatus: 'failed' }),
    ]);
    return { total, month, active, failed };
  }),
);
for (const action of ['preview', 'generate'])
  reports.post(
    '/' + action,
    action === 'preview' ? previewLimit : limited,
    api(
      async (r) => {
        const input = requestSchema.parse(body(r));
        const dates = resolveDates(input);
        await validateScope(workspace(r), user(r), input);
        if (action === 'preview')
          return {
            ...(await reportData(
              { ...input, ...dates, workspaceId: workspace(r), cutoff: new Date() },
              true,
              AbortSignal.timeout(20000),
            )),
            ...dates,
          };
        return dto(
          await createReport(
            workspace(r),
            user(r),
            input,
            dates,
            input.requestId ? user(r) + '-' + input.requestId : undefined,
          ),
        );
      },
      action === 'preview' ? 200 : 202,
    ),
  );
reports.get(
  '/',
  api(async (r) => {
    const p = history.parse(r.query);
    if (p.reportType === 'notifications' && !admin(r))
      throw new AppError('Restricted report type', 403);
    if (p.from && p.to && p.from >= p.to) throw new AppError('Invalid history range', 400);
    const q = {
      ...visible(r),
      ...(p.reportType && { reportType: p.reportType }),
      ...(p.status && { generationStatus: p.status }),
      ...(p.search && {
        reportName: new RegExp(p.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
      }),
      ...((p.from || p.to) && {
        createdAt: {
          ...(p.from && { $gte: new Date(p.from) }),
          ...(p.to && { $lt: new Date(p.to) }),
        },
      }),
    };
    const rows = await Report.find(q)
      .sort(
        p.sort === 'name'
          ? { reportName: 1, _id: 1 }
          : { createdAt: p.sort === 'oldest' ? 1 : -1, _id: -1 },
      )
      .skip((p.page - 1) * p.limit)
      .limit(p.limit);
    const users = await UserModel.find({ _id: { $in: rows.map((d) => d.generatedBy) } })
      .select('name')
      .lean();
    return {
      items: rows.map((d) => ({
        ...dto(d),
        creator:
          users.find((u) => String(u._id) === String(d.generatedBy))?.name ?? 'Former member',
      })),
      pagination: pagination(await Report.countDocuments(q), p),
    };
  }),
);
reports.get(
  '/:id',
  api(async (r) => dto(await get(r))),
);
reports.get('/:id/download', async (r, res, next) => {
  try {
    const doc = await get(r);
    if (doc.generationStatus === 'expired' || (doc.expiresAt && +doc.expiresAt <= Date.now()))
      throw new AppError('Report expired', 410);
    if (doc.generationStatus !== 'completed' || !doc.fileStorageKey)
      throw new AppError('Report unavailable', 409);
    await audit(workspace(r), user(r), doc._id, 'downloaded');
    const stream = storage.read(doc.fileStorageKey);
    res.set({
      'Content-Type': doc.fileFormat === 'pdf' ? 'application/pdf' : 'text/csv; charset=utf-8',
      'Content-Length': String(doc.fileSize),
      'Content-Disposition':
        'attachment; filename="apiwatch-' + doc._id + '.' + doc.fileFormat + '"',
      'X-Content-Type-Options': 'nosniff',
    });
    await pipeline(stream, res);
  } catch (e) {
    if (!res.headersSent)
      next(e instanceof z.ZodError ? new AppError('Invalid report ID', 400) : e);
  }
});
for (const action of ['regenerate', 'retry'])
  reports.post(
    '/:id/' + action,
    limited,
    api(async (r) => {
      const doc = await get(r, true);
      if (action === 'retry' && doc.generationStatus !== 'failed')
        throw new AppError('Only failed reports can be retried', 409);
      const spec = specOf(doc);
      await validateScope(workspace(r), user(r), spec);
      const created = await createReport(workspace(r), user(r), spec, {
        startDate: doc.startDate,
        endDate: doc.endDate,
      });
      await audit(workspace(r), user(r), doc._id, action);
      return dto(created);
    }, 202),
  );
reports.post(
  '/:id/cancel',
  api(async (r) => {
    const row = await Report.findOneAndUpdate(
      {
        ...visible(r),
        generatedBy: user(r),
        _id: oid.parse(r.params.id),
        generationStatus: 'pending',
      },
      { $set: { generationStatus: 'cancelled' } },
      { new: true },
    );
    if (!row) throw new AppError('Only pending reports can be cancelled', 409);
    await audit(workspace(r), user(r), row._id, 'cancelled');
    event('report:cancelled', workspace(r), user(r), row._id);
    return dto(row);
  }),
);
reports.delete(
  '/:id',
  api(async (r) => {
    const doc = await get(r, true);
    const done = await Report.updateOne(
      { _id: doc._id, generationStatus: doc.generationStatus, deletedAt: null },
      { $set: { deletedAt: new Date() } },
    );
    if (!done.modifiedCount) throw new AppError('Report changed, try again', 409);
    if (doc.fileStorageKey) await storage.remove(doc.fileStorageKey);
    await audit(workspace(r), user(r), doc._id, 'deleted');
    event('report:deleted', workspace(r), user(r), doc._id);
    return { deleted: true };
  }),
);
async function current(r: Request) {
  const doc = await ReportSchedule.findOne({ ...personal(r), _id: oid.parse(r.params.id) });
  if (!doc) throw new AppError('Schedule not found', 404);
  return doc;
}
schedules.get(
  '/',
  api(async (r) => {
    const p = page.parse(r.query);
    const rows = await ReportSchedule.find(personal(r))
      .sort({ createdAt: -1 })
      .skip((p.page - 1) * p.limit)
      .limit(p.limit);
    const items = await Promise.all(
      rows.map(async (doc) => {
        const deliveries = doc.lastReportId
          ? await Delivery.find({
              workspaceId: workspace(r),
              'notice.eventId': 'report-' + doc.lastReportId,
            })
              .select('deliveryStatus')
              .limit(100)
              .lean()
          : [];
        return {
          ...doc.toObject(),
          id: String(doc._id),
          delivery: [...new Set(deliveries.map((d) => d.deliveryStatus))].join(', '),
        };
      }),
    );
    return { items, pagination: pagination(await ReportSchedule.countDocuments(personal(r)), p) };
  }),
);
schedules.get('/:id', api(current));
schedules.post(
  '/',
  limited,
  api((r) => saveSchedule(workspace(r), user(r), scheduleSchema.parse(body(r))), 201),
);
schedules.patch(
  '/:id',
  limited,
  api(async (r) => {
    const doc = await current(r);
    return saveSchedule(
      workspace(r),
      user(r),
      scheduleSchema.parse({ ...scheduleOf(doc), ...body(r) }),
      doc,
    );
  }),
);
for (const enabled of [true, false])
  schedules.post(
    '/:id/' + (enabled ? 'enable' : 'disable'),
    api(async (r) => {
      const doc = await current(r);
      return saveSchedule(workspace(r), user(r), { ...scheduleOf(doc), enabled }, doc);
    }),
  );
schedules.delete(
  '/:id',
  api(async (r) => {
    const doc = await current(r);
    await doc.deleteOne();
    await audit(workspace(r), user(r), doc._id, 'schedule-deleted');
    event('report:schedule-updated', workspace(r), user(r), doc._id);
    return { deleted: true };
  }),
);
