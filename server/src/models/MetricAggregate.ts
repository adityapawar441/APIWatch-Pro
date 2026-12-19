import { Schema, model, type Document, type Model, type Types } from 'mongoose';
import { applySafeSerialization } from '../utilities/database.js';

export const AGGREGATION_PERIODS = ['minute', 'hour', 'day'] as const;
export type AggregationPeriod = (typeof AGGREGATION_PERIODS)[number];

/**
 * Stores additive roll-up counters so long-term availability and average latency can be
 * queried efficiently even after raw `MonitoringLog` documents expire via TTL.
 *
 * NOTE: Pre-aggregated percentile fields (e.g. p95, p99) are intentionally omitted here.
 * Averaging percentiles across different aggregation buckets is mathematically inaccurate;
 * exact or approximate percentiles should be computed from raw logs or mergeable sketches
 * (such as histograms / t-digest) in a later analytics phase.
 */
export interface IMetricAggregate {
  workspaceId: Types.ObjectId;
  monitorId: Types.ObjectId;
  period: AggregationPeriod;
  bucketStart: Date;
  totalChecks: number;
  successfulChecks: number;
  failedChecks: number;
  totalResponseTimeMs: number;
  minResponseTimeMs: number;
  maxResponseTimeMs: number;
  createdAt: Date;
  updatedAt: Date;
}

export type MetricAggregateDocument = IMetricAggregate & Document;

const metricAggregateSchema = new Schema<IMetricAggregate>(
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
    period: {
      type: String,
      enum: {
        values: AGGREGATION_PERIODS,
        message: 'Invalid aggregation period: {VALUE}',
      },
      required: [true, 'Aggregation period is required'],
    },
    bucketStart: {
      type: Date,
      required: [true, 'bucketStart is required'],
    },
    totalChecks: {
      type: Number,
      required: true,
      default: 0,
      min: [0, 'totalChecks cannot be negative'],
      validate: {
        validator: Number.isInteger,
        message: 'totalChecks must be an integer',
      },
    },
    successfulChecks: {
      type: Number,
      required: true,
      default: 0,
      min: [0, 'successfulChecks cannot be negative'],
      validate: {
        validator: Number.isInteger,
        message: 'successfulChecks must be an integer',
      },
    },
    failedChecks: {
      type: Number,
      required: true,
      default: 0,
      min: [0, 'failedChecks cannot be negative'],
      validate: {
        validator: Number.isInteger,
        message: 'failedChecks must be an integer',
      },
    },
    totalResponseTimeMs: {
      type: Number,
      required: true,
      default: 0,
      min: [0, 'totalResponseTimeMs cannot be negative'],
    },
    minResponseTimeMs: {
      type: Number,
      required: true,
      default: 0,
      min: [0, 'minResponseTimeMs cannot be negative'],
    },
    maxResponseTimeMs: {
      type: Number,
      required: true,
      default: 0,
      min: [0, 'maxResponseTimeMs cannot be negative'],
    },
  },
  {
    timestamps: true,
    strict: true,
  },
);

metricAggregateSchema.pre('validate', function validateCounters(next) {
  if (this.successfulChecks + this.failedChecks !== this.totalChecks) {
    this.invalidate('totalChecks', 'totalChecks must equal successfulChecks + failedChecks');
  }
  if (this.minResponseTimeMs > this.maxResponseTimeMs) {
    this.invalidate('minResponseTimeMs', 'minResponseTimeMs cannot exceed maxResponseTimeMs');
  }
  next();
});

// Enforces one aggregate document per monitor, granularity, and time bucket (idempotent upserts).
metricAggregateSchema.index({ monitorId: 1, period: 1, bucketStart: 1 }, { unique: true });

// Supports workspace-level rollup dashboard queries across time ranges.
metricAggregateSchema.index({ workspaceId: 1, period: 1, bucketStart: -1 });

applySafeSerialization(metricAggregateSchema);

export const MetricAggregateModel: Model<IMetricAggregate> = model<IMetricAggregate>(
  'MetricAggregate',
  metricAggregateSchema,
);
