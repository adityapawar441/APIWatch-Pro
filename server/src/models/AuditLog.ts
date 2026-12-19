import { Schema, model, type Document, type Model, type Types } from 'mongoose';
import { applySafeSerialization, sanitizeMetadata } from '../utilities/database.js';

export const AUDIT_RESOURCE_TYPES = [
  'workspace',
  'member',
  'monitor',
  'incident',
  'alert_rule',
  'status_page',
  'notification',
  'report',
  'system',
] as const;
export type AuditResourceType = (typeof AUDIT_RESOURCE_TYPES)[number];

export interface IAuditLog {
  workspaceId: Types.ObjectId;
  performedBy: Types.ObjectId | null;
  action: string;
  resourceType: AuditResourceType;
  resourceId: Types.ObjectId | null;
  metadata: Record<string, unknown>;
  timestamp: Date;
}

export type AuditLogDocument = IAuditLog & Document;

const auditLogSchema = new Schema<IAuditLog>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: [true, 'workspaceId is required'],
    },
    performedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    action: {
      type: String,
      required: [true, 'Audit action is required'],
      trim: true,
      maxlength: [100, 'Audit action must not exceed 100 characters'],
    },
    resourceType: {
      type: String,
      enum: {
        values: AUDIT_RESOURCE_TYPES,
        message: 'Invalid audit resourceType: {VALUE}',
      },
      required: [true, 'Audit resourceType is required'],
    },
    resourceId: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: () => ({}),
    },
    timestamp: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  {
    timestamps: false,
    strict: true,
  },
);

auditLogSchema.pre('validate', function sanitizeAuditMetadata(next) {
  const sanitized = sanitizeMetadata(this.metadata ?? {});
  this.metadata =
    sanitized && typeof sanitized === 'object' && !Array.isArray(sanitized)
      ? (sanitized as Record<string, unknown>)
      : {};
  next();
});

// Supports reverse-chronological workspace audit trails.
auditLogSchema.index({ workspaceId: 1, timestamp: -1 });

// Supports filtering audit events by target resource.
auditLogSchema.index({ resourceType: 1, resourceId: 1, timestamp: -1 });

applySafeSerialization(auditLogSchema);

export const AuditLogModel: Model<IAuditLog> = model<IAuditLog>('AuditLog', auditLogSchema);
