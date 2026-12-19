import { Router, type Request, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { requireWorkspaceAccess } from '../middleware/authorize.js';
import { AuditLogModel, MonitorModel, StatusPageModel } from '../models/index.js';
import { Delivery } from '../models/Delivery.js';
import { Maintenance } from '../models/Maintenance.js';
import {
  Certificate,
  check,
  classify,
  day,
  destination,
  reminders,
  secure,
} from '../services/certificates.js';
import { AppError } from '../utilities/appError.js';
import { toObjectId } from '../utilities/database.js';
export const ws = (r: Request) => r.workspaceContext!.workspace._id;
export const api =
  (fn: (r: Request) => Promise<unknown>, code = 200): RequestHandler =>
  async (r, res, next) => {
    try {
      res.status(code).json(await fn(r));
    } catch (e) {
      next(e instanceof z.ZodError ? new AppError(e.issues[0].message, 400) : e);
    }
  };
export const sslRouter = Router();
sslRouter.use(authenticate, requireWorkspaceAccess('monitor:read'));
async function list(r: Request) {
  const workspaceId = ws(r);
  const monitors = await MonitorModel.find({
    ...secure,
    workspaceId,
    ...(r.params.id && { _id: toObjectId(r.params.id, 'monitorId') }),
  })
    .select('url isActive workspaceId')
    .lean();
  const details = !!r.params.id;
  const certs = monitors.length
    ? await Certificate.find({ workspaceId, $or: monitors.map(destination) })
        .select(details ? '' : '-history')
        .lean()
    : [];
  const lookup = new Map(certs.map((c) => [c.hostname + ':' + c.port, c]));
  return monitors.map((m) => {
    const key = destination(m),
      c = lookup.get(key.hostname + ':' + key.port);
    return {
      ...key,
      ...c,
      id: String(m._id),
      monitorId: m._id,
      active: m.isActive,
      thresholds: c?.thresholds ?? reminders,
      certificateStatus: classify(c ?? {}),
      daysRemaining:
        c?.validTo && !c.errorCategory ? Math.ceil((+c.validTo - Date.now()) / day) : null,
    };
  });
}
sslRouter.get(
  '/',
  api(async (r) => ({ items: await list(r) })),
);
sslRouter.get(
  '/summary',
  api(async (r) => {
    const items = await list(r),
      workspaceId = ws(r);
    const counts: Record<string, number> = {};
    for (const i of items) counts[i.certificateStatus] = (counts[i.certificateStatus] ?? 0) + 1;
    const changes = await Certificate.find({ workspaceId, 'history.1': { $exists: true } })
      .select('hostname port history')
      .slice('history', -1)
      .lean();
    return {
      total: items.length,
      counts,
      published: await StatusPageModel.countDocuments({ workspaceId, isPublished: true }),
      upcoming: await Maintenance.countDocuments({
        workspaceId,
        startTime: { $gt: new Date() },
        status: { $ne: 'Cancelled' },
      }),
      changes: changes
        .flatMap((c) => {
          const item = items.find((i) => i._id?.equals(c._id));
          return item ? [{ id: item.id, hostname: c.hostname, change: c.history.at(-1) }] : [];
        })
        .sort((a, b) => Number(b.change?.at) - Number(a.change?.at))
        .slice(0, 3),
    };
  }),
);
async function one(r: Request) {
  const [item] = await list(r);
  if (!item) throw new AppError('HTTPS monitor not found', 404);
  return item;
}
sslRouter.get('/:id', api(one));
sslRouter.get(
  '/:id/history',
  api(async (r) => (await one(r)).history ?? []),
);
sslRouter.get(
  '/:id/notifications',
  api(async (r) => {
    const item = await one(r);
    return item._id
      ? Delivery.find({ workspaceId: ws(r), 'notice.eventId': new RegExp('^' + item._id + '-') })
          .select('deliveryStatus channelType createdAt')
          .sort({ createdAt: -1 })
          .limit(100)
          .lean()
      : [];
  }),
);
sslRouter.use(requireWorkspaceAccess('monitor:update'), rateLimit({ limit: 20, windowMs: 60000 }));
for (const action of ['check', 'settings']) {
  sslRouter[action === 'check' ? 'post' : 'patch'](
    '/:id/' + action,
    api(async (r) => {
      const workspaceId = ws(r);
      const m = await MonitorModel.findOne({
        ...secure,
        workspaceId,
        _id: toObjectId(r.params.id, 'monitorId'),
      })
        .select('workspaceId url isActive status method authorizationConfirmed')
        .lean();
      if (!m) throw new AppError('HTTPS monitor not found', 404);
      if (action === 'check') {
        if (!['GET', 'HEAD', 'OPTIONS'].includes(m.method) && !m.authorizationConfirmed)
          throw new AppError('Confirm monitor authorization first', 403);
        if (!m.isActive || m.status === 'paused') throw new AppError('Monitor paused', 409);
        await check(m, true);
      } else {
        const thresholds = z
          .array(z.int().refine((n) => reminders.includes(n)))
          .max(6)
          .parse(r.body.thresholds);
        await Certificate.updateOne(
          destination(m),
          { $set: { thresholds: [...new Set(thresholds)] }, $setOnInsert: { monitorId: m._id } },
          { upsert: true },
        );
      }
      await AuditLogModel.create({
        workspaceId,
        performedBy: r.auth!.user._id,
        resourceId: m._id,
        resourceType: 'monitor',
        action: 'ssl.' + action,
      });
      return one(r);
    }),
  );
}
