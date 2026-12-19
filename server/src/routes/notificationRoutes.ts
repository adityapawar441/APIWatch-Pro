import { env } from '../configuration/env.js';
import { Router, type Request, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { requireWorkspaceAccess } from '../middleware/authorize.js';
import {
  AlertRuleModel,
  NotificationModel,
  AuditLogModel,
  WorkspaceMemberModel,
  UserModel,
  MonitorModel,
  NOTIFICATION_TYPES,
} from '../models/index.js';
import { ChannelModel, Delivery, Preference } from '../models/Delivery.js';
import {
  events,
  id,
  channels,
  ruleSchema,
  ruleFields,
  preferences,
  severity,
  states,
} from '../types/alerts.js';
import { config, emailConfigured } from '../configuration/notifications.js';
import { AppError } from '../utilities/appError.js';
import { encryptSecret, decryptSecret } from '../utilities/encryption.js';
import { destination, type Secrets } from '../services/notificationProviders.js';
import { validateOutboundTarget } from '../utilities/ssrfGuard.js';
import { recordDelivery } from '../services/alertEngine.js';
import { publish } from '../sockets/bridge.js';
const router = Router();
const limit = (count: number) =>
  rateLimit({
    windowMs: 60000,
    limit: count,
    keyGenerator: (r) => r.auth!.userId,
    legacyHeaders: false,
    standardHeaders: true,
  });
const restricted = limit(6);
const read = requireWorkspaceAccess('workspace:read'),
  edit = requireWorkspaceAccess('monitor:update'),
  admin = requireWorkspaceAccess('member:manage');
router.use(authenticate, limit(240));
const ws = (r: Request) => r.workspaceContext!.workspace._id;
const uid = (r: Request) => r.auth!.user._id;
const scope = (r: Request) => ({ workspaceId: ws(r) });
const key = (r: Request) => ({ ...scope(r), _id: id.parse(r.params.id) });
const personal = (r: Request) => ({ ...scope(r), userId: uid(r) });
function found<T>(x: T): NonNullable<T> {
  if (x == null) throw new AppError('Record not found', 404);
  return x;
}
function endpoint(fn: (r: Request) => Promise<unknown>, status = 200): RequestHandler {
  return async (r, res, next) => {
    try {
      if (
        [r.query.workspaceId, r.body?.workspaceId, r.get('x-workspace-id')].some(
          (i) => i !== undefined && i !== String(ws(r)),
        )
      )
        throw new AppError('Workspace mismatch', 403);
      res
        .set('Cache-Control', 'private, no-store')
        .status(status)
        .json(await fn(r));
    } catch (e) {
      next(
        e instanceof z.ZodError ? new AppError('Invalid notification settings or filters', 400) : e,
      );
    }
  };
}
function body(r: Request) {
  const data = { ...r.body };
  delete data.workspaceId;
  return data;
}
async function audit(r: Request, action: string, resourceId: unknown) {
  await AuditLogModel.create({
    ...scope(r),
    performedBy: uid(r),
    action,
    resourceId,
    resourceType: action.startsWith('alert.') ? 'alert_rule' : 'notification',
  });
}
const pagination = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  search: z.string().trim().max(100).optional(),
});
function search(value: string) {
  return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
}
const page = (total: number, p: { page: number; limit: number }) => ({
  total,
  page: p.page,
  totalPages: Math.max(1, Math.ceil(total / p.limit)),
});
const dto = <T extends { _id: unknown }>(row: T) => ({ ...row, id: String(row._id) });
const ruleDto = <T extends { _id: unknown }>(row: T) => ({ ...dto(row), channels: undefined });
router.get(
  '/alerts/options',
  read,
  endpoint(async (r) => {
    const members = await WorkspaceMemberModel.find(scope(r)).select('userId').lean();
    const users = await UserModel.find({
      _id: { $in: members.map((m) => m.userId) },
      accountStatus: 'active',
    })
      .select('name')
      .lean();
    const monitors = await MonitorModel.find({ ...scope(r), deletedAt: null })
      .select('name')
      .lean();
    return {
      users: users.map(dto),
      monitors: monitors.map(dto),
      cooldown: config.cooldown,
      smtp: emailConfigured(),
    };
  }),
);
router.get(
  '/alerts',
  read,
  endpoint(async (r) => {
    const p = pagination
      .extend({
        enabled: z.enum(['true', 'false']).optional(),
        triggerType: z.enum(events).optional(),
        monitorId: id.optional(),
        sort: z.enum(['newest', 'name', 'triggered']).default('newest'),
      })
      .parse(r.query);
    const q = {
      ...scope(r),
      ...(p.search && { name: search(p.search) }),
      ...(p.enabled && { enabled: p.enabled === 'true' }),
      ...(p.monitorId && { monitorId: p.monitorId }),
      ...(p.triggerType && { triggerType: p.triggerType }),
    };
    const rows = await AlertRuleModel.find(q)
      .select('-channels')
      .sort(
        p.sort === 'name'
          ? { name: 1 }
          : p.sort === 'triggered'
            ? { lastTriggeredAt: -1 }
            : { createdAt: -1 },
      )
      .skip((p.page - 1) * p.limit)
      .limit(p.limit)
      .lean();
    return {
      items: rows.map(ruleDto),
      pagination: page(await AlertRuleModel.countDocuments(q), p),
    };
  }),
);
router.get(
  '/alerts/:id',
  read,
  endpoint(async (r) => ({
    rule: ruleDto(found(await AlertRuleModel.findOne(key(r)).select('-channels').lean())),
  })),
);
async function saveRule(r: Request, flag?: boolean) {
  const current = r.params.id ? found(await AlertRuleModel.findOne(key(r)).lean()) : null;
  const previous = current
    ? Object.fromEntries(
        Object.keys(ruleFields.shape).map((k) => [k, current[k as keyof typeof current]]),
      )
    : { cooldownSeconds: config.cooldown };
  const fields = ruleSchema.parse({
    ...JSON.parse(JSON.stringify(previous)),
    ...(flag === undefined ? body(r) : { enabled: flag }),
  });
  if (
    fields.monitorId &&
    !(await MonitorModel.exists({ ...scope(r), _id: fields.monitorId, deletedAt: null }))
  )
    throw new AppError('Invalid monitor', 400);
  const destinations = await ChannelModel.find({
    ...scope(r),
    _id: { $in: fields.notificationChannelIds },
  }).lean();
  if (destinations.length !== fields.notificationChannelIds.length)
    throw new AppError('Invalid channel selection', 400);
  if (
    destinations.some((c) => ['in_app', 'email'].includes(c.channelType)) &&
    !fields.recipientUserIds.length
  )
    throw new AppError('Choose recipients', 400);
  if (
    (await WorkspaceMemberModel.countDocuments({
      ...scope(r),
      userId: { $in: fields.recipientUserIds },
    })) !== fields.recipientUserIds.length
  )
    throw new AppError('Invalid recipient', 400);
  const patch = { ...fields, channels: [], condition: fields.triggerType };
  const doc = current
    ? found(
        await AlertRuleModel.findOneAndUpdate(
          { ...key(r), configurationVersion: current.configurationVersion },
          { $set: patch, $inc: { configurationVersion: 1 } },
          { new: true, runValidators: true },
        ),
      )
    : await AlertRuleModel.create({ ...scope(r), ...patch, createdBy: uid(r) });
  await audit(r, current ? 'alert.updated' : 'alert.created', doc._id);
  return { rule: ruleDto(doc.toObject()) };
}
router.post(
  '/alerts',
  edit,
  endpoint((r) => saveRule(r), 201),
);
router.patch(
  '/alerts/:id',
  edit,
  endpoint((r) => saveRule(r)),
);
for (const flag of [true, false])
  router.post(
    '/alerts/:id/' + (flag ? 'enable' : 'disable'),
    edit,
    endpoint((r) => saveRule(r, flag)),
  );
router.delete(
  '/alerts/:id',
  edit,
  endpoint(async (r) => {
    const doc = found(await AlertRuleModel.findOneAndDelete(key(r)));
    await audit(r, 'alert.deleted', doc._id);
    return { deleted: true };
  }),
);
const channelInput = z.strictObject({
  name: z.string().trim().min(2).max(80),
  channelType: z.enum(channels),
  enabled: z.boolean(),
  eventTypes: z.array(z.enum(events)).max(events.length),
  url: z.string().max(2048),
  token: z.string().regex(/^[\x21-\x7e]{0,512}$/),
  secret: z.union([z.literal(''), z.string().min(16).max(512)]),
});
router.get(
  '/notification-channels',
  read,
  endpoint(async (r) => ({
    items: (
      await ChannelModel.find(scope(r)).select('-encryptedConfiguration').sort({ name: 1 }).lean()
    ).map(dto),
  })),
);
async function saveChannel(r: Request) {
  const old = r.params.id
    ? found(await ChannelModel.findOne(key(r)).select('+encryptedConfiguration').lean())
    : null;
  const data = channelInput.partial().parse(body(r));
  const { name, channelType, enabled, eventTypes } = channelInput
    .pick({ name: true, channelType: true, enabled: true, eventTypes: true })
    .parse({
      name: data.name ?? old?.name,
      channelType: data.channelType ?? old?.channelType,
      enabled: data.enabled ?? old?.enabled ?? true,
      eventTypes: data.eventTypes ?? old?.eventTypes ?? [],
    });
  if (old && channelType !== old.channelType) throw new AppError('Channel type cannot change', 400);
  const external = ['webhook', 'slack'].includes(channelType);
  let encryptedConfiguration = old?.encryptedConfiguration;
  const changed = [data.url, data.token, data.secret].some((v) => v !== undefined);
  if (changed || !old) {
    if (external) {
      const secrets: Secrets =
        old?.encryptedConfiguration && !data.url
          ? JSON.parse(decryptSecret(old.encryptedConfiguration))
          : {};
      for (const k of ['url', 'token', 'secret'] as const)
        if (data[k] !== undefined) secrets[k] = data[k];
      if (channelType === 'slack' && (secrets.token || secrets.secret))
        throw new AppError('Unexpected Slack credentials', 400);
      try {
        const u = destination(secrets.url ?? '', channelType === 'slack');
        await validateOutboundTarget(u.href);
      } catch {
        throw new AppError('Use an authorized public HTTPS destination', 400);
      }
      if (env.nodeEnv !== 'test' && !env.hasPersistentEncryptionKey)
        throw new AppError(
          'Set the same MONITOR_ENCRYPTION_KEY on the API and workers before saving credentials',
          409,
        );
      encryptedConfiguration = encryptSecret(JSON.stringify(secrets));
    } else if (changed) throw new AppError('Unexpected channel credentials', 400);
  }
  const patch = {
    name,
    channelType,
    enabled,
    eventTypes,
    encryptedConfiguration,
    ...(changed && {
      verificationStatus: 'untested',
      lastTestedAt: null,
      lastDeliveryStatus: null,
    }),
  };
  const doc = old
    ? found(
        await ChannelModel.findOneAndUpdate(
          { ...key(r), version: old.version },
          { $set: patch, $inc: { version: 1 } },
          { new: true },
        ),
      )
    : await ChannelModel.create({ ...scope(r), ...patch, createdBy: uid(r) });
  await audit(r, old ? 'channel.updated' : 'channel.created', doc._id);
  return { id: String(doc._id) };
}
router.post('/notification-channels', admin, endpoint(saveChannel, 201));
router.patch('/notification-channels/:id', admin, endpoint(saveChannel));
router.delete(
  '/notification-channels/:id',
  admin,
  endpoint(async (r) => {
    const c = found(await ChannelModel.findOneAndDelete(key(r)));
    await AlertRuleModel.updateMany(
      { ...scope(r), notificationChannelIds: c._id },
      { $set: { enabled: false }, $inc: { configurationVersion: 1 } },
    );
    await audit(r, 'channel.deleted', c._id);
    return { deleted: true };
  }),
);
router.post(
  '/notification-channels/:id/test',
  admin,
  restricted,
  endpoint(async (r) => {
    const c = found(await ChannelModel.findOne({ ...key(r), enabled: true }));
    if (c.channelType === 'email' && !emailConfigured())
      throw new AppError('Configure SMTP before testing', 409);
    const row = await recordDelivery(
      {
        eventId: randomUUID(),
        eventType: 'test',
        severity: 'low',
        timestamp: new Date().toISOString(),
        workspaceId: String(ws(r)),
        status: 'Explicit test',
      },
      c,
      ['email', 'in_app'].includes(c.channelType) ? String(uid(r)) : undefined,
    );
    await audit(r, 'channel.test', c._id);
    return { id: String(row._id), status: row.deliveryStatus };
  }, 202),
);
router.get(
  '/notification-preferences',
  read,
  endpoint(async (r) => preferences.parse((await Preference.findOne(personal(r)))?.settings ?? {})),
);
router.patch(
  '/notification-preferences',
  read,
  endpoint(async (r) => {
    const settings = preferences.parse({
      ...((await Preference.findOne(personal(r)))?.settings ?? {}),
      ...body(r),
    });
    if (
      (await MonitorModel.countDocuments({
        ...scope(r),
        _id: { $in: settings.monitorIds },
        deletedAt: null,
      })) !== settings.monitorIds.length
    )
      throw new AppError('Invalid monitors', 400);
    const doc = await Preference.findOneAndUpdate(
      personal(r),
      { $set: { settings } },
      { new: true, upsert: true },
    );
    await audit(r, 'preferences.updated', doc._id);
    return settings;
  }),
);
router.get(
  '/notifications/unread-count',
  read,
  endpoint(async (r) => ({
    unreadCount: await NotificationModel.countDocuments({ ...personal(r), readAt: null }),
  })),
);
router.get(
  '/notifications',
  read,
  endpoint(async (r) => {
    const p = pagination
      .extend({
        severity: severity.optional(),
        type: z.enum(NOTIFICATION_TYPES).optional(),
        monitorId: id.optional(),
        read: z.enum(['yes', 'no']).optional(),
        from: z.iso.datetime().optional(),
        to: z.iso.datetime().optional(),
      })
      .parse(r.query);
    const q = {
      ...personal(r),
      ...(p.read && { readAt: p.read === 'yes' ? { $ne: null } : null }),
      ...(p.type && { type: p.type }),
      ...(p.severity && { severity: p.severity }),
      ...(p.monitorId && { monitorId: p.monitorId }),
      ...((p.from || p.to) && {
        createdAt: {
          ...(p.from && { $gte: new Date(p.from) }),
          ...(p.to && { $lt: new Date(p.to) }),
        },
      }),
    };
    const rows = await NotificationModel.find(q)
      .sort({ createdAt: -1 })
      .skip((p.page - 1) * p.limit)
      .limit(p.limit)
      .lean();
    return {
      items: rows.map(dto),
      pagination: page(await NotificationModel.countDocuments(q), p),
      unreadCount: await NotificationModel.countDocuments({ ...personal(r), readAt: null }),
    };
  }),
);
router.post(
  '/notifications/read-all',
  read,
  endpoint(async (r) => {
    await NotificationModel.updateMany(
      { ...personal(r), readAt: null },
      { $set: { readAt: new Date() } },
    );
    publish({ type: 'notification:all-read', userId: String(uid(r)), workspaceId: String(ws(r)) });
    return { read: true };
  }),
);
router.patch(
  '/notifications/:id/read',
  async (r, _res, next) => {
    try {
      if (!r.query.workspaceId && !r.get('x-workspace-id') && !r.body?.workspaceId) {
        const item = found(
          await NotificationModel.findOne({ _id: id.parse(r.params.id), userId: uid(r) }),
        );
        r.headers['x-workspace-id'] = String(item.workspaceId);
      }
      next();
    } catch (e) {
      next(e instanceof z.ZodError ? new AppError('Invalid notification', 400) : e);
    }
  },
  read,
  endpoint(async (r) => {
    const row = found(await NotificationModel.findOne({ ...key(r), ...personal(r) }));
    row.readAt ??= new Date();
    await row.save();
    publish({ type: 'notification:read', userId: String(uid(r)), workspaceId: String(ws(r)) });
    return { id: String(row._id), readAt: row.readAt };
  }),
);
router.get(
  '/notification-deliveries',
  admin,
  endpoint(async (r) => {
    const p = pagination.extend({ status: z.enum(states).optional() }).parse(r.query);
    const q = {
      ...scope(r),
      ...(p.status && { deliveryStatus: p.status }),
      ...(p.search && {
        $or: [
          { title: search(p.search) },
          { channelName: search(p.search) },
          ...(id.safeParse(p.search).success ? [{ _id: p.search }] : []),
        ],
      }),
    };
    const rows = await Delivery.find(q)
      .select(
        'title channelName channelType deliveryStatus attemptCount lastAttemptAt nextRetryAt deliveredAt createdAt lastError retryable attempts',
      )
      .sort({ createdAt: -1 })
      .skip((p.page - 1) * p.limit)
      .limit(p.limit)
      .lean();
    return { items: rows.map(dto), pagination: page(await Delivery.countDocuments(q), p) };
  }),
);
router.post(
  '/notification-deliveries/:id/retry',
  admin,
  restricted,
  endpoint(async (r) => {
    const row = await Delivery.findOneAndUpdate(
      {
        ...key(r),
        deliveryStatus: 'failed',
        retryable: true,
        attemptCount: { $lt: 3 * (config.retries + 1) },
      },
      { $set: { deliveryStatus: 'pending', cycleAttempts: 0, retryable: false } },
    );
    if (!row) throw new AppError('Delivery is not eligible for retry', 409);
    await audit(r, 'delivery.retry', row._id);
    return { status: 'pending' };
  }, 202),
);
router.get(
  '/alerts-metrics',
  read,
  endpoint(async (r) => {
    const group = (key: string) => [{ $group: { _id: key, count: { $sum: 1 } } }];
    const [data] = await Delivery.aggregate([
      { $match: scope(r) },
      {
        $facet: {
          status: group('$deliveryStatus'),
          channels: group('$channelType'),
          severity: group('$notice.severity'),
          volume: [
            {
              $group: {
                _id: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d' } },
                count: { $sum: 1 },
              },
            },
            { $sort: { _id: -1 } },
            { $limit: 60 },
          ],
          accepted: [
            { $match: { deliveryStatus: 'sent' } },
            {
              $group: {
                _id: null,
                duration: { $avg: { $subtract: ['$deliveredAt', '$lastAttemptAt'] } },
              },
            },
          ],
          events: [
            {
              $match: {
                deliveryStatus: { $nin: ['cancelled', 'suppressed'] },
                'notice.eventType': { $ne: 'test' },
              },
            },
            { $group: { _id: '$notice.eventId' } },
            { $count: 'count' },
          ],
        },
      },
    ]);
    const status: Record<string, number> = Object.fromEntries(
      data.status.map((s: { _id: string; count: number }) => [s._id, s.count]),
    );
    const sent = status.sent ?? 0,
      failed = status.failed ?? 0;
    return {
      ...data,
      active: await AlertRuleModel.countDocuments({
        ...scope(r),
        enabled: true,
        triggerType: { $exists: true },
      }),
      eligible: Object.entries(status).reduce(
        (sum, [k, v]) => sum + (['suppressed', 'cancelled'].includes(k) ? 0 : v),
        0,
      ),
      triggered: data.events[0]?.count ?? 0,
      sent,
      failed,
      suppressed: status.suppressed ?? 0,
      rate: sent + failed ? (sent * 100) / (sent + failed) : null,
      average: data.accepted[0]?.duration ?? null,
    };
  }),
);
export default router;
