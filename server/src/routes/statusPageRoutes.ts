import { Router, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import { authenticate } from '../middleware/auth.js';
import { requireWorkspaceAccess } from '../middleware/authorize.js';
import { AuditLogModel, IncidentModel, MonitorModel, StatusPageModel } from '../models/index.js';
import { Maintenance } from '../models/Maintenance.js';
import { api, ws } from './ssl.js';
import { announcement, objectId, pageSchema, slug, windowSchema } from '../types/status.js';
import { snapshot, state } from '../services/publicStatus.js';
import { publish } from '../sockets/bridge.js';
import { AppError } from '../utilities/appError.js';
export const statusPageRouter = Router(),
  maintenanceRouter = Router(),
  publicStatusRouter = Router();
const manage = requireWorkspaceAccess('status_page:manage');
for (const router of [statusPageRouter, maintenanceRouter])
  router.use(authenticate, requireWorkspaceAccess('status_page:read'));
const user = (r: Request) => r.auth!.user._id;
async function page(r: Request, id = r.params.id) {
  const p = await StatusPageModel.findOne({ _id: objectId.parse(id), workspaceId: ws(r) });
  if (!p) throw new AppError('Page not found', 404);
  return p;
}
async function audit(r: Request, id: unknown, action: string) {
  await AuditLogModel.create({
    workspaceId: ws(r),
    performedBy: user(r),
    resourceId: id,
    resourceType: 'status_page',
    action: 'status_page.' + action,
  });
  publish({ type: 'status-page:updated', workspaceId: String(ws(r)) });
}
async function validate(r: Request, ids: unknown[]) {
  if (
    (await MonitorModel.countDocuments({
      _id: { $in: ids },
      workspaceId: ws(r),
      deletedAt: null,
      isDemo: { $ne: true },
    })) !== ids.length
  )
    throw new AppError('Select available workspace services', 400);
}
const dto = (p: InstanceType<typeof StatusPageModel>) => ({ ...p.toObject(), id: String(p._id) });
statusPageRouter.get(
  '/',
  api(async (r) => ({
    items: (await StatusPageModel.find({ workspaceId: ws(r) }).sort({ updatedAt: -1 })).map(dto),
  })),
);
statusPageRouter.get(
  '/options',
  manage,
  api(async (r) => ({
    monitors: await MonitorModel.find({
      workspaceId: ws(r),
      deletedAt: null,
      isDemo: { $ne: true },
    })
      .select('name')
      .lean(),
    incidents: await IncidentModel.find({ workspaceId: ws(r), isDemo: { $ne: true } })
      .sort({ startedAt: -1 })
      .limit(200)
      .select('monitorId incidentNumber title')
      .lean(),
  })),
);
statusPageRouter.get(
  '/:id',
  api(async (r) => ({ statusPage: dto(await page(r)) })),
);
statusPageRouter.get(
  '/:id/preview',
  api(async (r) => ({ statusPage: await snapshot(await page(r), true) })),
);
statusPageRouter.use(manage);
statusPageRouter.post(
  '/',
  api(async (r) => {
    const data = pageSchema.parse(r.body);
    await validate(r, data.monitorIds);
    const p = await StatusPageModel.create({
      ...data,
      workspaceId: ws(r),
      createdBy: user(r),
      updatedBy: user(r),
    });
    await audit(r, p._id, 'created');
    return { statusPage: dto(p) };
  }, 201),
);
statusPageRouter.patch(
  '/:id',
  api(async (r) => {
    const p = await page(r);
    if (p.isPublished) throw new AppError('Unpublish before editing', 409);
    const current = Object.fromEntries(Object.keys(pageSchema.shape).map((k) => [k, p.get(k)]));
    const data = pageSchema.parse({
      ...current,
      workspaceId: String(ws(r)),
      monitorIds: p.monitorIds.map(String),
      ...r.body,
    });
    await validate(r, data.monitorIds);
    p.set({ ...data, workspaceId: ws(r), updatedBy: user(r) });
    p.updates = p.updates.filter((u) => data.monitorIds.includes(String(u.monitorId)));
    await p.save();
    await audit(r, p._id, 'edited');
    return { statusPage: dto(p) };
  }),
);
for (const publishing of [true, false])
  statusPageRouter.post(
    '/:id/' + (publishing ? 'publish' : 'unpublish'),
    api(async (r) => {
      const p = await page(r);
      if (publishing) {
        if (
          r.body.confirm !== true ||
          !p.monitorIds.length ||
          p.monitorIds.length !== p.publicServiceNames.length ||
          !p.organizationName
        )
          throw new AppError('Confirm configured public services', 400);
        await validate(r, p.monitorIds);
        p.publishedAt = new Date();
      }
      p.isPublished = publishing;
      p.publicationStatus = publishing ? 'published' : 'unpublished';
      p.updatedBy = user(r);
      await p.save();
      await audit(r, p._id, p.publicationStatus);
      return { statusPage: dto(p) };
    }),
  );
statusPageRouter.delete(
  '/:id',
  api(async (r) => {
    const p = await page(r);
    await p.deleteOne();
    await Maintenance.deleteMany({ workspaceId: ws(r), pageId: p._id });
    await audit(r, p._id, 'deleted');
    return { deleted: true };
  }),
);
statusPageRouter.post(
  '/:id/incidents',
  api(async (r) => {
    const p = await page(r),
      data = announcement.parse(r.body);
    const incident = await IncidentModel.findOne({
      workspaceId: ws(r),
      _id: data.incidentId,
      monitorId: { $in: p.monitorIds },
      isDemo: { $ne: true },
    }).select('monitorId');
    if (!incident?.monitorId || p.updates.length >= 500)
      throw new AppError('Cannot add this update', 400);
    p.updates.push({
      ...data,
      incidentId: incident._id,
      monitorId: incident.monitorId,
      at: new Date(),
    });
    await p.save();
    await audit(r, p._id, 'incident_added');
    return { saved: true };
  }),
);
statusPageRouter.delete(
  '/:id/incidents/:incident',
  api(async (r) => {
    const p = await page(r);
    p.updates = p.updates.filter((u) => String(u.incidentId) !== r.params.incident);
    await p.save();
    await audit(r, p._id, 'incident_removed');
    return { removed: true };
  }),
);
maintenanceRouter.get(
  '/',
  api(async (r) => ({
    items: await Maintenance.find({ workspaceId: ws(r) })
      .sort({ startTime: -1 })
      .lean(),
  })),
);
maintenanceRouter.use(manage);
for (const create of [true, false])
  maintenanceRouter[create ? 'post' : 'patch'](
    create ? '/' : '/:id',
    api(
      async (r) => {
        const workspaceId = ws(r);
        const w = create
          ? new Maintenance({ workspaceId, createdBy: user(r) })
          : await Maintenance.findOne({ workspaceId, _id: objectId.parse(r.params.id) });
        if (!w) throw new AppError('Window not found', 404);
        const data = windowSchema.parse({
          ...(!create && {
            pageId: String(w.pageId),
            title: w.title,
            publicDescription: w.publicDescription,
            affectedMonitorIds: w.affectedMonitorIds.map(String),
            startTime: w.startTime.toISOString(),
            endTime: w.endTime.toISOString(),
            timezone: w.timezone,
            expectedImpact: w.expectedImpact,
            isPublic: w.isPublic,
          }),
          ...r.body,
        });
        const p = await page(r, data.pageId);
        if (!data.affectedMonitorIds.every((id) => p.monitorIds.some((m) => m.equals(id))))
          throw new AppError('Select services on this page', 400);
        await validate(r, data.affectedMonitorIds);
        w.set({
          ...data,
          updatedBy: user(r),
          status: state(new Date(data.startTime), new Date(data.endTime)),
        });
        await w.save();
        await audit(r, p._id, 'maintenance_saved');
        publish({
          workspaceId: String(workspaceId),
          type:
            w.status === 'Scheduled'
              ? 'maintenance:scheduled'
              : w.status === 'Completed'
                ? 'maintenance:completed'
                : 'maintenance:started',
        });
        return w.toObject();
      },
      create ? 201 : 200,
    ),
  );
maintenanceRouter.delete(
  '/:id',
  api(async (r) => {
    const w = await Maintenance.findOneAndUpdate(
      { workspaceId: ws(r), _id: objectId.parse(r.params.id) },
      { status: 'Cancelled', updatedBy: user(r) },
    );
    if (!w) throw new AppError('Window not found', 404);
    await audit(r, w.pageId, 'maintenance_cancelled');
    return { cancelled: true };
  }),
);
publicStatusRouter.use(rateLimit({ limit: 90, windowMs: 60000 }));
publicStatusRouter.get('/status/:slug/:section(history|incidents|maintenance)?', async (r, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const parsed = slug.safeParse(r.params.slug);
    const p = parsed.success
      ? await StatusPageModel.findOne({
          slug: parsed.data,
          isPublished: true,
          publicationStatus: 'published',
        })
      : null;
    if (!p) {
      res.status(404).json({ message: 'Page unavailable' });
      return;
    }
    const data = await snapshot(p);
    if (
      !(await StatusPageModel.exists({ _id: p._id, isPublished: true, updatedAt: p.updatedAt }))
    ) {
      res.status(404).json({ message: 'Page unavailable' });
      return;
    }
    const s = r.params.section;
    res.json(
      s === 'incidents'
        ? { incidents: data.incidents }
        : s === 'maintenance'
          ? { maintenance: data.maintenance }
          : s === 'history'
            ? { services: data.services }
            : { statusPage: data },
    );
  } catch {
    res.status(503).json({ message: 'Status temporarily unavailable' });
  }
});
