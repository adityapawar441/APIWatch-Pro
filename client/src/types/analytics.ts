import type { StatusCodeBucket } from './dashboard';

export interface Analytics {
  start: number;
  end: number;
  bucketMs: number;
  monitors: { name: string; id: string }[];
  summary: {
    totalChecks: number;
    successfulChecks: number;
    failedChecks: number;
    timeoutChecks: number;
    totalScheduledChecks: number;
    manualChecks: number;
    infrastructureFailures: number;
    uptimePercent: number | null;
    errorRatePercent: number | null;
    timeoutRatePercent: number | null;
    avgResponseTimeMs: number | null;
    minResponseTimeMs: number | null;
    maxResponseTimeMs: number | null;
    medianResponseTimeMs: number | null;
    p50ResponseTimeMs: number | null;
    p95ResponseTimeMs: number | null;
    p99ResponseTimeMs: number | null;
    standardDeviationMs: number | null;
    monitoringCoveragePercent: number | null;
    estimatedDowntimeSeconds: number | null;
    expectedChecks: number | null;
    latencyChangePercent: number | null;
    uptimeChangePoints: number | null;
    anomalyCount: number;
    readyMonitors: number;
  };
  samples: {
    at: number;
    ms: number;
    baseline: number | null;
    threshold: number | null;
    gap: boolean;
  }[];
  responseTimeSeries: {
    at: number;
    avgMs: number;
    p50Ms: number;
    p95Ms: number;
    p99Ms: number;
    uptime: number;
    errorRate: number;
    checks: number;
    baseline: number | null;
    threshold: number | null;
  }[];
  statusCodes: StatusCodeBucket[];
  anomalies: {
    id: string;
    monitorId: string;
    monitorName: string;
    at: number;
    type: 'latency_spike' | 'sustained_degradation' | 'error_rate_surge';
    severity: 'low' | 'medium' | 'high';
    observedValue: number;
    baselineValue: number;
    threshold: number;
    message: string;
  }[];
}
