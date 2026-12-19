import type { WorkspaceRole } from '../models/WorkspaceMember.js';

export const PERMISSIONS = [
  'workspace:read',
  'workspace:update',
  'workspace:delete',
  'workspace:manage_settings',
  'member:read',
  'member:manage',
  'member:assign_admin',
  'monitor:read',
  'monitor:create',
  'monitor:update',
  'monitor:delete',
  'incident:read',
  'incident:manage',
  'analytics:read',
  'status_page:read',
  'status_page:manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMISSIONS: Readonly<Record<WorkspaceRole, readonly Permission[]>> = {
  owner: PERMISSIONS,
  admin: [
    'workspace:read',
    'member:read',
    'member:manage',
    'monitor:read',
    'monitor:create',
    'monitor:update',
    'monitor:delete',
    'incident:read',
    'incident:manage',
    'analytics:read',
    'status_page:read',
    'status_page:manage',
  ],
  developer: [
    'workspace:read',
    'member:read',
    'monitor:read',
    'monitor:create',
    'monitor:update',
    'incident:read',
    'incident:manage',
    'analytics:read',
    'status_page:read',
  ],
  viewer: [
    'workspace:read',
    'member:read',
    'monitor:read',
    'incident:read',
    'analytics:read',
    'status_page:read',
  ],
};

const ROLE_HIERARCHY: Readonly<Record<WorkspaceRole, number>> = {
  viewer: 1,
  developer: 2,
  admin: 3,
  owner: 4,
};

export function hasPermission(role: WorkspaceRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function getPermissionsForRole(role: WorkspaceRole): readonly Permission[] {
  return ROLE_PERMISSIONS[role];
}

/**
 * Prevents privilege escalation when assigning or modifying roles in future member
 * management endpoints. Owners can manage non-owner roles; admins can manage
 * developer/viewer roles only.
 */
export function canAssignRole(actorRole: WorkspaceRole, targetRole: WorkspaceRole): boolean {
  if (targetRole === 'owner') {
    return false;
  }
  if (actorRole === 'owner') {
    return true;
  }
  if (actorRole === 'admin') {
    return ROLE_HIERARCHY[targetRole] < ROLE_HIERARCHY.admin;
  }
  return false;
}
