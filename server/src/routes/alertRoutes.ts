import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import { z } from 'zod';
import { hasPermission, type Permission } from '../configuration/permissions.js';
import { authenticate } from '../middleware/auth.js';
import { requireWorkspaceAccess } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import {
  ALERT_CONDITIONS,
  AlertRuleModel,
  AuditLogModel,
  NOTIFICATION_CHANNEL_TYPES,
  NotificationModel,
  WorkspaceMemberModel,
} from '../models/index.js';
import { AppError } from '../utilities/appError.js';
import { toObjectId } from '../utilities/database.js';

const channelSchema = z
  .object({
    type: z.enum(NOTIFICATION_CHANNEL_TYPES),
    target: z.string().trim().min(2).max(254),
    enabled: z.boolean().default(true),
  })
  .strict();

const createAlertRuleSchema = z
  .object({
    workspaceId: z.string().trim().min(24).max(24),
    monitorId: z.string().trim().min(24).max(24).nullable().optional(),
    name: z.string().trim().min(2).max(120),
    condition: z.enum(ALERT_CONDITIONS),
    threshold: z.number().min(0).max(100_000),
    channels: z.array(channelSchema).max(10).default([]),
    cooldownSeconds: z.number().int().min(60).max(86400).default(300),
    enabled: z.boolean().default(true),
  })
  .strict();

const updateAlertRuleSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    condition: z.enum(ALERT_CONDITIONS).optional(),
    threshold: z.number().min(0).max(100_000).optional(),
    channels: z.array(channelSchema).max(10).optional(),
    cooldownSeconds: z.number().int().min(60).max(86400).optional(),
    enabled: z.boolean().optional(),
  })
  .strict();

function requireAlertPermission(permission: Permission) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const ruleId = toObjectId(req.params.id, 'alertRuleId');
      const rule = await AlertRuleModel.findById(ruleId).select('workspaceId').lean();
      if (!rule) {
        throw new AppError('Alert rule not found', 404, { code: 'ALERT_RULE_NOT_FOUND' });
      }
      const membership = await WorkspaceMemberModel.findOne({
        workspaceId: rule.workspaceId,
        userId: req.auth!.user._id,
      }).lean();
      if (!membership) {
        throw new AppError('Access denied', 403, { code: 'WORKSPACE_ACCESS_DENIED' });
      }
      if (!hasPermission(membership.role, permission)) {
        throw new AppError('Insufficient permission', 403, { code: 'INSUFFICIENT_PERMISSION' });
      }
      req.workspaceContext = {
        workspaceId: String(rule.workspaceId),
        workspace: { _id: rule.workspaceId } as never,
        role: membership.role,
      };
      next();
    } catch (error) {
      next(error);
    }
  };
}

export const alertRuleRouter = Router();
alertRuleRouter.use(authenticate);

alertRuleRouter.get('/', requireWorkspaceAccess('monitor:read'), async (req, res, next) => {
  try {
    const rules = await AlertRuleModel.find({
      workspaceId: req.workspaceContext!.workspace._id,
    })
      .sort({ createdAt: -1 })
      .lean();
    res.status(200).json({
      items: rules.map((r) => ({
        id: String(r._id),
        workspaceId: String(r.workspaceId),
        monitorId: r.monitorId ? String(r.monitorId) : null,
        name: r.name,
        condition: r.condition,
        threshold: r.threshold,
        channels: r.channels,
        cooldownSeconds: r.cooldownSeconds,
        enabled: r.enabled,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      })),
    });
  } catch (error) {
    next(error);
  }
});

alertRuleRouter.post(
  '/',
  requireWorkspaceAccess('monitor:create'),
  validateBody(createAlertRuleSchema),
  async (req, res, next) => {
    try {
      const workspaceId = req.workspaceContext!.workspace._id;
      const rule = await AlertRuleModel.create({
        workspaceId,
        monitorId: req.body.monitorId ? toObjectId(req.body.monitorId, 'monitorId') : null,
        name: req.body.name,
        condition: req.body.condition,
        threshold: req.body.threshold,
        channels: req.body.channels,
        cooldownSeconds: req.body.cooldownSeconds,
        enabled: req.body.enabled,
      });

      await AuditLogModel.create({
        workspaceId,
        performedBy: req.auth!.user._id,
        action: 'alert_rule.created',
        resourceType: 'alert_rule',
        resourceId: rule._id,
        metadata: { name: rule.name, condition: rule.condition },
      });

      res.status(201).json({
        rule: {
          id: String(rule._id),
          workspaceId: String(rule.workspaceId),
          monitorId: rule.monitorId ? String(rule.monitorId) : null,
          name: rule.name,
          condition: rule.condition,
          threshold: rule.threshold,
          channels: rule.channels,
          cooldownSeconds: rule.cooldownSeconds,
          enabled: rule.enabled,
          createdAt: rule.createdAt,
          updatedAt: rule.updatedAt,
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

alertRuleRouter.patch(
  '/:id',
  requireAlertPermission('monitor:update'),
  validateBody(updateAlertRuleSchema),
  async (req, res, next) => {
    try {
      const updated = await AlertRuleModel.findByIdAndUpdate(
        toObjectId(req.params.id, 'alertRuleId'),
        { $set: req.body },
        { new: true, runValidators: true },
      ).lean();
      if (!updated) {
        throw new AppError('Alert rule not found', 404);
      }
      res.status(200).json({
        rule: {
          id: String(updated._id),
          workspaceId: String(updated.workspaceId),
          monitorId: updated.monitorId ? String(updated.monitorId) : null,
          name: updated.name,
          condition: updated.condition,
          threshold: updated.threshold,
          channels: updated.channels,
          cooldownSeconds: updated.cooldownSeconds,
          enabled: updated.enabled,
          createdAt: updated.createdAt,
          updatedAt: updated.updatedAt,
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

alertRuleRouter.delete('/:id', requireAlertPermission('monitor:update'), async (req, res, next) => {
  try {
    const id = toObjectId(req.params.id, 'alertRuleId');
    await AlertRuleModel.deleteOne({ _id: id, workspaceId: req.workspaceContext!.workspace._id });
    res.status(200).json({ message: 'Alert rule deleted' });
  } catch (error) {
    next(error);
  }
});

export const notificationRouter = Router();
notificationRouter.use(authenticate);

notificationRouter.get('/', requireWorkspaceAccess('workspace:read'), async (req, res, next) => {
  try {
    const workspaceId = req.workspaceContext!.workspace._id;
    const userId = req.auth!.user._id;
    const [items, unreadCount] = await Promise.all([
      NotificationModel.find({ workspaceId, userId }).sort({ createdAt: -1 }).limit(30).lean(),
      NotificationModel.countDocuments({ workspaceId, userId, readAt: null }),
    ]);
    res.status(200).json({
      unreadCount,
      items: items.map((n) => ({
        id: String(n._id),
        title: n.title,
        message: n.message,
        type: n.type,
        incidentId: n.incidentId ? String(n.incidentId) : null,
        readAt: n.readAt,
        createdAt: n.createdAt,
      })),
    });
  } catch (error) {
    next(error);
  }
});

notificationRouter.post(
  '/read-all',
  requireWorkspaceAccess('workspace:read'),
  async (req, res, next) => {
    try {
      await NotificationModel.updateMany(
        {
          workspaceId: req.workspaceContext!.workspace._id,
          userId: req.auth!.user._id,
          readAt: null,
        },
        { $set: { readAt: new Date() } },
      );
      res.status(200).json({ message: 'All notifications marked as read' });
    } catch (error) {
      next(error);
    }
  },
);

notificationRouter.patch('/:id/read', async (req, res, next) => {
  try {
    const id = toObjectId(req.params.id, 'notificationId');
    const updated = await NotificationModel.findOneAndUpdate(
      { _id: id, userId: req.auth!.user._id },
      { $set: { readAt: new Date() } },
      { new: true },
    ).lean();
    if (!updated) {
      throw new AppError('Notification not found', 404);
    }
    res.status(200).json({ id: String(updated._id), readAt: updated.readAt });
  } catch (error) {
    next(error);
  }
});
