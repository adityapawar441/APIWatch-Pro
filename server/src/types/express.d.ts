import type { Types } from 'mongoose';
import type { IUser } from '../models/User.js';
import type { IWorkspace } from '../models/Workspace.js';
import type { WorkspaceRole } from '../models/WorkspaceMember.js';

export interface AuthenticatedContext {
  userId: string;
  sessionId: string;
  user: Pick<
    IUser,
    | 'name'
    | 'email'
    | 'avatar'
    | 'accountStatus'
    | 'isEmailVerified'
    | 'lastLoginAt'
    | 'createdAt'
    | 'updatedAt'
  > & { _id: Types.ObjectId };
}

export interface WorkspaceContext {
  workspaceId: string;
  workspace: IWorkspace & { _id: Types.ObjectId };
  role: WorkspaceRole;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthenticatedContext;
      workspaceContext?: WorkspaceContext;
    }
  }
}

export {};
