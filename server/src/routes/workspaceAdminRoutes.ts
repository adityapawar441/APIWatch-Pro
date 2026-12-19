import { publish } from '../sockets/bridge.js';
import { Router } from 'express';
import { z } from 'zod';
import { canAssignRole } from '../configuration/permissions.js';
import { authenticate } from '../middleware/auth.js';
import { requireWorkspacePermission } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import {
  AuditLogModel,
  UserModel,
  WORKSPACE_ROLES,
  WorkspaceMemberModel,
  type WorkspaceRole,
} from '../models/index.js';
import { AppError } from '../utilities/appError.js';
import { toObjectId } from '../utilities/database.js';

const addMemberSchema = z
  .object({
    email: z.string().trim().toLowerCase().email(),
    role: z.enum(WORKSPACE_ROLES).refine((r) => r !== 'owner', {
      message: 'Owner role cannot be assigned directly',
    }),
  })
  .strict();

const updateMemberRoleSchema = z
  .object({
    role: z.enum(WORKSPACE_ROLES).refine((r) => r !== 'owner', {
      message: 'Owner role cannot be assigned directly',
    }),
  })
  .strict();

const router = Router({ mergeParams: true });
router.use(authenticate);

router.post(
  '/:id/members',
  requireWorkspacePermission('member:manage'),
  validateBody(addMemberSchema),
  async (req, res, next) => {
    try {
      const workspaceId = req.workspaceContext!.workspace._id;
      const actorRole = req.workspaceContext!.role;
      const targetRole = req.body.role as WorkspaceRole;

      if (!canAssignRole(actorRole, targetRole)) {
        throw new AppError('You cannot assign this role', 403, { code: 'ROLE_ESCALATION_DENIED' });
      }

      const targetUser = await UserModel.findOne({ email: req.body.email }).lean();
      if (!targetUser) {
        throw new AppError('No registered account found with that email address', 404, {
          code: 'USER_NOT_FOUND',
        });
      }

      const existing = await WorkspaceMemberModel.exists({ workspaceId, userId: targetUser._id });
      if (existing) {
        throw new AppError('User is already a member of this workspace', 409, {
          code: 'MEMBER_EXISTS',
        });
      }

      const member = await WorkspaceMemberModel.create({
        workspaceId,
        userId: targetUser._id,
        role: targetRole,
        joinedAt: new Date(),
      });

      publish({ type: 'workspace:membership-changed', workspaceId: String(workspaceId) });
      await AuditLogModel.create({
        workspaceId,
        performedBy: req.auth!.user._id,
        action: 'member.added',
        resourceType: 'member',
        resourceId: member._id,
        metadata: { email: targetUser.email, role: targetRole },
      });

      res.status(201).json({
        member: {
          id: String(member._id),
          userId: String(targetUser._id),
          name: targetUser.name,
          email: targetUser.email,
          avatar: targetUser.avatar,
          role: member.role,
          joinedAt: member.joinedAt,
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

router.patch(
  '/:id/members/:memberId',
  requireWorkspacePermission('member:manage'),
  validateBody(updateMemberRoleSchema),
  async (req, res, next) => {
    try {
      const workspaceId = req.workspaceContext!.workspace._id;
      const actorRole = req.workspaceContext!.role;
      const memberId = toObjectId(req.params.memberId, 'memberId');
      const nextRole = req.body.role as WorkspaceRole;

      const member = await WorkspaceMemberModel.findOne({ _id: memberId, workspaceId });
      if (!member) {
        throw new AppError('Member not found', 404, { code: 'MEMBER_NOT_FOUND' });
      }
      if (member.role === 'owner') {
        throw new AppError('Owner role cannot be modified', 403, { code: 'OWNER_PROTECTED' });
      }
      if (!canAssignRole(actorRole, nextRole) || !canAssignRole(actorRole, member.role)) {
        throw new AppError('You cannot modify this member role', 403, {
          code: 'ROLE_ESCALATION_DENIED',
        });
      }

      const previousRole = member.role;
      member.role = nextRole;
      await member.save();

      publish({ type: 'workspace:membership-changed', workspaceId: String(workspaceId) });
      await AuditLogModel.create({
        workspaceId,
        performedBy: req.auth!.user._id,
        action: 'member.role_updated',
        resourceType: 'member',
        resourceId: member._id,
        metadata: { previousRole, nextRole },
      });

      res.status(200).json({ id: String(member._id), role: member.role });
    } catch (error) {
      next(error);
    }
  },
);

router.delete(
  '/:id/members/:memberId',
  requireWorkspacePermission('member:manage'),
  async (req, res, next) => {
    try {
      const workspaceId = req.workspaceContext!.workspace._id;
      const actorRole = req.workspaceContext!.role;
      const memberId = toObjectId(req.params.memberId, 'memberId');

      const member = await WorkspaceMemberModel.findOne({ _id: memberId, workspaceId });
      if (!member) {
        throw new AppError('Member not found', 404, { code: 'MEMBER_NOT_FOUND' });
      }
      if (member.role === 'owner') {
        throw new AppError('Workspace owner cannot be removed', 403, { code: 'OWNER_PROTECTED' });
      }
      if (!canAssignRole(actorRole, member.role)) {
        throw new AppError('You cannot remove this member', 403, {
          code: 'ROLE_ESCALATION_DENIED',
        });
      }

      await WorkspaceMemberModel.deleteOne({ _id: member._id });

      publish({ type: 'workspace:membership-changed', workspaceId: String(workspaceId) });
      await AuditLogModel.create({
        workspaceId,
        performedBy: req.auth!.user._id,
        action: 'member.removed',
        resourceType: 'member',
        resourceId: member._id,
        metadata: { removedRole: member.role },
      });

      res.status(200).json({ message: 'Member removed from workspace' });
    } catch (error) {
      next(error);
    }
  },
);

router.get(
  '/:id/audit-logs',
  requireWorkspacePermission('workspace:update'),
  async (req, res, next) => {
    try {
      const workspaceId = req.workspaceContext!.workspace._id;
      const rawPage = Number(req.query.page ?? '1');
      const rawLimit = Number(req.query.limit ?? '25');
      const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
      const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 25;
      const skip = (page - 1) * limit;

      const [logs, total] = await Promise.all([
        AuditLogModel.find({ workspaceId })
          .sort({ timestamp: -1 })
          .skip(skip)
          .limit(limit)
          .populate<{ performedBy: { name: string; email: string } | null }>(
            'performedBy',
            'name email',
          )
          .lean(),
        AuditLogModel.countDocuments({ workspaceId }),
      ]);

      res.status(200).json({
        items: logs.map((l) => ({
          id: String(l._id),
          action: l.action,
          resourceType: l.resourceType,
          resourceId: l.resourceId ? String(l.resourceId) : null,
          performedBy: l.performedBy
            ? { name: l.performedBy.name, email: l.performedBy.email }
            : null,
          metadata: l.metadata,
          timestamp: l.timestamp,
        })),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

export default router;
