import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import { hasPermission, type Permission } from '../configuration/permissions.js';
import { getHealth, getSummary } from '../controllers/monitoringController.js';
import { authenticate } from '../middleware/auth.js';
import { WorkspaceMemberModel, WorkspaceModel } from '../models/index.js';
import { AppError } from '../utilities/appError.js';
import { toObjectId } from '../utilities/database.js';

function requireQueryWorkspacePermission(permission: Permission) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) {
        throw new AppError('Authentication required', 401, { code: 'AUTH_REQUIRED' });
      }

      const rawWorkspaceId =
        (typeof req.query.workspaceId === 'string' ? req.query.workspaceId : undefined) ??
        req.get('x-workspace-id');

      if (!rawWorkspaceId) {
        throw new AppError('workspaceId is required', 400, { code: 'WORKSPACE_REQUIRED' });
      }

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

router.get('/health', requireQueryWorkspacePermission('workspace:read'), getHealth);
router.get('/summary', requireQueryWorkspacePermission('analytics:read'), getSummary);

export default router;
