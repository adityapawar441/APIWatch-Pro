import { Schema, model, type Document, type Model, type Types } from 'mongoose';
import { applySafeSerialization, isValidHttpUrl } from '../utilities/database.js';

export const HTTP_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

export const MONITOR_INTERVAL_OPTIONS = [30, 60, 300, 600, 900] as const;

export const MONITOR_STATUSES = ['pending', 'operational', 'degraded', 'down', 'paused'] as const;
export type MonitorStatus = (typeof MONITOR_STATUSES)[number];

export const MONITOR_AUTH_TYPES = ['none', 'bearer', 'basic', 'api_key'] as const;
export type MonitorAuthType = (typeof MONITOR_AUTH_TYPES)[number];

export const API_KEY_LOCATIONS = ['header', 'query'] as const;
export type ApiKeyLocation = (typeof API_KEY_LOCATIONS)[number];

export const ASSERTION_TYPES = [
  'status_code',
  'response_time_lt',
  'body_contains',
  'json_field_exists',
  'json_field_equals',
] as const;
export type AssertionType = (typeof ASSERTION_TYPES)[number];

export interface IMonitorHeader {
  key: string;
  value: string;
}

export interface IMonitorAuthConfig {
  type: MonitorAuthType;
  username?: string | null;
  apiKeyName?: string | null;
  apiKeyLocation?: ApiKeyLocation | null;
  /** AES-256-GCM ciphertext payload (`v1:iv:tag:cipher`). Excluded from normal queries & JSON. */
  encryptedSecret?: string | null;
  hasSecret: boolean;
}

export interface IMonitorAssertion {
  type: AssertionType;
  path?: string | null;
  expectedValue?: string | number | boolean | null;
}

export interface IMonitor {
  workspaceId: Types.ObjectId;
  createdBy: Types.ObjectId;
  name: string;
  description: string;
  url: string;
  tags: string[];
  method: HttpMethod;
  headers: IMonitorHeader[];
  body: string | null;
  auth: IMonitorAuthConfig;
  authorizationConfirmed: boolean;
  allowScheduledExecution: boolean;
  configVersion: number;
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
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  followRedirects: boolean;
  maxRedirects: number;
  assertions: IMonitorAssertion[];
  status: MonitorStatus;
  isActive: boolean;
  scheduleEnabled: boolean;
  lastCheckedAt: Date | null;
  scheduledStatus?: MonitorStatus;
  lastScheduledLogId?: Types.ObjectId;
  lastScheduledAt: Date | null;
  lastSuccessfulCheckAt: Date | null;
  nextEstimatedCheckAt: Date | null;
  lastCheckDurationMs: number | null;
  lastResponseTimeMs: number | null;
  lastStatusCode: number | null;
  lastErrorMessage: string | null;
  lastCheckSource: 'manual' | 'scheduled' | null;
  lastManualCheckAt: Date | null;
  lastManualResponseTimeMs: number | null;
  lastManualStatusCode: number | null;
  deletedAt: Date | null;
  isDemo: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type MonitorDocument = IMonitor & Document;

const monitorHeaderSchema = new Schema<IMonitorHeader>(
  {
    key: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    value: {
      type: String,
      required: true,
      maxlength: 2000,
    },
  },
  { _id: false },
);

const monitorAuthSchema = new Schema<IMonitorAuthConfig>(
  {
    type: {
      type: String,
      enum: {
        values: MONITOR_AUTH_TYPES,
        message: 'Invalid auth type: {VALUE}',
      },
      default: 'none',
    },
    username: {
      type: String,
      default: null,
      trim: true,
      maxlength: 128,
    },
    apiKeyName: {
      type: String,
      default: null,
      trim: true,
      maxlength: 100,
    },
    apiKeyLocation: {
      type: String,
      enum: {
        values: API_KEY_LOCATIONS,
        message: 'Invalid API key location: {VALUE}',
      },
      default: 'header',
    },
    encryptedSecret: {
      type: String,
      default: null,
      select: false,
    },
    hasSecret: {
      type: Boolean,
      default: false,
    },
  },
  { _id: false },
);

const monitorAssertionSchema = new Schema<IMonitorAssertion>(
  {
    type: {
      type: String,
      enum: {
        values: ASSERTION_TYPES,
        message: 'Invalid assertion type: {VALUE}',
      },
      required: true,
    },
    path: {
      type: String,
      default: null,
      trim: true,
      maxlength: 200,
    },
    expectedValue: {
      type: Schema.Types.Mixed,
      default: null,
    },
  },
  { _id: false },
);

const monitorSchema = new Schema<IMonitor>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: [true, 'workspaceId is required'],
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'createdBy is required'],
    },
    name: {
      type: String,
      required: [true, 'Monitor name is required'],
      trim: true,
      minlength: [2, 'Monitor name must be at least 2 characters'],
      maxlength: [120, 'Monitor name must not exceed 120 characters'],
    },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: [500, 'Monitor description must not exceed 500 characters'],
    },
    url: {
      type: String,
      required: [true, 'Monitor URL is required'],
      trim: true,
      maxlength: [2048, 'Monitor URL must not exceed 2048 characters'],
      validate: {
        validator: (value: string) => isValidHttpUrl(value),
        message: 'Monitor URL must be a valid HTTP/HTTPS URL without embedded credentials',
      },
    },
    tags: {
      type: [String],
      default: [],
      validate: {
        validator: (tags: string[]) => tags.length <= 10,
        message: 'A monitor may have at most 10 tags',
      },
    },
    method: {
      type: String,
      required: [true, 'HTTP method is required'],
      uppercase: true,
      enum: {
        values: HTTP_METHODS,
        message: 'Invalid HTTP method: {VALUE}',
      },
      default: 'GET',
    },
    headers: {
      type: [monitorHeaderSchema],
      default: [],
      validate: {
        validator: (headers: IMonitorHeader[]) => headers.length <= 20,
        message: 'A monitor may have at most 20 custom headers',
      },
    },
    body: {
      type: String,
      default: null,
      maxlength: [65536, 'Request body must not exceed 64 KB'],
    },
    auth: {
      type: monitorAuthSchema,
      default: () => ({ type: 'none', hasSecret: false }),
    },
    authorizationConfirmed: {
      type: Boolean,
      default: false,
    },
    allowScheduledExecution: {
      type: Boolean,
      default: false,
    },
    configVersion: {
      type: Number,
      default: 1,
      min: 1,
      validate: {
        validator: Number.isInteger,
        message: 'configVersion must be an integer',
      },
    },
    intervalSeconds: {
      type: Number,
      required: [true, 'Monitoring interval is required'],
      default: 60,
      min: [10, 'Monitoring interval must be at least 10 seconds'],
      max: [86400, 'Monitoring interval must not exceed 86400 seconds'],
      validate: {
        validator: Number.isInteger,
        message: 'Monitoring interval must be an integer',
      },
    },
    timeoutMs: {
      type: Number,
      required: [true, 'Request timeout is required'],
      default: 10000,
      min: [1000, 'Request timeout must be at least 1000 ms'],
      max: [60000, 'Request timeout must not exceed 60000 ms'],
      validate: {
        validator: Number.isInteger,
        message: 'Request timeout must be an integer',
      },
    },
    expectedStatusCode: {
      type: Number,
      required: [true, 'Expected status code is required'],
      default: 200,
      min: [100, 'Expected status code must be between 100 and 599'],
      max: [599, 'Expected status code must be between 100 and 599'],
      validate: {
        validator: Number.isInteger,
        message: 'Expected status code must be an integer',
      },
    },
    expectedStatusCodes: {
      type: [Number],
      default: [200],
      validate: {
        validator: (codes: number[]) =>
          codes.length >= 1 &&
          codes.length <= 10 &&
          codes.every((c) => Number.isInteger(c) && c >= 100 && c <= 599),
        message: 'expectedStatusCodes must contain 1 to 10 valid HTTP status codes (100-599)',
      },
    },
    responseTimeThresholdMs: {
      type: Number,
      required: [true, 'Response time threshold is required'],
      default: 1500,
      min: [50, 'Response time threshold must be at least 50 ms'],
      max: [60000, 'Response time threshold must not exceed 60000 ms'],
      validate: {
        validator: Number.isInteger,
        message: 'Response time threshold must be an integer',
      },
    },
    importance: { type: String, enum: ['low', 'normal', 'high', 'critical'], default: 'normal' },
    performanceIncidents: { type: Boolean, default: false },
    anomalyThreshold: { type: Number, min: 2, max: 12, default: 4, validate: Number.isInteger },
    scheduledStatus: { type: String, enum: MONITOR_STATUSES },
    lastScheduledLogId: Schema.Types.ObjectId,
    consecutiveFailureThreshold: {
      type: Number,
      required: [true, 'Consecutive failure threshold is required'],
      default: 3,
      min: [1, 'Consecutive failure threshold must be at least 1'],
      max: [20, 'Consecutive failure threshold must not exceed 20'],
      validate: {
        validator: Number.isInteger,
        message: 'Consecutive failure threshold must be an integer',
      },
    },
    consecutiveRecoveryThreshold: {
      type: Number,
      required: [true, 'Consecutive recovery threshold is required'],
      default: 2,
      min: [1, 'Consecutive recovery threshold must be at least 1'],
      max: [20, 'Consecutive recovery threshold must not exceed 20'],
      validate: {
        validator: Number.isInteger,
        message: 'Consecutive recovery threshold must be an integer',
      },
    },
    consecutiveFailures: {
      type: Number,
      default: 0,
      min: 0,
    },
    consecutiveSuccesses: {
      type: Number,
      default: 0,
      min: 0,
    },
    followRedirects: {
      type: Boolean,
      default: false,
    },
    maxRedirects: {
      type: Number,
      default: 3,
      min: [0, 'maxRedirects cannot be negative'],
      max: [5, 'maxRedirects cannot exceed 5'],
      validate: {
        validator: Number.isInteger,
        message: 'maxRedirects must be an integer',
      },
    },
    assertions: {
      type: [monitorAssertionSchema],
      default: [],
      validate: {
        validator: (list: IMonitorAssertion[]) => list.length <= 10,
        message: 'A monitor may define at most 10 assertions',
      },
    },
    status: {
      type: String,
      enum: {
        values: MONITOR_STATUSES,
        message: 'Invalid monitor status: {VALUE}',
      },
      default: 'pending',
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    scheduleEnabled: {
      type: Boolean,
      default: false,
    },
    lastCheckedAt: {
      type: Date,
      default: null,
    },
    lastScheduledAt: {
      type: Date,
      default: null,
    },
    lastSuccessfulCheckAt: {
      type: Date,
      default: null,
    },
    nextEstimatedCheckAt: {
      type: Date,
      default: null,
    },
    lastCheckDurationMs: {
      type: Number,
      default: null,
      min: 0,
    },
    lastResponseTimeMs: {
      type: Number,
      default: null,
      min: [0, 'Last response time cannot be negative'],
    },
    lastStatusCode: {
      type: Number,
      default: null,
      min: [100, 'lastStatusCode must be between 100 and 599'],
      max: [599, 'lastStatusCode must be between 100 and 599'],
    },
    lastErrorMessage: {
      type: String,
      default: null,
      maxlength: 500,
    },
    lastCheckSource: {
      type: String,
      enum: ['manual', 'scheduled'],
      default: null,
    },
    lastManualCheckAt: {
      type: Date,
      default: null,
    },
    lastManualResponseTimeMs: {
      type: Number,
      default: null,
      min: 0,
    },
    lastManualStatusCode: {
      type: Number,
      default: null,
      min: 100,
      max: 599,
    },
    deletedAt: {
      type: Date,
      default: null,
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

// Keep `expectedStatusCode` synced with the primary entry of `expectedStatusCodes` for backward compatibility.
monitorSchema.pre('validate', function syncExpectedCodes(next) {
  if (Array.isArray(this.expectedStatusCodes) && this.expectedStatusCodes.length > 0) {
    this.expectedStatusCode = this.expectedStatusCodes[0];
  } else if (typeof this.expectedStatusCode === 'number') {
    this.expectedStatusCodes = [this.expectedStatusCode];
  }
  next();
});

// Workspace-scoped monitor filtering excluding soft-deleted records.
monitorSchema.index({ workspaceId: 1, deletedAt: 1, status: 1, isActive: 1 });

// Scheduler polling index for active non-deleted monitors.
monitorSchema.index({ isActive: 1, deletedAt: 1, lastCheckedAt: 1 });

applySafeSerialization(monitorSchema);

// Extra defense: ensure nested `auth.encryptedSecret` is never serialized.
const sanitizeMonitorTransform = (
  _doc: unknown,
  ret: { __v?: number; auth?: Partial<IMonitorAuthConfig> },
) => {
  delete ret.__v;
  if (ret.auth) {
    delete ret.auth.encryptedSecret;
  }
  return ret;
};

monitorSchema.set('toJSON', { virtuals: false, transform: sanitizeMonitorTransform });
monitorSchema.set('toObject', { virtuals: false, transform: sanitizeMonitorTransform });

export const MonitorModel: Model<IMonitor> = model<IMonitor>('Monitor', monitorSchema);
