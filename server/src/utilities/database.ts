import { Types, type FilterQuery, type Schema } from 'mongoose';
import { AppError } from './appError.js';

const OBJECT_ID_HEX_PATTERN = /^[a-fA-F0-9]{24}$/;
const SENSITIVE_KEY_PATTERN =
  /password|passwd|secret|token|authorization|cookie|apikey|api_key|credential|privatekey|private_key|mongouri|mongo_uri|connectionstring/i;

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidObjectId(value: unknown): value is string | Types.ObjectId {
  if (value instanceof Types.ObjectId) {
    return true;
  }

  if (typeof value !== 'string') {
    return false;
  }

  return OBJECT_ID_HEX_PATTERN.test(value) && Types.ObjectId.isValid(value);
}

export function toObjectId(value: string | Types.ObjectId, fieldName = 'id'): Types.ObjectId {
  if (value instanceof Types.ObjectId) {
    return value;
  }

  if (!isValidObjectId(value)) {
    throw new AppError(`Invalid ObjectId for "${fieldName}"`, 400);
  }

  return new Types.ObjectId(value);
}

/**
 * Picks only explicitly allow-listed keys from untrusted input to prevent mass assignment
 * of protected fields such as `_id`, `workspaceId`, `role`, `passwordHash`, or timestamps.
 */
export function pickAllowedFields<T extends Record<string, unknown>, K extends keyof T>(
  input: T,
  allowedKeys: readonly K[],
): Partial<Pick<T, K>> {
  const result: Partial<Pick<T, K>> = {};

  for (const key of allowedKeys) {
    if (Object.prototype.hasOwnProperty.call(input, key) && input[key] !== undefined) {
      result[key] = input[key];
    }
  }

  return result;
}

/**
 * Builds a workspace-scoped query filter with a validated `workspaceId`.
 * IMPORTANT: Callers must STILL authorize the requesting user against `workspaceId`.
 * Schema helpers do not replace authentication or role-based access control.
 */
export function workspaceFilter<T>(
  workspaceId: string | Types.ObjectId,
  extra: FilterQuery<T> = {},
): FilterQuery<T> {
  const validatedWorkspaceId = toObjectId(workspaceId, 'workspaceId');
  return {
    ...extra,
    workspaceId: validatedWorkspaceId,
  };
}

/**
 * Recursively strips sensitive keys from arbitrary metadata (e.g. AuditLog payloads)
 * and caps nesting depth to prevent prototype pollution or excessive payloads.
 */
export function sanitizeMetadata(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || value === undefined) {
    return depth > 5 ? '[MAX_DEPTH]' : value;
  }

  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeMetadata(item, depth + 1));
  }

  if (value instanceof Date || value instanceof Types.ObjectId) {
    return value;
  }

  if (typeof value === 'object') {
    const sanitized: Record<string, unknown> = {};
    for (const [key, entryValue] of Object.entries(value as Record<string, unknown>)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        continue;
      }

      if (SENSITIVE_KEY_PATTERN.test(key)) {
        sanitized[key] = '[REDACTED]';
      } else {
        sanitized[key] = sanitizeMetadata(entryValue, depth + 1);
      }
    }
    return sanitized;
  }

  if (typeof value === 'string') {
    return value.replace(/mongodb(?:\+srv)?:\/\/[^\s]+/gi, '[REDACTED_MONGODB_URI]').slice(0, 1000);
  }

  return value;
}

/**
 * Removes internal Mongoose fields (`__v`) and any explicitly hidden fields
 * during both `toJSON` and `toObject` serialization.
 */
export function applySafeSerialization(schema: Schema, hiddenFields: readonly string[] = []): void {
  const transform = (_doc: unknown, ret: Record<string, unknown>) => {
    delete ret.__v;
    for (const field of hiddenFields) {
      delete ret[field];
    }
    return ret;
  };

  schema.set('toJSON', { virtuals: false, transform });
  schema.set('toObject', { virtuals: false, transform });
}

export function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    // Reject embedded credentials (e.g. https://user:pass@example.com) in monitor URLs.
    if (parsed.username || parsed.password) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
