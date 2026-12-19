import { Schema, model, type Document, type Model, type Types } from 'mongoose';
import { applySafeSerialization } from '../utilities/database.js';

export const WORKSPACE_ROLES = ['owner', 'admin', 'developer', 'viewer'] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export interface IWorkspaceMember {
  workspaceId: Types.ObjectId;
  userId: Types.ObjectId;
  role: WorkspaceRole;
  joinedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type WorkspaceMemberDocument = IWorkspaceMember & Document;

const workspaceMemberSchema = new Schema<IWorkspaceMember>(
  {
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
    role: {
      type: String,
      enum: {
        values: WORKSPACE_ROLES,
        message: 'Invalid workspace role: {VALUE}',
      },
      required: [true, 'Workspace role is required'],
      default: 'viewer',
    },
    joinedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
    strict: true,
  },
);

// Prevents duplicate membership of the same user in the same workspace and powers auth lookups.
workspaceMemberSchema.index({ workspaceId: 1, userId: 1 }, { unique: true });

// Efficiently lists all workspaces a user belongs to.
workspaceMemberSchema.index({ userId: 1 });

applySafeSerialization(workspaceMemberSchema);

export const WorkspaceMemberModel: Model<IWorkspaceMember> = model<IWorkspaceMember>(
  'WorkspaceMember',
  workspaceMemberSchema,
);
