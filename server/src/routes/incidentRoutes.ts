import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import { z } from 'zod';
import { hasPermission, type Permission } from '../configuration/permissions.js';
import { authenticate } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { rateLimit } from 'express-rate-limit';
import {
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  IncidentModel,
  WorkspaceMemberModel,
  WorkspaceModel,
} from '../models/index.js';
import { createManual, updateIncident } from '../services/incidentService.js';
import {
  analytics,
  detail,
  filters,
  listIncidents,
  oid,
  options,
} from '../services/incidentQueries.js';
import { AppError } from '../utilities/appError.js';
import { toObjectId } from '../utilities/database.js';
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine(
      (v) =>
        !/<\/?[a-z][^>]*>|bearer\s+\S+|(?:api[_-]?key|authorization|password|secret|token)\s*[:=]|https?:\/\/[^\s/]+@/i.test(
          v,
        ),
      'Enter plain text without credentials or markup',
    );
const postmortem = {
  rootCause: text(2000).optional(),
  resolutionSummary: text(2000).optional(),
  correctiveActions: text(2000).optional(),
  preventiveActions: text(2000).optional(),
  followUp: text(2000).optional(),
};
const version = z.int().nonnegative().optional();
const assignedTo = oid.nullable();
const severity = z.enum(INCIDENT_SEVERITIES);
const patch = z.strictObject({
  ...postmortem,
  version,
  assignedTo: assignedTo.optional(),
  severity: severity.optional(),
  status: z.enum(INCIDENT_STATUSES).optional(),
  note: text(1000).optional(),
  investigation: text(1000).optional(),
});
const create = z.strictObject({
  workspaceId: oid.optional(),
  monitorId: oid,
  title: text(160).refine((s) => s.length >= 3),
  description: text(2000).optional(),
  severity: severity.default('medium'),
  requestId: z.uuid().optional(),
});
function requireIncidentPermission(permission: Permission) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) {
        throw new AppError('Authentication required', 401, { code: 'AUTH_REQUIRED' });
      }
      let rawWorkspaceId: string | undefined;
      if (req.params.id) {
        const incidentId = toObjectId(req.params.id, 'incidentId');
        const inc = await IncidentModel.findById(incidentId).select('workspaceId').lean();
        if (!inc) {
          throw new AppError('Incident not found', 404, { code: 'INCIDENT_NOT_FOUND' });
        }
        rawWorkspaceId = String(inc.workspaceId);
      } else {
        rawWorkspaceId =
          (typeof req.query.workspaceId === 'string' ? req.query.workspaceId : undefined) ??
          req.get('x-workspace-id') ??
          req.body?.workspaceId;
      }
      if (!rawWorkspaceId) {
        throw new AppError('workspaceId is required', 400, { code: 'WORKSPACE_REQUIRED' });
      }
      const workspaceId = toObjectId(rawWorkspaceId, 'workspaceId');
      const membership = await WorkspaceMemberModel.findOne({
        workspaceId,
        userId: req.auth.user._id,
      }).lean();
      if (!membership) {
        throw new AppError('You do not have access to this workspace', 403, {
          code: 'WORKSPACE_ACCESS_DENIED',
        });
      }
      if (!hasPermission(membership.role, permission)) {
        throw new AppError('Insufficient permission', 403, { code: 'INSUFFICIENT_PERMISSION' });
      }
      const workspace = await WorkspaceModel.findById(workspaceId).lean();
      if (!workspace) throw new AppError('Workspace not found', 404);
      const supplied = [req.query.workspaceId, req.get('x-workspace-id'), req.body?.workspaceId];
      if (supplied.some((value) => value !== undefined && value !== String(workspaceId)))
        throw new AppError('Workspace mismatch', 403);
      req.workspaceContext = {
        workspaceId: String(workspaceId),
        workspace,
        role: membership.role,
      };
      next();
    } catch (error) {
      next(error);
    }
  };
}

const router = Router();
router.use(authenticate);

const read = requireIncidentPermission('incident:read'),
  manage = requireIncidentPermission('incident:manage');
router.use(
  rateLimit({
    windowMs: 60000,
    limit: 240,
    keyGenerator: (req) => req.auth!.userId,
    standardHeaders: true,
    legacyHeaders: false,
  }),
);
const write = rateLimit({
  windowMs: 60000,
  limit: 60,
  keyGenerator: (req) => req.auth!.userId,
  standardHeaders: true,
  legacyHeaders: false,
});
function endpoint(fn: (req: Request) => Promise<unknown>, status = 200) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      res
        .set('Cache-Control', 'private, no-store')
        .status(status)
        .json(await fn(req));
    } catch (error) {
      next(error);
    }
  };
}
const ws = (req: Request) => req.workspaceContext!.workspace._id;
const id = (req: Request) => toObjectId(req.params.id, 'incidentId');
function query(req: Request) {
  const parsed = filters.safeParse(req.query);
  if (!parsed.success) throw new AppError('Invalid incident filters or pagination', 400);
  return parsed.data;
}
router.get(
  '/',
  read,
  endpoint((req) => listIncidents(ws(req), query(req))),
);
router.get(
  '/options',
  read,
  endpoint((req) => options(ws(req))),
);
router.get(
  ['/analytics', '/summary'],
  read,
  endpoint((req) => analytics(ws(req), query(req))),
);
router.post(
  '/',
  write,
  manage,
  validateBody(create),
  endpoint(
    async (req) => ({ incident: await createManual(ws(req), req.auth!.user._id, req.body) }),
    201,
  ),
);
router.get(
  '/:id',
  read,
  endpoint(async (req) => ({ incident: await detail(ws(req), id(req)) })),
);
router.get(
  '/:id/timeline',
  read,
  endpoint(async (req) => ({ timeline: (await detail(ws(req), id(req))).timeline })),
);
const change = (status?: 'acknowledged' | 'resolved' | 'closed') =>
  endpoint(async (req) => ({
    incident: await updateIncident(id(req), ws(req), req.auth!.user._id, {
      ...req.body,
      ...(status && { status }),
    }),
  }));
router.patch('/:id', write, manage, validateBody(patch), change());
router.post(
  '/:id/acknowledge',
  write,
  manage,
  validateBody(z.strictObject({ version })),
  change('acknowledged'),
);
router.post(
  '/:id/assign',
  write,
  manage,
  validateBody(z.strictObject({ version, assignedTo })),
  change(),
);
router.post(
  '/:id/comments',
  write,
  manage,
  validateBody(z.strictObject({ version, comment: text(1000) })),
  change(),
);
router.post(
  '/:id/resolve',
  write,
  manage,
  validateBody(z.strictObject({ version, ...postmortem })),
  change('resolved'),
);
router.post(
  '/:id/close',
  write,
  manage,
  validateBody(z.strictObject({ version })),
  change('closed'),
);
export default router;
