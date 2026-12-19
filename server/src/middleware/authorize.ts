import type { NextFunction, Request, Response } from 'express';
import { hasPermission, type Permission } from '../configuration/permissions.js';
import { WorkspaceMemberModel, WorkspaceModel } from '../models/index.js';
import { AppError } from '../utilities/appError.js';
import { toObjectId } from '../utilities/database.js';

/**
 * Verifies the authenticated user belongs to the workspace identified by `:id`
 * and holds the required workspace-scoped permission.
 */
export function requireWorkspacePermission(permission: Permission) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) {
        throw new AppError('Authentication required', 401, { code: 'AUTH_REQUIRED' });
      }

      const workspaceId = toObjectId(req.params.id ?? '', 'workspaceId');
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

/**
 * Resolves workspace authorization from query string, request body, or `x-workspace-id` header.
 */
export function requireWorkspaceAccess(permission: Permission) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) {
        throw new AppError('Authentication required', 401, { code: 'AUTH_REQUIRED' });
      }

      const fromBody =
        req.body && typeof req.body === 'object' && typeof req.body.workspaceId === 'string'
          ? (req.body.workspaceId as string)
          : undefined;
      const fromQuery =
        typeof req.query.workspaceId === 'string' ? req.query.workspaceId : undefined;
      const fromHeader = req.get('x-workspace-id');
      const rawWorkspaceId = fromBody ?? fromQuery ?? fromHeader;
      if ([fromBody, fromQuery, fromHeader].some((x) => x !== undefined && x !== rawWorkspaceId))
        throw new AppError('Workspace mismatch', 403);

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
