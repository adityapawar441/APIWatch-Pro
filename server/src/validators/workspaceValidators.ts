import { z } from 'zod';
import { SLUG_PATTERN } from '../utilities/database.js';

export const createWorkspaceSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Workspace name must be at least 2 characters')
      .max(80, 'Workspace name must not exceed 80 characters'),
    description: z
      .string()
      .trim()
      .max(500, 'Description must not exceed 500 characters')
      .optional()
      .default(''),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(2, 'Slug must be at least 2 characters')
      .max(80, 'Slug must not exceed 80 characters')
      .regex(SLUG_PATTERN, 'Slug may only contain lowercase letters, numbers, and hyphens')
      .optional(),
  })
  .strict();

export const updateWorkspaceSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Workspace name must be at least 2 characters')
      .max(80, 'Workspace name must not exceed 80 characters')
      .optional(),
    description: z
      .string()
      .trim()
      .max(500, 'Description must not exceed 500 characters')
      .optional(),
    settings: z
      .object({
        timezone: z.string().trim().min(1).max(64).optional(),
        defaultMonitoringIntervalSeconds: z.number().int().min(10).max(86400).optional(),
        logRetentionDays: z.number().int().min(1).max(365).optional(),
        allowPublicStatusPages: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.name !== undefined || data.description !== undefined || data.settings !== undefined,
    { message: 'At least one updatable workspace field must be provided' },
  );

export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;
export type UpdateWorkspaceInput = z.infer<typeof updateWorkspaceSchema>;
