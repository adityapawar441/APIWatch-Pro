import { Schema, model, type Document, type Model, type Types } from 'mongoose';
import { applySafeSerialization, SLUG_PATTERN } from '../utilities/database.js';

export const STATUS_PAGE_PUBLICATION_STATUSES = [
  'draft',
  'published',
  'unpublished',
  'archived',
] as const;
export type StatusPagePublicationStatus = (typeof STATUS_PAGE_PUBLICATION_STATUSES)[number];

export interface IStatusPage {
  workspaceId: Types.ObjectId;
  name: string;
  slug: string;
  description: string;
  monitorIds: Types.ObjectId[];
  publicationStatus: StatusPagePublicationStatus;
  organizationName: string;
  logoUrl: string;
  primaryColor: string;
  theme: string;
  publicServiceNames: string[];
  serviceGroups: string[];
  isPublished: boolean;
  showUptime: boolean;
  showMaintenance: boolean;
  showIncidentHistory: boolean;
  historyDays: number;
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  publishedAt: Date;
  updates: {
    incidentId: Types.ObjectId;
    monitorId: Types.ObjectId;
    title: string;
    description: string;
    stage: string;
    at: Date;
  }[];
  isDemo: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type StatusPageDocument = IStatusPage & Document;

const statusPageSchema = new Schema<IStatusPage>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: [true, 'workspaceId is required'],
    },
    name: {
      type: String,
      required: [true, 'Status page name is required'],
      trim: true,
      minlength: [2, 'Status page name must be at least 2 characters'],
      maxlength: [120, 'Status page name must not exceed 120 characters'],
    },
    slug: {
      type: String,
      required: [true, 'Status page slug is required'],
      unique: true, // Fast lookup for public status page URLs (e.g. /status/:slug)
      trim: true,
      lowercase: true,
      minlength: [2, 'Status page slug must be at least 2 characters'],
      maxlength: [80, 'Status page slug must not exceed 80 characters'],
      validate: {
        validator: (value: string) => SLUG_PATTERN.test(value),
        message: 'Status page slug must contain only lowercase letters, numbers, and hyphens',
      },
    },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: [500, 'Status page description must not exceed 500 characters'],
    },
    monitorIds: {
      type: [Schema.Types.ObjectId],
      ref: 'Monitor',
      default: [],
    },
    publicationStatus: {
      type: String,
      enum: {
        values: STATUS_PAGE_PUBLICATION_STATUSES,
        message: 'Invalid publication status: {VALUE}',
      },
      default: 'draft',
    },
    organizationName: String,
    logoUrl: String,
    primaryColor: String,
    theme: String,
    publicServiceNames: [String],
    serviceGroups: [String],
    isPublished: { type: Boolean, default: false },
    showUptime: Boolean,
    showMaintenance: Boolean,
    showIncidentHistory: Boolean,
    historyDays: Number,
    createdBy: Schema.Types.ObjectId,
    updatedBy: Schema.Types.ObjectId,
    publishedAt: Date,
    updates: [
      {
        incidentId: Schema.Types.ObjectId,
        monitorId: Schema.Types.ObjectId,
        title: String,
        description: String,
        stage: String,
        at: Date,
      },
    ],
    isDemo: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
    strict: true,
    optimisticConcurrency: true,
  },
);

// Supports workspace management views filtered by publication status.
statusPageSchema.index({ workspaceId: 1, publicationStatus: 1 });

applySafeSerialization(statusPageSchema);

export const StatusPageModel: Model<IStatusPage> = model<IStatusPage>(
  'StatusPage',
  statusPageSchema,
);
