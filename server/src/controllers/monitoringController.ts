import type { NextFunction, Request, Response } from 'express';
import {
  getMonitorMetrics,
  getWorkspaceMonitoringHealth,
  getWorkspaceMonitoringSummary,
  parseMetricRange,
} from '../services/monitoringMetricsService.js';
import { getMonitorScheduleInfo } from '../services/schedulerService.js';
import { AppError } from '../utilities/appError.js';
import { toObjectId } from '../utilities/database.js';

export async function getHealth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const health = await getWorkspaceMonitoringHealth(req.workspaceContext!.workspace._id);
    res.status(200).json(health);
  } catch (error) {
    next(error);
  }
}

export async function getSummary(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const range = parseMetricRange(req.query.range);
    const summary = await getWorkspaceMonitoringSummary(req.workspaceContext!.workspace._id, range);
    res.status(200).json({ summary });
  } catch (error) {
    next(error);
  }
}

export async function getSchedule(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const monitorId = toObjectId(req.params.id, 'monitorId');
    const schedule = await getMonitorScheduleInfo(monitorId, req.workspaceContext!.workspace._id);
    if (!schedule) {
      throw new AppError('Monitor not found', 404, { code: 'MONITOR_NOT_FOUND' });
    }
    res.status(200).json({ schedule });
  } catch (error) {
    next(error);
  }
}

export async function getMetrics(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const monitorId = toObjectId(req.params.id, 'monitorId');
    const range = parseMetricRange(req.query.range);
    const metrics = await getMonitorMetrics(monitorId, req.workspaceContext!.workspace._id, range);
    if (!metrics) {
      throw new AppError('Monitor not found', 404, { code: 'MONITOR_NOT_FOUND' });
    }
    res.status(200).json({ metrics });
  } catch (error) {
    next(error);
  }
}
