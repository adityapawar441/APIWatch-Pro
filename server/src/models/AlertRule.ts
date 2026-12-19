import { events, type Trigger } from '../types/alerts.js';
import { INCIDENT_SEVERITIES, type IncidentSeverity } from '../types/incidents.js';
import { Schema, model, type Document, type Model, type Types } from 'mongoose';
import { applySafeSerialization } from '../utilities/database.js';

export const ALERT_CONDITIONS = [
  ...events,
  'status_down',
  'status_degraded',
  'response_time_gt',
  'consecutive_failures_gte',
  'error_rate_gt',
] as const;
export type AlertCondition = (typeof ALERT_CONDITIONS)[number];

export const NOTIFICATION_CHANNEL_TYPES = ['email', 'webhook', 'slack'] as const;
export type NotificationChannelType = (typeof NOTIFICATION_CHANNEL_TYPES)[number];

export interface IAlertChannel {
  type: NotificationChannelType;
  /**
   * Delivery destination identifier (e.g. email address or channel label).
   * Webhook signing secrets and API tokens must be stored encrypted outside this schema
   * in a dedicated secrets phase rather than in plaintext here.
   */
  target: string;
  enabled: boolean;
}

export interface IAlertRule {
  triggerType?: Trigger;
  description?: string;
  severity: IncidentSeverity;
  notificationChannelIds: Types.ObjectId[];
  recipientUserIds: Types.ObjectId[];
  evaluationWindow: number;
  consecutiveOccurrences: number;
  notifyOnRecovery: boolean;
  createdBy?: Types.ObjectId;
  configurationVersion: number;
  lastTriggeredAt?: Date;
  workspaceId: Types.ObjectId;
  monitorId: Types.ObjectId | null;
  name: string;
  condition: AlertCondition;
  threshold: number;
  channels: IAlertChannel[];
  cooldownSeconds: number;
  enabled: boolean;
  isDemo: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type AlertRuleDocument = IAlertRule & Document;

const alertChannelSchema = new Schema<IAlertChannel>(
  {
    type: {
      type: String,
      enum: {
        values: NOTIFICATION_CHANNEL_TYPES,
        message: 'Invalid notification channel type: {VALUE}',
      },
      required: true,
    },
    target: {
      type: String,
      required: [true, 'Channel target is required'],
      trim: true,
      maxlength: [254, 'Channel target must not exceed 254 characters'],
    },
    enabled: {
      type: Boolean,
      default: true,
    },
  },
  { _id: false },
);

const alertRuleSchema = new Schema<IAlertRule>(
  {
    triggerType: { type: String, enum: events },
    description: String,
    severity: { type: String, enum: INCIDENT_SEVERITIES, default: 'medium' },
    notificationChannelIds: [Schema.Types.ObjectId],
    recipientUserIds: [Schema.Types.ObjectId],
    evaluationWindow: Number,
    consecutiveOccurrences: Number,
    notifyOnRecovery: Boolean,
    createdBy: Schema.Types.ObjectId,
    configurationVersion: { type: Number, default: 1 },
    lastTriggeredAt: Date,
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: [true, 'workspaceId is required'],
    },
    monitorId: {
      type: Schema.Types.ObjectId,
      ref: 'Monitor',
      default: null,
    },
    name: {
      type: String,
      required: [true, 'Alert rule name is required'],
      trim: true,
      minlength: [2, 'Alert rule name must be at least 2 characters'],
      maxlength: [120, 'Alert rule name must not exceed 120 characters'],
    },
    condition: {
      type: String,
      enum: {
        values: ALERT_CONDITIONS,
        message: 'Invalid alert condition: {VALUE}',
      },
      required: [true, 'Alert condition is required'],
    },
    threshold: {
      type: Number,
      required: [true, 'Alert threshold is required'],
      min: [0, 'Alert threshold cannot be negative'],
    },
    channels: {
      type: [alertChannelSchema],
      default: [],
      validate: {
        validator: (channels: IAlertChannel[]) => channels.length <= 10,
        message: 'Alert rule cannot have more than 10 notification channels',
      },
    },
    cooldownSeconds: {
      type: Number,
      required: [true, 'Cooldown duration is required'],
      default: 300,
      min: [60, 'Cooldown must be at least 60 seconds'],
      max: [86400, 'Cooldown must not exceed 86400 seconds'],
      validate: {
        validator: Number.isInteger,
        message: 'Cooldown must be an integer',
      },
    },
    enabled: {
      type: Boolean,
      default: true,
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

// Supports workspace-scoped listing of active alert rules.
alertRuleSchema.index({ workspaceId: 1, enabled: 1 });

// Supports fast rule evaluation for a specific monitor after a check completes.
alertRuleSchema.index({ monitorId: 1, enabled: 1 });

alertRuleSchema.index({ workspaceId: 1, enabled: 1, triggerType: 1, monitorId: 1 });
applySafeSerialization(alertRuleSchema);

export const AlertRuleModel: Model<IAlertRule> = model<IAlertRule>('AlertRule', alertRuleSchema);
