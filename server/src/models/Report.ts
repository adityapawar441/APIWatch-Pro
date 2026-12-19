import { Schema, model } from 'mongoose';
import { reportTypes, statuses } from '../types/reports.js';
const oid = Schema.Types.ObjectId;
const required = { type: oid, required: true } as const;
const common = {
  workspaceId: required,
  reportName: { type: String, required: true },
  reportType: { type: String, enum: reportTypes, required: true },
  fileFormat: { type: String, enum: ['pdf', 'csv'], required: true },
  selectedMonitorIds: [oid],
  timezone: { type: String, required: true },
  filters: { type: Schema.Types.Mixed, required: true },
  recipients: [oid],
} as const;
const report = new Schema(
  {
    ...common,
    generatedBy: required,
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    cutoff: { type: Date, required: true },
    generationStatus: { type: String, enum: statuses, default: 'pending' },
    progress: { type: Number, default: 0 },
    fileStorageKey: { type: String, select: false },
    fileSize: Number,
    generatedAt: Date,
    expiresAt: Date,
    errorMessage: String,
    lease: Date,
    attempts: { type: Number, default: 0 },
    revision: { type: Number, default: 0 },
    nextAttemptAt: Date,
    requestKey: String,
    scheduleId: oid,
    summary: String,
    deletedAt: Date,
    mailQueued: Boolean,
  },
  { timestamps: true },
);
report.index({ workspaceId: 1, generatedBy: 1, createdAt: -1 });
report.index({ workspaceId: 1, recipients: 1, createdAt: -1 });
report.index({ workspaceId: 1, reportType: 1, createdAt: -1 });
report.index({ generationStatus: 1, expiresAt: 1 });
report.index({ generationStatus: 1, lease: 1, nextAttemptAt: 1 });
report.index(
  { workspaceId: 1, requestKey: 1 },
  { unique: true, partialFilterExpression: { requestKey: { $type: 'string' } } },
);
export const Report = model('Report', report);
const schedule = new Schema(
  {
    ...common,
    createdBy: required,
    frequency: { type: String, enum: ['daily', 'weekly', 'monthly'], required: true },
    dayOfWeek: Number,
    dayOfMonth: Number,
    deliveryTime: { type: String, required: true },
    enabled: Boolean,
    lastGeneratedAt: Date,
    nextScheduledAt: Date,
    lastReportId: oid,
    version: { type: Number, default: 1 },
  },
  { timestamps: true },
);
schedule.index({ enabled: 1, nextScheduledAt: 1 });
schedule.index({ workspaceId: 1, createdBy: 1, createdAt: -1 });
export const ReportSchedule = model('ReportSchedule', schedule);
