import { clean, endpoint } from '../reports/data.js';
import tls from 'node:tls';
import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { requireWorkspaceAccess } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { MonitoringLogModel, MonitorModel } from '../models/index.js';
import { analyticsOptions, getWorkspaceAnalytics } from '../services/analyticsService.js';
import { parseMetricRange } from '../services/monitoringMetricsService.js';
import { AppError } from '../utilities/appError.js';
import { validateOutboundTarget } from '../utilities/ssrfGuard.js';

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

const sslCheckSchema = z
  .object({
    url: z.string().trim().min(8).max(2048),
  })
  .strict();

export const sslRouter = Router();
sslRouter.use(authenticate);

sslRouter.post('/check', validateBody(sslCheckSchema), async (req, res, next) => {
  try {
    const rawUrl = req.body.url as string;
    const target = await validateOutboundTarget(rawUrl);

    if (target.url.protocol !== 'https:') {
      throw new AppError('SSL inspection requires an HTTPS URL', 400, { code: 'HTTPS_REQUIRED' });
    }

    const info = await new Promise<{
      host: string;
      authorized: boolean;
      subject: string;
      issuer: string;
      validFrom: string;
      validTo: string;
      daysRemaining: number;
      protocol: string | null;
    }>((resolve, reject) => {
      const socket = tls.connect(
        {
          host: target.resolvedAddress,
          port: target.port,
          servername: target.hostname,
          rejectUnauthorized: false,
          timeout: 8000,
        },
        () => {
          const cert = socket.getPeerCertificate();
          const authorized = socket.authorized;
          const protocol = socket.getProtocol();
          socket.end();

          if (!cert || !cert.valid_to) {
            reject(new AppError('No TLS certificate presented by server', 502));
            return;
          }

          const validToDate = new Date(cert.valid_to);
          const daysRemaining = Math.floor(
            (validToDate.getTime() - Date.now()) / (24 * 60 * 60 * 1000),
          );

          resolve({
            host: target.hostname,
            authorized,
            subject: String(cert.subject?.CN ?? target.hostname),
            issuer: String(cert.issuer?.O ?? cert.issuer?.CN ?? 'Unknown'),
            validFrom: new Date(cert.valid_from).toISOString(),
            validTo: validToDate.toISOString(),
            daysRemaining,
            protocol,
          });
        },
      );

      socket.on('timeout', () => {
        socket.destroy();
        reject(new AppError('TLS handshake timed out', 504));
      });
      socket.on('error', () => {
        reject(new AppError('Unable to complete TLS handshake with host', 502));
      });
    });

    res.status(200).json({ certificate: info });
  } catch (error) {
    next(error);
  }
});
