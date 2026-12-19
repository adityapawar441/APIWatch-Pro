import type { Permission, WorkspaceSummary } from '../types/auth';

export function hasWorkspacePermission(
  workspace: WorkspaceSummary | null | undefined,
  permission: Permission,
): boolean {
  if (!workspace) {
    return false;
  }
  return workspace.permissions.includes(permission);
}

export function slugifyWorkspaceName(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export interface PasswordCheckItem {
  label: string;
  met: boolean;
}

export function evaluatePasswordRequirements(password: string): PasswordCheckItem[] {
  return [
    { label: 'At least 12 characters (long passphrases encouraged)', met: password.length >= 12 },
    { label: 'Under 128 characters', met: password.length <= 128 },
    {
      label: 'Mix of words, letters, numbers, or symbols',
      met:
        password.length >= 12 &&
        (/[A-Z]/.test(password) ||
          /\d/.test(password) ||
          /[^a-zA-Z0-9]/.test(password) ||
          /\s/.test(password.trim())),
    },
  ];
}
