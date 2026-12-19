import type {
  DateRangeOption,
  IncidentRow,
  MonitorRow,
  ResponseTimePoint,
  StatusCodeBucket,
  StatusDistribution,
  UptimeTrendPoint,
} from '../types/dashboard';

/**
 * Strictly synthetic preview data used ONLY when the user explicitly toggles
 * "Preview sample data" on the Overview dashboard. Never treated as real monitoring output.
 */
export interface PreviewDashboardDataset {
  metrics: {
    totalMonitors: number;
    operationalMonitors: number;
    overallUptimePercent: number;
    avgResponseTimeMs: number;
    activeIncidents: number;
    errorRatePercent: number;
  };
  statusDistribution: StatusDistribution;
  responseTimeSeries: ResponseTimePoint[];
  uptimeSeries: UptimeTrendPoint[];
  statusCodes: StatusCodeBucket[];
  monitors: MonitorRow[];
  incidents: IncidentRow[];
}

const LABELS_BY_RANGE: Record<DateRangeOption, string[]> = {
  '1h': ['10:00', '10:10', '10:20', '10:30', '10:40', '10:50', '11:00'],
  '24h': ['00:00', '04:00', '08:00', '12:00', '16:00', '20:00', '23:55'],
  '7d': ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  '30d': ['Wk 1', 'Wk 2', 'Wk 3', 'Wk 4', 'Wk 5', 'Wk 6', 'Today'],
};

export function getPreviewDashboardDataset(range: DateRangeOption): PreviewDashboardDataset {
  const labels = LABELS_BY_RANGE[range];
  const avgValues = [118, 134, 129, 168, 146, 122, 131];
  const p95Values = [245, 290, 260, 410, 320, 255, 272];
  const uptimeValues = [99.98, 99.94, 99.99, 99.65, 99.92, 99.99, 99.97];

  return {
    metrics: {
      totalMonitors: 12,
      operationalMonitors: 10,
      overallUptimePercent: 99.91,
      avgResponseTimeMs: 138,
      activeIncidents: 2,
      errorRatePercent: 0.42,
    },
    statusDistribution: {
      operational: 10,
      degraded: 1,
      down: 1,
      pending: 0,
      paused: 0,
    },
    responseTimeSeries: labels.map((label, idx) => ({
      label,
      avgMs: avgValues[idx] ?? 130,
      p95Ms: p95Values[idx] ?? 280,
    })),
    uptimeSeries: labels.map((label, idx) => ({
      label,
      uptime: uptimeValues[idx] ?? 99.95,
    })),
    statusCodes: [
      { code: '2xx', count: 14820, tone: 'success' },
      { code: '3xx', count: 640, tone: 'neutral' },
      { code: '4xx', count: 295, tone: 'warning' },
      { code: '5xx', count: 64, tone: 'danger' },
    ],
    monitors: [
      {
        id: 'preview-1',
        name: 'Authentication API',
        url: 'https://api.preview.example/auth/health',
        method: 'GET',
        status: 'operational',
        lastResponseTimeMs: 112,
        uptimePercent: 99.99,
        lastCheckedAt: new Date(Date.now() - 45_000).toISOString(),
      },
      {
        id: 'preview-2',
        name: 'Payments Gateway',
        url: 'https://pay.preview.example/v1/status',
        method: 'POST',
        status: 'degraded',
        lastResponseTimeMs: 428,
        uptimePercent: 99.42,
        lastCheckedAt: new Date(Date.now() - 90_000).toISOString(),
      },
      {
        id: 'preview-3',
        name: 'Webhook Dispatcher',
        url: 'https://hooks.preview.example/ping',
        method: 'GET',
        status: 'down',
        lastResponseTimeMs: null,
        uptimePercent: 96.8,
        lastCheckedAt: new Date(Date.now() - 120_000).toISOString(),
      },
      {
        id: 'preview-4',
        name: 'Orders GraphQL API',
        url: 'https://orders.preview.example/graphql',
        method: 'POST',
        status: 'operational',
        lastResponseTimeMs: 164,
        uptimePercent: 99.95,
        lastCheckedAt: new Date(Date.now() - 60_000).toISOString(),
      },
      {
        id: 'preview-5',
        name: 'Public Status Feed',
        url: 'https://status.preview.example/summary.json',
        method: 'GET',
        status: 'operational',
        lastResponseTimeMs: 68,
        uptimePercent: 100.0,
        lastCheckedAt: new Date(Date.now() - 30_000).toISOString(),
      },
    ],
    incidents: [
      {
        id: 'preview-inc-1',
        title: 'Webhook Dispatcher timeout spike',
        monitorName: 'Webhook Dispatcher',
        severity: 'critical',
        status: 'investigating',
        startedAt: new Date(Date.now() - 38 * 60_000).toISOString(),
      },
      {
        id: 'preview-inc-2',
        title: 'Payments Gateway elevated latency',
        monitorName: 'Payments Gateway',
        severity: 'high',
        status: 'monitoring',
        startedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      },
    ],
  };
}
