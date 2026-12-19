import type { MonitorStatus } from './dashboard';

export type HttpMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS';
export type MonitorAuthType = 'none' | 'bearer' | 'basic' | 'api_key';
export type ApiKeyLocation = 'header' | 'query';
export type AssertionType =
  'status_code' | 'response_time_lt' | 'body_contains' | 'json_field_exists' | 'json_field_equals';

export const MONITOR_INTERVAL_OPTIONS = [
  { value: 30, label: '30 seconds' },
  { value: 60, label: '1 minute' },
  { value: 300, label: '5 minutes' },
  { value: 600, label: '10 minutes' },
  { value: 900, label: '15 minutes' },
] as const;

export const HTTP_METHOD_OPTIONS: HttpMethod[] = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];

export interface MonitorHeader {
  key: string;
  value: string;
  redacted?: boolean;
}

export interface MonitorAuthDTO {
  type: MonitorAuthType;
  username: string | null;
  apiKeyName: string | null;
  apiKeyLocation: ApiKeyLocation | null;
  hasSecret: boolean;
}

export interface MonitorAssertion {
  type: AssertionType;
  path?: string | null;
  expectedValue?: string | number | boolean | null;
}

export interface AssertionResult {
  type: string;
  path?: string | null;
  passed: boolean;
  message: string;
}

export interface MonitorDTO {
  uptime24h?: number | null;
  id: string;
  workspaceId: string;
  createdBy: string;
  name: string;
  description: string;
  url: string;
  tags: string[];
  method: HttpMethod;
  headers: MonitorHeader[];
  body: string | null;
  auth: MonitorAuthDTO;
  authorizationConfirmed: boolean;
  allowScheduledExecution: boolean;
  configVersion?: number;
  scheduleEnabled?: boolean;
  intervalSeconds: number;
  timeoutMs: number;
  expectedStatusCode: number;
  expectedStatusCodes: number[];
  responseTimeThresholdMs: number;
  importance: 'low' | 'normal' | 'high' | 'critical';
  performanceIncidents: boolean;
  anomalyThreshold: number;
  consecutiveFailureThreshold: number;
  consecutiveRecoveryThreshold: number;
  consecutiveFailures?: number;
  consecutiveSuccesses?: number;
  followRedirects: boolean;
  maxRedirects: number;
  assertions: MonitorAssertion[];
  status: MonitorStatus;
  isActive: boolean;
  lastCheckedAt: string | null;
  lastScheduledAt?: string | null;
  lastSuccessfulCheckAt?: string | null;
  nextEstimatedCheckAt?: string | null;
  lastResponseTimeMs: number | null;
  lastStatusCode: number | null;
  lastErrorMessage: string | null;
  lastCheckSource: 'manual' | 'scheduled' | null;
  createdAt: string;
  updatedAt: string;
}

export interface MonitorListResponse {
  items: MonitorDTO[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  counts: {
    total: number;
    operational: number;
    degraded: number;
    down: number;
    pending: number;
    paused: number;
  };
}

export interface ManualCheckResult {
  logId: string;
  executionId: string;
  monitorId: string;
  source: 'manual' | 'scheduled';
  status: MonitorStatus;
  success: boolean;
  degraded: boolean;
  statusCode: number | null;
  responseTimeMs: number;
  responseSizeBytes: number | null;
  errorType: string;
  errorMessage: string | null;
  assertionResults: AssertionResult[];
  checkedAt: string;
}

export interface MonitorLogDTO {
  id: string;
  executionId: string;
  source: 'manual' | 'scheduled';
  configVersion?: number;
  scheduledAt?: string | null;
  checkedAt: string;
  responseTimeMs: number;
  workerProcessingDurationMs?: number | null;
  queueDelayMs?: number | null;
  statusCode: number | null;
  success: boolean;
  degraded: boolean;
  isInfrastructureFailure?: boolean;
  errorType: string;
  errorMessage: string | null;
  responseSizeBytes: number | null;
  assertionResults: AssertionResult[];
}

export interface MonitorLogsResponse {
  items: MonitorLogDTO[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface MonitorMutationPayload {
  workspaceId?: string;
  name: string;
  description?: string;
  url: string;
  tags: string[];
  method: HttpMethod;
  headers: Array<{ key: string; value: string }>;
  body?: string | null;
  auth: {
    type: MonitorAuthType;
    username?: string | null;
    apiKeyName?: string | null;
    apiKeyLocation?: ApiKeyLocation;
    secret?: string | null;
    clearSecret?: boolean;
  };
  authorizationConfirmed: boolean;
  allowScheduledExecution: boolean;
  intervalSeconds: number;
  timeoutMs: number;
  expectedStatusCodes: number[];
  responseTimeThresholdMs: number;
  importance: 'low' | 'normal' | 'high' | 'critical';
  performanceIncidents: boolean;
  anomalyThreshold: number;
  consecutiveFailureThreshold: number;
  consecutiveRecoveryThreshold: number;
  followRedirects: boolean;
  maxRedirects: number;
  assertions: MonitorAssertion[];
}
