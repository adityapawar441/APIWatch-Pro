export interface ActivityRow {
  id: string;
  monitorId: string;
  at: string;
  type: 'Incident' | 'Configuration' | 'Status' | 'Check';
  name: string;
  status: string;
  source?: string;
  previous?: string;
}
import type { DateRangeOption, StatusDistribution } from './dashboard';

export interface MonitoringHealthResponse {
  engine: {
    status: 'operational' | 'degraded' | 'unavailable';
    available: boolean;
    database: { status: string; connected: boolean };
    redis: { status: string; connected: boolean };
    activeWorkers: number;
    queueAvailable: boolean;
  };
  workspace: {
    activeMonitors: number;
    scheduledChecks24h: number;
    successfulChecks24h: number;
    failedChecks24h: number;
    infrastructureFailures24h: number;
    avgQueueDelayMs: number | null;
    avgWorkerDurationMs: number | null;
    monitoringCoveragePercent: number | null;
  };
  windowHours: number;
}

export interface MonitoringSummaryResponse {
  activity: ActivityRow[];
  series: {
    points: { at: number; avgMs: number; p95Ms: number; error: number }[];
    codes: import('./dashboard').StatusCodeBucket[];
  };
  workspaceId: string;
  range: DateRangeOption;
  totalMonitors: number;
  statusDistribution: StatusDistribution;
  scheduled: {
    totalChecks: number;
    successfulChecks: number;
    failedChecks: number;
    uptimePercent: number | null;
    errorRatePercent: number | null;
    avgResponseTimeMs: number | null;
    lastSuccessfulCheckAt: string | null;
    lastCheckAt: string | null;
  };
}

export interface MonitorScheduleInfo {
  monitorId: string;
  schedulable: boolean;
  scheduleEnabled: boolean;
  intervalSeconds: number;
  configVersion: number;
  allowScheduledExecution: boolean;
  nextEstimatedCheckAt: string | null;
  nextCheckIsEstimate: boolean;
  lastScheduledAt: string | null;
  lastCheckedAt: string | null;
  queueScheduler: {
    registered: boolean;
    everyMs: number | null;
    nextRunAt: string | null;
  };
}

export interface MonitorMetricsResponse {
  activity: ActivityRow[];
  monitorId: string;
  range: DateRangeOption;
  totalScheduledChecks: number;
  successfulScheduledChecks: number;
  failedScheduledChecks: number;
  latestResponseTimeMs: number | null;
  avgResponseTimeMs: number | null;
  observedUptimePercent: number | null;
  monitoringCoveragePercent: number | null;
  lastSuccessfulCheckAt: string | null;
  nextEstimatedCheckAt: string | null;
  nextCheckIsEstimate: boolean;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  consecutiveFailureThreshold: number;
  consecutiveRecoveryThreshold: number;
  latestScheduledCheck: {
    id: string;
    executionId: string;
    checkedAt: string;
    scheduledAt: string | null;
    statusCode: number | null;
    responseTimeMs: number;
    success: boolean;
    degraded: boolean;
    errorType: string;
    errorMessage: string | null;
    queueDelayMs: number | null;
    workerProcessingDurationMs: number | null;
  } | null;
}
