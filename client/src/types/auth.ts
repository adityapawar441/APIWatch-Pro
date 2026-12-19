export type WorkspaceRole = 'owner' | 'admin' | 'developer' | 'viewer';

export type Permission =
  | 'workspace:read'
  | 'workspace:update'
  | 'workspace:delete'
  | 'workspace:manage_settings'
  | 'member:read'
  | 'member:manage'
  | 'member:assign_admin'
  | 'monitor:read'
  | 'monitor:create'
  | 'monitor:update'
  | 'monitor:delete'
  | 'incident:read'
  | 'incident:manage'
  | 'analytics:read'
  | 'status_page:read'
  | 'status_page:manage';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  avatar: string | null;
  accountStatus: 'active' | 'suspended' | 'pending' | 'deactivated';
  isEmailVerified: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceSettings {
  timezone: string;
  defaultMonitoringIntervalSeconds: number;
  logRetentionDays: number;
  allowPublicStatusPages: boolean;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  description: string;
  ownerId: string;
  role: WorkspaceRole;
  permissions: Permission[];
  settings: WorkspaceSettings;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceMemberInfo {
  id: string;
  userId: string;
  name: string;
  email: string;
  avatar: string | null;
  role: WorkspaceRole;
  joinedAt: string;
}

export interface AuthResponse {
  user: PublicUser;
  accessToken: string;
  workspaces: WorkspaceSummary[];
}

export interface MeResponse {
  user: PublicUser;
  workspaces: WorkspaceSummary[];
}

export interface ApiErrorPayload {
  status: 'error';
  message: string;
  code?: string;
  details?: Array<{ field: string; message: string }>;
}
