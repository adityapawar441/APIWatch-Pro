import { Schema, model, type Document, type Model, type Types } from 'mongoose';
import { env } from '../configuration/env.js';
import { applySafeSerialization } from '../utilities/database.js';

export const MONITORING_ERROR_TYPES = [
  'none',
  'timeout',
  'dns_error',
  'connection_refused',
  'tls_error',
  'http_error',
  'assertion_failed',
  'response_too_large',
  'ssrf_blocked',
  'slow_response',
  'network_error',
  'unknown',
] as const;
export type MonitoringErrorType = (typeof MONITORING_ERROR_TYPES)[number];

export interface IAssertionResult {
  type: string;
  path?: string | null;
  passed: boolean;
  message: string;
}

/**
 * Stored in a separate collection from Monitor to prevent unbounded document growth.
 * Raw logs expire via the TTL index on `checkedAt` (configured by MONITORING_LOG_RETENTION_DAYS).
 * Long-term reporting requires aggregating raw logs into `MetricAggregate` prior to expiry.
 */
export interface IMonitoringLog {
  workspaceId: Types.ObjectId;
  monitorId: Types.ObjectId;
  executionId: string;
  source: 'manual' | 'scheduled';
  applied?: boolean;
  intervalSeconds?: number;
  configVersion: number;
  scheduledAt: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  checkedAt: Date;
  responseTimeMs: number;
  workerProcessingDurationMs: number | null;
  queueDelayMs: number | null;
  statusCode: number | null;
  success: boolean;
  degraded: boolean;
  isInfrastructureFailure: boolean;
  errorType: MonitoringErrorType;
  errorMessage: string | null;
  responseSizeBytes: number | null;
  assertionResults: IAssertionResult[];
  previousStatus?: string;
  changedTo?: string;
  isDemo: boolean;
}

export type MonitoringLogDocument = IMonitoringLog & Document;

const assertionResultSchema = new Schema<IAssertionResult>(
  {
    type: { type: String, required: true },
    path: { type: String, default: null },
    passed: { type: Boolean, required: true },
    message: { type: String, required: true, maxlength: 300 },
  },
  { _id: false },
);

const monitoringLogSchema = new Schema<IMonitoringLog>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: [true, 'workspaceId is required'],
    },
    monitorId: {
      type: Schema.Types.ObjectId,
      ref: 'Monitor',
      required: [true, 'monitorId is required'],
    },
    executionId: {
      type: String,
      required: [true, 'executionId is required'],
      unique: true, // Prevents duplicate persistence when jobs are retried
      trim: true,
      maxlength: [128, 'executionId must not exceed 128 characters'],
    },
    source: {
      type: String,
      enum: ['manual', 'scheduled'],
      default: 'manual',
    },
    applied: Boolean,
    intervalSeconds: { type: Number, min: 1 },
    configVersion: {
      type: Number,
      default: 1,
      min: 1,
    },
    scheduledAt: {
      type: Date,
      default: null,
    },
    startedAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    checkedAt: {
      type: Date,
      required: [true, 'checkedAt is required'],
      default: Date.now,
    },
    responseTimeMs: {
      type: Number,
      required: [true, 'responseTimeMs is required'],
      min: [0, 'responseTimeMs cannot be negative'],
    },
    workerProcessingDurationMs: {
      type: Number,
      default: null,
      min: 0,
    },
    queueDelayMs: {
      type: Number,
      default: null,
      min: 0,
    },
    statusCode: {
      type: Number,
      default: null,
      min: [100, 'statusCode must be between 100 and 599'],
      max: [599, 'statusCode must be between 100 and 599'],
    },
    success: {
      type: Boolean,
      required: [true, 'success flag is required'],
    },
    degraded: {
      type: Boolean,
      default: false,
    },
    isInfrastructureFailure: {
      type: Boolean,
      default: false,
    },
    errorType: {
      type: String,
      enum: {
        values: MONITORING_ERROR_TYPES,
        message: 'Invalid errorType: {VALUE}',
      },
      default: 'none',
    },
    errorMessage: {
      type: String,
      default: null,
      trim: true,
      maxlength: [500, 'errorMessage must not exceed 500 characters'],
    },
    responseSizeBytes: {
      type: Number,
      default: null,
      min: [0, 'responseSizeBytes cannot be negative'],
    },
    assertionResults: {
      type: [assertionResultSchema],
      default: [],
    },
    previousStatus: String,
    changedTo: String,
    isDemo: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: false,
    strict: true,
  },
);

// Ordered analytics cursor. Deterministic order also covers simultaneous completions.
monitoringLogSchema.index(
  { workspaceId: 1, source: 1, checkedAt: 1, _id: 1 },
  { name: 'workspace_analytics', partialFilterExpression: { isInfrastructureFailure: false } },
);
// Supports reverse-chronological log timelines for a specific monitor.
monitoringLogSchema.index(
  { workspaceId: 1, checkedAt: -1 },
  { partialFilterExpression: { changedTo: { $exists: true } }, name: 'workspace_transitions' },
);
monitoringLogSchema.index({ monitorId: 1, checkedAt: -1 });

// Supports scheduled-only uptime and metric calculations cleanly.
monitoringLogSchema.index({ monitorId: 1, source: 1, checkedAt: -1 });

// Supports workspace-scoped recent log queries and retention aggregation scans.
monitoringLogSchema.index({ workspaceId: 1, checkedAt: -1 });

// Configurable TTL retention policy. Data must be aggregated into MetricAggregate before expiry.
monitoringLogSchema.index(
  { checkedAt: 1 },
  { expireAfterSeconds: env.monitoringLogRetentionDays * 86400 },
);

applySafeSerialization(monitoringLogSchema);

export const MonitoringLogModel: Model<IMonitoringLog> = model<IMonitoringLog>(
  'MonitoringLog',
  monitoringLogSchema,
);
