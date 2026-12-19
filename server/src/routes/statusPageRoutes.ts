import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import { z } from 'zod';
import { hasPermission, type Permission } from '../configuration/permissions.js';
import { authenticate } from '../middleware/auth.js';
import { requireWorkspaceAccess } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import {
  AuditLogModel,
  IncidentModel,
  MonitorModel,
  STATUS_PAGE_PUBLICATION_STATUSES,
  StatusPageModel,
  WorkspaceMemberModel,
} from '../models/index.js';
import { AppError } from '../utilities/appError.js';
import { SLUG_PATTERN, toObjectId } from '../utilities/database.js';

const createStatusPageSchema = z
  .object({
    workspaceId: z.string().trim().min(24).max(24),
    name: z.string().trim().min(2).max(120),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(2)
      .max(80)
      .regex(SLUG_PATTERN, 'Slug may only contain lowercase letters, numbers, and hyphens'),
    description: z.string().trim().max(500).default(''),
    monitorIds: z.array(z.string().trim().min(24).max(24)).max(50).default([]),
    publicationStatus: z.enum(STATUS_PAGE_PUBLICATION_STATUSES).default('draft'),
  })
  .strict();

const updateStatusPageSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(500).optional(),
    monitorIds: z.array(z.string().trim().min(24).max(24)).max(50).optional(),
    publicationStatus: z.enum(STATUS_PAGE_PUBLICATION_STATUSES).optional(),
  })
  .strict();

function requireStatusPagePermission(permission: Permission) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const pageId = toObjectId(req.params.id, 'statusPageId');
      const page = await StatusPageModel.findById(pageId).select('workspaceId').lean();
      if (!page) {
        throw new AppError('Status page not found', 404, { code: 'STATUS_PAGE_NOT_FOUND' });
      }
      const membership = await WorkspaceMemberModel.findOne({
        workspaceId: page.workspaceId,
        userId: req.auth!.user._id,
      }).lean();
      if (!membership) {
        throw new AppError('Access denied', 403, { code: 'WORKSPACE_ACCESS_DENIED' });
      }
      if (!hasPermission(membership.role, permission)) {
        throw new AppError('Insufficient permission', 403, { code: 'INSUFFICIENT_PERMISSION' });
      }
      req.workspaceContext = {
        workspaceId: String(page.workspaceId),
        workspace: { _id: page.workspaceId } as never,
        role: membership.role,
      };
      next();
    } catch (error) {
      next(error);
    }
  };
}

export const statusPageRouter = Router();
statusPageRouter.use(authenticate);

statusPageRouter.get('/', requireWorkspaceAccess('status_page:read'), async (req, res, next) => {
  try {
    const pages = await StatusPageModel.find({
      workspaceId: req.workspaceContext!.workspace._id,
    })
      .sort({ createdAt: -1 })
      .lean();
    res.status(200).json({
      items: pages.map((p) => ({
        id: String(p._id),
        workspaceId: String(p.workspaceId),
        name: p.name,
        slug: p.slug,
        description: p.description,
        monitorIds: p.monitorIds.map(String),
        publicationStatus: p.publicationStatus,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      })),
    });
  } catch (error) {
    next(error);
  }
});

statusPageRouter.post(
  '/',
  requireWorkspaceAccess('status_page:manage'),
  validateBody(createStatusPageSchema),
  async (req, res, next) => {
    try {
      const workspaceId = req.workspaceContext!.workspace._id;
      const slugExists = await StatusPageModel.exists({ slug: req.body.slug });
      if (slugExists) {
        throw new AppError('That status page slug is already in use', 409, {
          code: 'SLUG_TAKEN',
        });
      }

      const validMonitors =
        req.body.monitorIds.length > 0
          ? await MonitorModel.find({
              _id: { $in: req.body.monitorIds.map((id: string) => toObjectId(id, 'monitorId')) },
              workspaceId,
              deletedAt: null,
            })
              .select('_id')
              .lean()
          : [];

      const page = await StatusPageModel.create({
        workspaceId,
        name: req.body.name,
        slug: req.body.slug,
        description: req.body.description,
        monitorIds: validMonitors.map((m) => m._id),
        publicationStatus: req.body.publicationStatus,
      });

      await AuditLogModel.create({
        workspaceId,
        performedBy: req.auth!.user._id,
        action: 'status_page.created',
        resourceType: 'status_page',
        resourceId: page._id,
        metadata: { slug: page.slug, publicationStatus: page.publicationStatus },
      });

      res.status(201).json({
        statusPage: {
          id: String(page._id),
          workspaceId: String(page.workspaceId),
          name: page.name,
          slug: page.slug,
          description: page.description,
          monitorIds: page.monitorIds.map(String),
          publicationStatus: page.publicationStatus,
          createdAt: page.createdAt,
          updatedAt: page.updatedAt,
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

statusPageRouter.patch(
  '/:id',
  requireStatusPagePermission('status_page:manage'),
  validateBody(updateStatusPageSchema),
  async (req, res, next) => {
    try {
      const workspaceId = req.workspaceContext!.workspace._id;
      const patch: Record<string, unknown> = {};
      if (req.body.name !== undefined) patch.name = req.body.name;
      if (req.body.description !== undefined) patch.description = req.body.description;
      if (req.body.publicationStatus !== undefined) {
        patch.publicationStatus = req.body.publicationStatus;
      }
      if (Array.isArray(req.body.monitorIds)) {
        const validMonitors = await MonitorModel.find({
          _id: { $in: req.body.monitorIds.map((id: string) => toObjectId(id, 'monitorId')) },
          workspaceId,
          deletedAt: null,
        })
          .select('_id')
          .lean();
        patch.monitorIds = validMonitors.map((m) => m._id);
      }

      const updated = await StatusPageModel.findByIdAndUpdate(
        toObjectId(req.params.id, 'statusPageId'),
        { $set: patch },
        { new: true, runValidators: true },
      ).lean();

      if (!updated) {
        throw new AppError('Status page not found', 404);
      }

      res.status(200).json({
        statusPage: {
          id: String(updated._id),
          workspaceId: String(updated.workspaceId),
          name: updated.name,
          slug: updated.slug,
          description: updated.description,
          monitorIds: updated.monitorIds.map(String),
          publicationStatus: updated.publicationStatus,
          createdAt: updated.createdAt,
          updatedAt: updated.updatedAt,
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

statusPageRouter.delete(
  '/:id',
  requireStatusPagePermission('status_page:manage'),
  async (req, res, next) => {
    try {
      await StatusPageModel.deleteOne({
        _id: toObjectId(req.params.id, 'statusPageId'),
        workspaceId: req.workspaceContext!.workspace._id,
      });
      res.status(200).json({ message: 'Status page deleted' });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * Public read-only status page endpoint.
 * Exposes ONLY published pages and safe service health fields (never URLs with secrets,
 * workspace IDs, member info, or internal credentials).
 */
export const publicStatusRouter = Router();

publicStatusRouter.get('/status/:slug', async (req, res, next) => {
  try {
    const slug = String(req.params.slug ?? '')
      .trim()
      .toLowerCase();
    const page = await StatusPageModel.findOne({ slug, publicationStatus: 'published' }).lean();
    if (!page) {
      throw new AppError('Published status page not found', 404, { code: 'NOT_FOUND' });
    }

    const [monitors, incidents] = await Promise.all([
      MonitorModel.find({
        _id: { $in: page.monitorIds },
        workspaceId: page.workspaceId,
        deletedAt: null,
      })
        .select('name status lastCheckedAt lastResponseTimeMs')
        .lean(),
      IncidentModel.find({
        source: { $ne: 'manual' },
        workspaceId: page.workspaceId,
        monitorId: { $in: page.monitorIds },
        status: { $nin: ['resolved', 'closed'] },
      })
        .sort({ startedAt: -1 })
        .select('title severity status startedAt')
        .lean(),
    ]);

    const anyDown = monitors.some((m) => m.status === 'down');
    const anyDegraded = monitors.some((m) => m.status === 'degraded');

    res.status(200).json({
      statusPage: {
        name: page.name,
        slug: page.slug,
        description: page.description,
        overallStatus: anyDown
          ? 'major_outage'
          : anyDegraded
            ? 'degraded_performance'
            : 'operational',
        services: monitors.map((m) => ({
          name: m.name,
          status: m.status,
          lastCheckedAt: m.lastCheckedAt,
          lastResponseTimeMs: m.lastResponseTimeMs,
        })),
        activeIncidents: incidents.map((inc) => ({
          title: inc.title,
          severity: inc.severity,
          status: inc.status,
          startedAt: inc.startedAt,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});
