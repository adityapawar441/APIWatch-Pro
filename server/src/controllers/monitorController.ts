import type { NextFunction, Request, Response } from 'express';
import { AuditLogModel, type MonitorStatus, MONITOR_STATUSES } from '../models/index.js';
import { executeManualHealthCheck } from '../services/healthCheckService.js';
import {
  createMonitor,
  getMonitorById,
  listMonitorLogs,
  listMonitors,
  pauseMonitor,
  resumeMonitor,
  softDeleteMonitor,
  updateMonitor,
} from '../services/monitorService.js';
import { toObjectId } from '../utilities/database.js';
import type { CreateMonitorInput, UpdateMonitorInput } from '../validators/monitorValidators.js';

function parsePagination(req: Request, defaultLimit = 10, maxLimit = 50) {
  const rawPage = Number(req.query.page ?? '1');
  const rawLimit = Number(req.query.limit ?? String(defaultLimit));
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const limit =
    Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, maxLimit) : defaultLimit;
  return { page, limit };
}

export async function create(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const monitor = await createMonitor(
      req.workspaceContext!.workspace._id,
      req.auth!.user._id,
      req.body as CreateMonitorInput,
    );
    res.status(201).json({ monitor });
  } catch (error) {
    next(error);
  }
}

export async function list(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { page, limit } = parsePagination(req, 10, 50);
    const rawStatus = typeof req.query.status === 'string' ? req.query.status : undefined;
    const status =
      rawStatus && (MONITOR_STATUSES as readonly string[]).includes(rawStatus)
        ? (rawStatus as MonitorStatus)
        : undefined;

    const rawSortBy = typeof req.query.sortBy === 'string' ? req.query.sortBy : 'createdAt';
    const sortBy = rawSortBy === 'name' || rawSortBy === 'responseTime' ? rawSortBy : 'createdAt';
    const sortOrder = req.query.sortOrder === 'asc' ? 'asc' : 'desc';

    const result = await listMonitors(req.workspaceContext!.workspace._id, {
      page,
      limit,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      status,
      method: typeof req.query.method === 'string' ? req.query.method : undefined,
      tag: typeof req.query.tag === 'string' ? req.query.tag : undefined,
      sortBy,
      sortOrder,
    });

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function getById(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const monitorId = toObjectId(req.params.id, 'monitorId');
    const monitor = await getMonitorById(monitorId, req.workspaceContext!.workspace._id);
    res.status(200).json({ monitor });
  } catch (error) {
    next(error);
  }
}

export async function update(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const monitorId = toObjectId(req.params.id, 'monitorId');
    const monitor = await updateMonitor(
      monitorId,
      req.workspaceContext!.workspace._id,
      req.auth!.user._id,
      req.body as UpdateMonitorInput,
    );
    res.status(200).json({ monitor });
  } catch (error) {
    next(error);
  }
}

export async function remove(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const monitorId = toObjectId(req.params.id, 'monitorId');
    await softDeleteMonitor(monitorId, req.workspaceContext!.workspace._id, req.auth!.user._id);
    res.status(200).json({ message: 'Monitor deleted successfully' });
  } catch (error) {
    next(error);
  }
}

export async function pause(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const monitorId = toObjectId(req.params.id, 'monitorId');
    const monitor = await pauseMonitor(
      monitorId,
      req.workspaceContext!.workspace._id,
      req.auth!.user._id,
    );
    res.status(200).json({ monitor });
  } catch (error) {
    next(error);
  }
}

export async function resume(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const monitorId = toObjectId(req.params.id, 'monitorId');
    const monitor = await resumeMonitor(
      monitorId,
      req.workspaceContext!.workspace._id,
      req.auth!.user._id,
    );
    res.status(200).json({ monitor });
  } catch (error) {
    next(error);
  }
}

export async function runCheck(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const monitorId = toObjectId(req.params.id, 'monitorId');
    const workspaceId = req.workspaceContext!.workspace._id;

    await AuditLogModel.create({
      workspaceId,
      performedBy: req.auth!.user._id,
      action: 'monitor.manual_check',
      resourceType: 'monitor',
      resourceId: monitorId,
      metadata: { source: 'manual' },
    });

    const result = await executeManualHealthCheck(String(monitorId), String(workspaceId));
    res.status(200).json({ result });
  } catch (error) {
    next(error);
  }
}

export async function getLogs(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const monitorId = toObjectId(req.params.id, 'monitorId');
    const { page, limit } = parsePagination(req, 20, 100);
    const result = await listMonitorLogs(
      monitorId,
      req.workspaceContext!.workspace._id,
      page,
      limit,
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}
