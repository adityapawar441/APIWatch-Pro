import { Schema, model, type Types } from 'mongoose';
import { channels, events, states, type Preferences } from '../types/alerts.js';
const oid = Schema.Types.ObjectId;
const requiredId = { type: oid, required: true } as const;
const channel = new Schema(
  {
    workspaceId: requiredId,
    createdBy: requiredId,
    name: { type: String, required: true },
    channelType: { type: String, enum: channels, required: true },
    enabled: { type: Boolean, default: true },
    eventTypes: [{ type: String, enum: events }],
    encryptedConfiguration: { type: String, select: false },
    verificationStatus: { type: String, default: 'untested' },
    lastTestedAt: Date,
    lastDeliveryStatus: String,
    version: { type: Number, default: 1 },
  },
  { timestamps: true },
);
channel.index({ workspaceId: 1, channelType: 1 });
export const ChannelModel = model('NotificationChannel', channel);
const delivery = new Schema(
  {
    workspaceId: requiredId,
    notificationChannelId: requiredId,
    notificationId: oid,
    userId: oid,
    alertRuleId: oid,
    ruleVersion: Number,
    channelVersion: Number,
    channelName: String,
    channelType: { type: String, enum: channels, required: true },
    notice: { type: Schema.Types.Mixed, required: true },
    title: { type: String, required: true },
    deliveryStatus: { type: String, enum: states, default: 'pending' },
    attemptCount: { type: Number, default: 0 },
    cycleAttempts: { type: Number, default: 0 },
    providerMessageId: String,
    lastAttemptAt: Date,
    nextRetryAt: Date,
    deliveredAt: Date,
    lastError: String,
    retryable: Boolean,
    deduplicationKey: { type: String, required: true, unique: true },
    attempts: [{ at: Date, result: String }],
    lease: Date,
    generation: { type: Number, default: 0 },
  },
  { timestamps: true },
);
delivery.index({ workspaceId: 1, createdAt: -1 });
delivery.index({ deliveryStatus: 1, nextRetryAt: 1, lease: 1 });
export const Delivery = model('NotificationDelivery', delivery);
const prefs = new Schema<{
  workspaceId: Types.ObjectId;
  userId: Types.ObjectId;
  settings: Preferences;
}>(
  { workspaceId: requiredId, userId: requiredId, settings: Schema.Types.Mixed },
  { timestamps: true },
);
prefs.index({ workspaceId: 1, userId: 1 }, { unique: true });
export const Preference = model('NotificationPreference', prefs);
export const Gate = model(
  'AlertGate',
  new Schema({ _id: String, until: { type: Date, expires: 0 }, eventId: String }),
);
