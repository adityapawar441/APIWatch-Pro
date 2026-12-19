import { clean, endpoint } from '../reports/data.js';
import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { requireWorkspaceAccess } from '../middleware/authorize.js';
import { MonitoringLogModel, MonitorModel } from '../models/index.js';
import { analyticsOptions, getWorkspaceAnalytics } from '../services/analyticsService.js';
import { parseMetricRange } from '../services/monitoringMetricsService.js';
import { AppError } from '../utilities/appError.js';

const RANGE_MS = {
  '1h': 3_600_000,
  '24h': 24 * 3_600_000,
  '7d': 7 * 24 * 3_600_000,
  '30d': 30 * 24 * 3_600_000,
} as const;

function csvEscape(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  // Prevent CSV formula injection when opened in spreadsheet tools.
  const neutralized = /^\s*[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export const analyticsRouter = Router();
analyticsRouter.use(authenticate);

analyticsRouter.get(
  '/overview',
  requireWorkspaceAccess('analytics:read'),
  async (req, res, next) => {
    try {
      const options = analyticsOptions.safeParse(req.query);
      if (!options.success)
        throw new AppError('Invalid analytics range, source or monitor ID', 400);
      const { range, monitorId, source } = options.data;
      const analytics = await getWorkspaceAnalytics(
        req.workspaceContext!.workspace._id,
        range,
        source,
        monitorId,
      );
      res.set('Cache-Control', 'private, no-store');
      res.status(200).json({ analytics });
    } catch (error) {
      next(error);
    }
  },
);

export const reportRouter = Router();
reportRouter.use(authenticate);

reportRouter.get('/export', requireWorkspaceAccess('analytics:read'), async (req, res, next) => {
  try {
    const workspaceId = req.workspaceContext!.workspace._id;
    const range = parseMetricRange(req.query.range);
    const since = new Date(Date.now() - RANGE_MS[range]);

    const [monitors, logs] = await Promise.all([
      MonitorModel.find({ workspaceId, deletedAt: null }).select('name url method').lean(),
      MonitoringLogModel.find({ workspaceId, checkedAt: { $gte: since } })
        .sort({ checkedAt: -1 })
        .limit(5000)
        .lean(),
    ]);

    const monitorMap = new Map(monitors.map((m) => [String(m._id), m]));

    const header = [
      'Timestamp',
      'Monitor',
      'Method',
      'Endpoint',
      'Source',
      'Success',
      'Degraded',
      'HTTP Status',
      'Response Time (ms)',
      'Error Type',
      'Error Message',
    ].join(',');

    const lines = logs.map((log) => {
      const m = monitorMap.get(String(log.monitorId));
      return [
        csvEscape(new Date(log.checkedAt).toISOString()),
        csvEscape(clean(m?.name ?? 'Deleted monitor')),
        csvEscape(m?.method ?? ''),
        csvEscape(endpoint(m?.url ?? '')),
        csvEscape(log.source),
        csvEscape(log.success),
        csvEscape(Boolean(log.degraded)),
        csvEscape(log.statusCode ?? ''),
        csvEscape(log.responseTimeMs),
        csvEscape(log.errorType),
        csvEscape(log.errorType),
      ].join(',');
    });

    const csv = [header, ...lines].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="apiwatch-report-${range}-${new Date().toISOString().slice(0, 10)}.csv"`,
    );
    res.status(200).send(csv);
  } catch (error) {
    next(error);
  }
});
