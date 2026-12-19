import { events } from '../types/alerts.js';
import { Schema, model, type Document, type Model, type Types } from 'mongoose';
import { applySafeSerialization } from '../utilities/database.js';

export const NOTIFICATION_TYPES = [
  ...events.filter((e) => e !== 'incident_resolved'),
  'test',
  'incident_opened',
  'incident_acknowledged',
  'incident_resolved',
  'latency_alert',
  'system',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const DELIVERY_STATUSES = ['pending', 'sent', 'delivered', 'failed'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export interface INotification {
  severity?: string;
  eventId?: string;
  alertRuleId?: Types.ObjectId;
  monitorId?: Types.ObjectId;
  anomalyId?: string;
  workspaceId: Types.ObjectId;
  userId: Types.ObjectId;
  incidentId: Types.ObjectId | null;
  title: string;
  message: string;
  type: NotificationType;
  deliveryStatus: DeliveryStatus;
  readAt: Date | null;
  createdAt: Date;
}

export type NotificationDocument = INotification & Document;

const notificationSchema = new Schema<INotification>(
  {
    severity: String,
    eventId: String,
    alertRuleId: Schema.Types.ObjectId,
    monitorId: Schema.Types.ObjectId,
    anomalyId: String,
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: [true, 'workspaceId is required'],
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'userId is required'],
    },
    incidentId: {
      type: Schema.Types.ObjectId,
      ref: 'Incident',
      default: null,
    },
    title: {
      type: String,
      required: [true, 'Notification title is required'],
      trim: true,
      maxlength: [160, 'Notification title must not exceed 160 characters'],
    },
    message: {
      type: String,
      required: [true, 'Notification message is required'],
      trim: true,
      maxlength: [1000, 'Notification message must not exceed 1000 characters'],
    },
    type: {
      type: String,
      enum: {
        values: NOTIFICATION_TYPES,
        message: 'Invalid notification type: {VALUE}',
      },
      required: [true, 'Notification type is required'],
    },
    deliveryStatus: {
      type: String,
      enum: {
        values: DELIVERY_STATUSES,
        message: 'Invalid delivery status: {VALUE}',
      },
      default: 'pending',
    },
    readAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    strict: true,
  },
);

// Supports inbox queries for unread/recent notifications scoped to a user within a workspace.
notificationSchema.index({ workspaceId: 1, userId: 1, readAt: 1, createdAt: -1 });

// Supports looking up notifications linked to a specific incident.
notificationSchema.index({ incidentId: 1 });

notificationSchema.index(
  { workspaceId: 1, userId: 1, eventId: 1 },
  { unique: true, partialFilterExpression: { eventId: { $type: 'string' } } },
);
applySafeSerialization(notificationSchema);

export const NotificationModel: Model<INotification> = model<INotification>(
  'Notification',
  notificationSchema,
);
