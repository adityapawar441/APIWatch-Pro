export type DateRangeOption = '1h' | '24h' | '7d' | '30d';

export type MonitorStatus = 'pending' | 'operational' | 'degraded' | 'down' | 'paused';
export type IncidentSeverity = 'critical' | 'high' | 'medium' | 'low';
export type IncidentStatus = 'open' | 'acknowledged' | 'investigating' | 'monitoring' | 'resolved'|'closed';

export interface MonitorRow {
  id: string;
  name: string;
  url: string;
  method: string;
  status: MonitorStatus;
  lastResponseTimeMs: number | null;
  uptimePercent: number | null;
  lastCheckedAt: string | null;
}

export interface IncidentRow {
  id: string;
  title: string;
  monitorName: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  startedAt: string;
}

export interface StatusDistribution {
  operational: number;
  degraded: number;
  down: number;
  pending: number;
  paused: number;
}

export interface ResponseTimePoint {
  label: string;
  avgMs: number;
  p95Ms: number;
}

export interface UptimeTrendPoint {
  label: string;
  uptime: number;
}

export interface StatusCodeBucket {
  code: string;
  count: number;
  tone: 'success' | 'warning' | 'danger' | 'neutral';
}

export interface WorkspaceDashboardSummary {
  workspaceId: string;
  range: DateRangeOption;
  metrics: {
    totalMonitors: number;
    operationalMonitors: number;
    overallUptimePercent: number | null;
    avgResponseTimeMs: number | null;
    activeIncidents: number;
    errorRatePercent: number | null;
  };
  statusDistribution: StatusDistribution;
  hasMeasurements: boolean;
  recentMonitors: Array<{
    id: string;
    name: string;
    url: string;
    method: string;
    status: MonitorStatus;
    lastResponseTimeMs: number | null;
    lastCheckedAt: string | null;
    uptimePercent: number | null;
  }>;
  recentIncidents: Array<{
    id: string;
    title: string;
    monitorName: string;
    severity: IncidentSeverity;
    status: IncidentStatus;
    startedAt: string;
  }>;
}
