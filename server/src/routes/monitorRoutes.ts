import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import { hasPermission, type Permission } from '../configuration/permissions.js';
import { getMetrics, getSchedule } from '../controllers/monitoringController.js';
import {
  create,
  getById,
  getLogs,
  list,
  pause,
  remove,
  resume,
  runCheck,
  update,
} from '../controllers/monitorController.js';
import { authenticate } from '../middleware/auth.js';
import {
  manualCheckUserRateLimiter,
  manualCheckWorkspaceRateLimiter,
} from '../middleware/rateLimiter.js';
import { validateBody } from '../middleware/validate.js';
import { MonitorModel, WorkspaceMemberModel, WorkspaceModel } from '../models/index.js';
import { AppError } from '../utilities/appError.js';
import { toObjectId } from '../utilities/database.js';
import { createMonitorSchema, updateMonitorSchema } from '../validators/monitorValidators.js';

/**
 * Resolves the workspace context for `/api/v1/monitors*` routes from either:
 *  - `:id` (loading the non-deleted monitor's workspaceId), OR
 *  - explicit `workspaceId` (query / body / `x-workspace-id` header).
 * Always enforces active workspace membership and required RBAC permission server-side.
 */
function requireMonitorPermission(permission: Permission) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) {
        throw new AppError('Authentication required', 401, { code: 'AUTH_REQUIRED' });
      }

      let rawWorkspaceId: string | undefined;

      if (req.params.id) {
        const monitorId = toObjectId(req.params.id, 'monitorId');
        const monitor = await MonitorModel.findOne({ _id: monitorId, deletedAt: null })
          .select('workspaceId')
          .lean();
        if (!monitor) {
          throw new AppError('Monitor not found', 404, { code: 'MONITOR_NOT_FOUND' });
        }
        rawWorkspaceId = String(monitor.workspaceId);
      } else {
        const fromHeader = req.get('x-workspace-id');
        const fromQuery =
          typeof req.query.workspaceId === 'string' ? req.query.workspaceId : undefined;
        const fromBody =
          req.body && typeof req.body === 'object' && typeof req.body.workspaceId === 'string'
            ? (req.body.workspaceId as string)
            : undefined;
        rawWorkspaceId = fromBody ?? fromQuery ?? fromHeader;
      }

      if (!rawWorkspaceId) {
        throw new AppError('workspaceId is required', 400, { code: 'WORKSPACE_REQUIRED' });
      }

      if (
        [req.get('x-workspace-id'), req.query.workspaceId, req.body?.workspaceId].some(
          (v) => v !== undefined && v !== rawWorkspaceId,
        )
      )
        throw new AppError('Workspace mismatch', 403);
      const workspaceId = toObjectId(rawWorkspaceId, 'workspaceId');
      const workspace = await WorkspaceModel.findById(workspaceId);
      if (!workspace) {
        throw new AppError('Workspace not found', 404, { code: 'WORKSPACE_NOT_FOUND' });
      }

      const membership = await WorkspaceMemberModel.findOne({
        workspaceId: workspace._id,
        userId: req.auth.user._id,
      }).lean();

      if (!membership) {
        throw new AppError('You do not have access to this workspace', 403, {
          code: 'WORKSPACE_ACCESS_DENIED',
        });
      }

      if (!hasPermission(membership.role, permission)) {
        throw new AppError('You do not have permission to perform this action', 403, {
          code: 'INSUFFICIENT_PERMISSION',
        });
      }

      req.workspaceContext = {
        workspaceId: String(workspace._id),
        workspace: workspace.toObject(),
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

router.post(
  '/',
  requireMonitorPermission('monitor:create'),
  validateBody(createMonitorSchema),
  create,
);
router.get('/', requireMonitorPermission('monitor:read'), list);
router.get('/:id', requireMonitorPermission('monitor:read'), getById);
router.patch(
  '/:id',
  requireMonitorPermission('monitor:update'),
  validateBody(updateMonitorSchema),
  update,
);
router.delete('/:id', requireMonitorPermission('monitor:delete'), remove);
router.post('/:id/pause', requireMonitorPermission('monitor:update'), pause);
router.post('/:id/resume', requireMonitorPermission('monitor:update'), resume);
router.post(
  '/:id/check',
  requireMonitorPermission('monitor:update'),
  manualCheckUserRateLimiter,
  manualCheckWorkspaceRateLimiter,
  runCheck,
);
router.get('/:id/logs', requireMonitorPermission('monitor:read'), getLogs);
router.get('/:id/schedule', requireMonitorPermission('monitor:read'), getSchedule);
router.get('/:id/metrics', requireMonitorPermission('analytics:read'), getMetrics);

export default router;
