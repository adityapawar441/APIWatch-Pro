import { Schema, model, type Document, type Model, type Types } from 'mongoose';
import { applySafeSerialization } from '../utilities/database.js';

import {
  INCIDENT_TYPES,
  INCIDENT_STATUSES,
  INCIDENT_SEVERITIES,
  type IncidentType,
  type IncidentSeverity,
  type IncidentStatus,
} from '../types/incidents.js';
export * from '../types/incidents.js';
export interface IIncidentTimelineEntry {
  _id?: Types.ObjectId;
  event?: string;
  previousStatus?: IncidentStatus;
  logId?: Types.ObjectId;
  evidence?: { responseTimeMs: number; statusCode: number | null; classification: string };

  status: IncidentStatus;
  message: string;
  actorId: Types.ObjectId | null;
  timestamp: Date;
}

export interface IIncident {
  __v: number;
  incidentNumber: string;
  incidentType: IncidentType;
  source: 'manual' | 'automatic';
  correlationKey?: string;
  requestKey?: string;
  createdBy: Types.ObjectId | null;
  detectedAt: Date | null;
  acknowledgedAt: Date | null;
  investigatingAt: Date | null;
  recoveredAt: Date | null;
  closedAt: Date | null;
  resolutionSummary: string;
  rootCause: string;
  correctiveActions: string;
  preventiveActions: string;
  followUp: string;
  investigation: string;
  estimatedDowntimeMs: number | null;
  failureCount: number;
  recoveryCount: number;
  triggeringMonitoringLogId?: Types.ObjectId;
  triggeringAnomalyId?: string;
  lastEvidenceAt?: Date;
  lastEvidenceId?: Types.ObjectId;
  latencyThresholdMs?: number;

  workspaceId: Types.ObjectId;
  monitorId: Types.ObjectId;
  title: string;
  description: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  failureReason: string;
  startedAt: Date;
  resolvedAt: Date | null;
  assignedTo: Types.ObjectId | null;
  durationMs: number | null;
  timeline: IIncidentTimelineEntry[];
  isDemo: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type IncidentDocument = IIncident & Document;

const incidentTimelineSchema = new Schema<IIncidentTimelineEntry>(
  {
    event: { type: String, maxlength: 60 },
    previousStatus: { type: String, enum: INCIDENT_STATUSES },
    logId: Schema.Types.ObjectId,
    evidence: { responseTimeMs: Number, statusCode: Number, classification: String },
    status: {
      type: String,
      enum: {
        values: INCIDENT_STATUSES,
        message: 'Invalid timeline status: {VALUE}',
      },
      required: true,
    },
    message: {
      type: String,
      required: [true, 'Timeline message is required'],
      trim: true,
      maxlength: [1000, 'Timeline message must not exceed 1000 characters'],
    },
    actorId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    timestamp: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  { _id: true },
);

const incidentSchema = new Schema<IIncident>(
  {
    incidentNumber: { type: String, immutable: true },
    source: { type: String, enum: ['automatic', 'manual'], default: 'manual', immutable: true },
    incidentType: { type: String, enum: INCIDENT_TYPES, default: 'manual', immutable: true },
    correlationKey: String,
    requestKey: String,
    createdBy: { type: Schema.Types.ObjectId, default: null, immutable: true },
    detectedAt: { type: Date, default: null },
    acknowledgedAt: { type: Date, default: null },
    investigatingAt: { type: Date, default: null },
    recoveredAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    resolutionSummary: { type: String, maxlength: 2000 },
    rootCause: { type: String, maxlength: 2000 },
    correctiveActions: { type: String, maxlength: 2000 },
    preventiveActions: { type: String, maxlength: 2000 },
    followUp: { type: String, maxlength: 2000 },
    investigation: { type: String, maxlength: 2000 },
    estimatedDowntimeMs: { type: Number, min: 0, default: null },
    failureCount: { type: Number, min: 0, default: 0 },
    recoveryCount: { type: Number, min: 0, default: 0 },
    triggeringMonitoringLogId: Schema.Types.ObjectId,
    triggeringAnomalyId: String,
    lastEvidenceAt: Date,
    lastEvidenceId: Schema.Types.ObjectId,
    latencyThresholdMs: Number,
    workspaceId: {
      immutable: true,
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: [true, 'workspaceId is required'],
    },
    monitorId: {
      type: Schema.Types.ObjectId,
      ref: 'Monitor',
      required: [true, 'monitorId is required'],
    },
    title: {
      type: String,
      required: [true, 'Incident title is required'],
      trim: true,
      minlength: [3, 'Incident title must be at least 3 characters'],
      maxlength: [160, 'Incident title must not exceed 160 characters'],
    },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: [2000, 'Incident description must not exceed 2000 characters'],
    },
    severity: {
      type: String,
      enum: {
        values: INCIDENT_SEVERITIES,
        message: 'Invalid incident severity: {VALUE}',
      },
      required: [true, 'Incident severity is required'],
      default: 'medium',
    },
    status: {
      type: String,
      enum: {
        values: INCIDENT_STATUSES,
        message: 'Invalid incident status: {VALUE}',
      },
      required: [true, 'Incident status is required'],
      default: 'open',
    },
    failureReason: {
      type: String,
      required: [true, 'Failure reason is required'],
      trim: true,
      maxlength: [500, 'Failure reason must not exceed 500 characters'],
    },
    startedAt: {
      type: Date,
      required: [true, 'startedAt is required'],
      default: Date.now,
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
    assignedTo: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    durationMs: {
      type: Number,
      default: null,
      min: [0, 'Incident duration cannot be negative'],
    },
    timeline: {
      type: [incidentTimelineSchema],
      default: [],
    },
    isDemo: {
      type: Boolean,
      default: false,
    },
  },
  {
    optimisticConcurrency: true,
    timestamps: true,
    strict: true,
  },
);

incidentSchema.pre('validate', function computeDuration(next) {
  if (this.resolvedAt) {
    if (this.resolvedAt.getTime() < this.startedAt.getTime()) {
      this.invalidate('resolvedAt', 'resolvedAt cannot be earlier than startedAt');
    } else {
      this.durationMs = this.resolvedAt.getTime() - this.startedAt.getTime();
    }
  } else {
    this.durationMs = null;
  }
  next();
});

const Counter = model(
  'IncidentCounter',
  new Schema({ _id: Schema.Types.ObjectId, value: { type: Number, default: 0 } }),
);
export async function nextNumber(workspaceId: Types.ObjectId) {
  const counter = await Counter.findOneAndUpdate(
    { _id: workspaceId },
    { $inc: { value: 1 } },
    { upsert: true, new: true },
  );
  return 'INC-' + String(counter.value).padStart(4, '0');
}
incidentSchema.pre('save', async function () {
  if (this.isNew && !this.incidentNumber) this.incidentNumber = await nextNumber(this.workspaceId);
});
for (const key of ['incidentNumber', 'correlationKey', 'requestKey']) {
  incidentSchema.index(
    { workspaceId: 1, [key]: 1 },
    { unique: true, partialFilterExpression: { [key]: { $type: 'string' } } },
  );
}
incidentSchema.index(
  { workspaceId: 1, triggeringMonitoringLogId: 1, incidentType: 1 },
  { unique: true, partialFilterExpression: { triggeringMonitoringLogId: { $type: 'objectId' } } },
);
incidentSchema.index({ workspaceId: 1, createdAt: -1 });
incidentSchema.index({ workspaceId: 1, severity: 1, createdAt: -1 });
incidentSchema.index({ workspaceId: 1, assignedTo: 1, createdAt: -1 });
incidentSchema.index({ workspaceId: 1, monitorId: 1, startedAt: -1 });
incidentSchema.index({ workspaceId: 1, resolvedAt: -1 });
const archiveSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, required: true },
  incidentId: { type: Schema.Types.ObjectId, required: true },
  entry: { type: incidentTimelineSchema, required: true },
});
archiveSchema.index({ workspaceId: 1, incidentId: 1, 'entry.timestamp': 1 });
export const TimelineArchive = model('IncidentTimelineArchive', archiveSchema);
// Archive already committed entries before trimming the hot document.
incidentSchema.pre('save', async function () {
  if (this.timeline.length <= 200) return;
  const entries = this.timeline.splice(0, this.timeline.length - 200);
  await TimelineArchive.bulkWrite(
    entries.map((entry) => ({
      updateOne: {
        filter: { _id: entry._id },
        update: { $setOnInsert: { workspaceId: this.workspaceId, incidentId: this._id, entry } },
        upsert: true,
      },
    })),
  );
});
// Supports workspace incident queues filtered by status and ordered newest-first.
incidentSchema.index({ workspaceId: 1, status: 1, startedAt: -1 });

// Supports viewing incident history for a specific monitor.
incidentSchema.index({ monitorId: 1, startedAt: -1 });

applySafeSerialization(incidentSchema);

export const IncidentModel: Model<IIncident> = model<IIncident>('Incident', incidentSchema);
