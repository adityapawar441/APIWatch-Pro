import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import { z } from 'zod';
import { hasPermission, type Permission } from '../configuration/permissions.js';
import { authenticate } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  IncidentModel,
  WorkspaceMemberModel,
  type IncidentSeverity,
  type IncidentStatus,
} from '../models/index.js';
import { getIncidentById, listIncidents, updateIncident } from '../services/incidentService.js';
import { AppError } from '../utilities/appError.js';
import { toObjectId } from '../utilities/database.js';

const updateIncidentSchema = z
  .object({
    status: z.enum(INCIDENT_STATUSES).optional(),
    severity: z.enum(INCIDENT_SEVERITIES).optional(),
    note: z.string().trim().max(1000).optional(),
    assignedTo: z.string().trim().min(24).max(24).nullable().optional(),
  })
  .strict();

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
          req.get('x-workspace-id');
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
      req.workspaceContext = {
        workspaceId: String(workspaceId),
        workspace: { _id: workspaceId } as never,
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

router.get('/', requireIncidentPermission('incident:read'), async (req, res, next) => {
  try {
    const rawPage = Number(req.query.page ?? '1');
    const rawLimit = Number(req.query.limit ?? '20');
    const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 50) : 20;
    const status =
      typeof req.query.status === 'string' &&
      (INCIDENT_STATUSES as readonly string[]).includes(req.query.status)
        ? (req.query.status as IncidentStatus)
        : undefined;
    const severity =
      typeof req.query.severity === 'string' &&
      (INCIDENT_SEVERITIES as readonly string[]).includes(req.query.severity)
        ? (req.query.severity as IncidentSeverity)
        : undefined;

    const result = await listIncidents(req.workspaceContext!.workspace._id, {
      status,
      severity,
      page,
      limit,
    });
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
});

router.get('/:id', requireIncidentPermission('incident:read'), async (req, res, next) => {
  try {
    const incident = await getIncidentById(
      toObjectId(req.params.id, 'incidentId'),
      req.workspaceContext!.workspace._id,
    );
    res.status(200).json({ incident });
  } catch (error) {
    next(error);
  }
});

router.patch(
  '/:id',
  requireIncidentPermission('incident:manage'),
  validateBody(updateIncidentSchema),
  async (req, res, next) => {
    try {
      const incident = await updateIncident(
        toObjectId(req.params.id, 'incidentId'),
        req.workspaceContext!.workspace._id,
        req.auth!.user._id,
        req.body,
      );
      res.status(200).json({ incident });
    } catch (error) {
      next(error);
    }
  },
);

export default router;
