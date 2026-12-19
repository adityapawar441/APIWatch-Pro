import { Schema, model, type Document, type Model, type Types } from 'mongoose';
import { applySafeSerialization } from '../utilities/database.js';

export const INCIDENT_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];

export const INCIDENT_STATUSES = [
  'open',
  'acknowledged',
  'investigating',
  'monitoring',
  'resolved',
] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export interface IIncidentTimelineEntry {
  status: IncidentStatus;
  message: string;
  actorId: Types.ObjectId | null;
  timestamp: Date;
}

export interface IIncident {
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

// Supports workspace incident queues filtered by status and ordered newest-first.
incidentSchema.index({ workspaceId: 1, status: 1, startedAt: -1 });

// Supports viewing incident history for a specific monitor.
incidentSchema.index({ monitorId: 1, startedAt: -1 });

applySafeSerialization(incidentSchema);

export const IncidentModel: Model<IIncident> = model<IIncident>('Incident', incidentSchema);
