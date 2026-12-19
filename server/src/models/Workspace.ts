import { Schema, model, type Document, type Model, type Types } from 'mongoose';
import { applySafeSerialization, SLUG_PATTERN } from '../utilities/database.js';

export interface IWorkspaceSettings {
  timezone: string;
  defaultMonitoringIntervalSeconds: number;
  logRetentionDays: number;
  allowPublicStatusPages: boolean;
}

export interface IWorkspace {
  name: string;
  slug: string;
  description: string;
  ownerId: Types.ObjectId;
  settings: IWorkspaceSettings;
  isDemo: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type WorkspaceDocument = IWorkspace & Document;

const workspaceSettingsSchema = new Schema<IWorkspaceSettings>(
  {
    timezone: {
      type: String,
      default: 'UTC',
      trim: true,
      maxlength: [64, 'Timezone must not exceed 64 characters'],
    },
    defaultMonitoringIntervalSeconds: {
      type: Number,
      default: 60,
      min: [10, 'Default monitoring interval must be at least 10 seconds'],
      max: [86400, 'Default monitoring interval must not exceed 86400 seconds'],
      validate: {
        validator: Number.isInteger,
        message: 'Default monitoring interval must be an integer',
      },
    },
    logRetentionDays: {
      type: Number,
      default: 30,
      min: [1, 'Log retention must be at least 1 day'],
      max: [365, 'Log retention must not exceed 365 days'],
      validate: {
        validator: Number.isInteger,
        message: 'Log retention days must be an integer',
      },
    },
    allowPublicStatusPages: {
      type: Boolean,
      default: true,
    },
  },
  { _id: false },
);

const workspaceSchema = new Schema<IWorkspace>(
  {
    name: {
      type: String,
      required: [true, 'Workspace name is required'],
      trim: true,
      minlength: [2, 'Workspace name must be at least 2 characters'],
      maxlength: [80, 'Workspace name must not exceed 80 characters'],
    },
    slug: {
      type: String,
      required: [true, 'Workspace slug is required'],
      unique: true, // Fast, globally unique slug lookup for routing
      trim: true,
      lowercase: true,
      minlength: [2, 'Workspace slug must be at least 2 characters'],
      maxlength: [80, 'Workspace slug must not exceed 80 characters'],
      validate: {
        validator: (value: string) => SLUG_PATTERN.test(value),
        message: 'Workspace slug must contain only lowercase letters, numbers, and hyphens',
      },
    },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: [500, 'Workspace description must not exceed 500 characters'],
    },
    ownerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Workspace ownerId is required'],
    },
    settings: {
      type: workspaceSettingsSchema,
      default: () => ({}),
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

// Supports looking up workspaces owned by a specific user.
workspaceSchema.index({ ownerId: 1 });

applySafeSerialization(workspaceSchema);

export const WorkspaceModel: Model<IWorkspace> = model<IWorkspace>('Workspace', workspaceSchema);
