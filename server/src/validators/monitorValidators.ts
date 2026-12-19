import { z } from 'zod';
import {
  API_KEY_LOCATIONS,
  ASSERTION_TYPES,
  HTTP_METHODS,
  MONITOR_AUTH_TYPES,
  MONITOR_INTERVAL_OPTIONS,
} from '../models/index.js';
import {
  SENSITIVE_HEADER_PATTERN,
  isRestrictedHeaderName,
  normalizeAndValidateUrlSyntax,
} from '../utilities/ssrfGuard.js';

const NON_READ_ONLY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const headerSchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(1, 'Header name is required')
      .max(100, 'Header name must not exceed 100 characters')
      .refine((k) => !isRestrictedHeaderName(k), {
        message: 'This header is restricted and cannot be overridden',
      })
      .refine(
        (k) => !SENSITIVE_HEADER_PATTERN.test(k),
        'Use the encrypted Authentication fields for credentials',
      ),
    value: z
      .string()
      .regex(/^[^\r\n]*$/)
      .max(2000, 'Header value must not exceed 2000 characters'),
  })
  .strict();

const assertionSchema = z
  .object({
    type: z.enum(ASSERTION_TYPES),
    path: z.string().trim().max(200).nullable().optional(),
    expectedValue: z
      .union([z.string().max(500), z.number(), z.boolean()])
      .nullable()
      .optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      (data.type === 'json_field_exists' || data.type === 'json_field_equals') &&
      (!data.path || data.path.trim().length === 0)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'JSON path is required for this assertion type',
        path: ['path'],
      });
    }
    if (
      data.type === 'body_contains' &&
      (data.expectedValue === null ||
        data.expectedValue === undefined ||
        String(data.expectedValue).trim().length === 0)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Expected text is required for body_contains assertion',
        path: ['expectedValue'],
      });
    }
    if (data.type === 'response_time_lt') {
      const n = Number(data.expectedValue);
      if (!Number.isFinite(n) || n < 50 || n > 60000) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Response time assertion threshold must be between 50 and 60000 ms',
          path: ['expectedValue'],
        });
      }
    }
  });

const authInputSchema = z
  .object({
    type: z.enum(MONITOR_AUTH_TYPES).default('none'),
    username: z.string().trim().max(128).nullable().optional(),
    apiKeyName: z
      .string()
      .trim()
      .max(100)
      .regex(/^[a-zA-Z0-9_.-]+$/)
      .nullable()
      .optional(),
    apiKeyLocation: z.enum(API_KEY_LOCATIONS).default('header').optional(),
    /** Optional plaintext secret sent only over HTTPS during create/replace. */
    secret: z.string().max(4096).nullable().optional(),
    /** Set true to explicitly clear an existing stored secret during update. */
    clearSecret: z.boolean().optional(),
  })
  .strict()
  .refine(
    (a) =>
      a.type !== 'api_key' ||
      !a.apiKeyName ||
      a.apiKeyLocation === 'query' ||
      !isRestrictedHeaderName(a.apiKeyName),
    'Invalid API key header',
  );

const safeUrlSchema = z
  .string()
  .trim()
  .min(8, 'Target URL is required')
  .max(2048, 'Target URL must not exceed 2048 characters')
  .superRefine((val, ctx) => {
    try {
      normalizeAndValidateUrlSyntax(val);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Invalid target URL';
      ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    }
  });

const jsonBodySchema = z
  .string()
  .max(65536, 'Request body must not exceed 64 KB')
  .nullable()
  .optional()
  .superRefine((val, ctx) => {
    if (!val || !val.trim()) return;
    try {
      JSON.parse(val);
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Request body must be valid JSON' });
    }
  });

const intervalSchema = z
  .number()
  .int()
  .refine((n) => (MONITOR_INTERVAL_OPTIONS as readonly number[]).includes(n), {
    message: 'Interval must be one of 30, 60, 300, 600, or 900 seconds',
  });

const baseFields = {
  name: z
    .string()
    .trim()
    .min(2, 'Monitor name must be at least 2 characters')
    .max(120, 'Monitor name must not exceed 120 characters'),
  description: z.string().trim().max(500).default(''),
  url: safeUrlSchema,
  tags: z.array(z.string().trim().min(1).max(32)).max(10).default([]),
  method: z.enum(HTTP_METHODS).default('GET'),
  headers: z.array(headerSchema).max(20).default([]),
  body: jsonBodySchema,
  auth: authInputSchema.default({ type: 'none' }),
  authorizationConfirmed: z.boolean().default(false),
  allowScheduledExecution: z.boolean().default(false),
  intervalSeconds: intervalSchema.default(60),
  timeoutMs: z.number().int().min(1000).max(30000).default(10000),
  expectedStatusCodes: z
    .array(z.number().int().min(100).max(599))
    .min(1, 'Select at least one expected HTTP status code')
    .max(10)
    .default([200]),
  responseTimeThresholdMs: z.number().int().min(50).max(60000).default(1500),
  importance: z.enum(['low', 'normal', 'high', 'critical']).default('normal'),
  performanceIncidents: z.boolean().default(false),
  anomalyThreshold: z.number().int().min(2).max(12).default(4),
  consecutiveFailureThreshold: z.number().int().min(1).max(20).default(3),
  consecutiveRecoveryThreshold: z.number().int().min(1).max(20).default(2),
  followRedirects: z.boolean().default(false),
  maxRedirects: z.number().int().min(0).max(5).default(3),
  assertions: z.array(assertionSchema).max(10).default([]),
  isActive: z.boolean().default(true),
};

export const createMonitorSchema = z
  .object({
    workspaceId: z.string().trim().min(24).max(24).optional(),
    ...baseFields,
  })
  .strict()
  .superRefine((data, ctx) => {
    if (NON_READ_ONLY_METHODS.has(data.method) && !data.authorizationConfirmed) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'You must confirm ownership or explicit authorization before monitoring non-read-only HTTP methods',
        path: ['authorizationConfirmed'],
      });
    }

    if (data.auth.type === 'api_key' && (!data.auth.apiKeyName || !data.auth.apiKeyName.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'API key header or query parameter name is required',
        path: ['auth', 'apiKeyName'],
      });
    }
    if (data.auth.type === 'basic' && (!data.auth.username || !data.auth.username.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Username is required for Basic authentication',
        path: ['auth', 'username'],
      });
    }
    if (data.auth.type !== 'none' && (!data.auth.secret || !data.auth.secret.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A secret value is required for the selected authentication type',
        path: ['auth', 'secret'],
      });
    }
  });

export const updateMonitorSchema = z
  .object({
    name: baseFields.name.optional(),
    description: z.string().trim().max(500).optional(),
    url: safeUrlSchema.optional(),
    tags: z.array(z.string().trim().min(1).max(32)).max(10).optional(),
    method: z.enum(HTTP_METHODS).optional(),
    headers: z.array(headerSchema).max(20).optional(),
    body: jsonBodySchema,
    auth: authInputSchema.optional(),
    authorizationConfirmed: z.boolean().optional(),
    allowScheduledExecution: z.boolean().optional(),
    intervalSeconds: intervalSchema.optional(),
    timeoutMs: z.number().int().min(1000).max(30000).optional(),
    expectedStatusCodes: z.array(z.number().int().min(100).max(599)).min(1).max(10).optional(),
    responseTimeThresholdMs: z.number().int().min(50).max(60000).optional(),
    importance: z.enum(['low', 'normal', 'high', 'critical']).optional(),
    performanceIncidents: z.boolean().optional(),
    anomalyThreshold: z.number().int().min(2).max(12).optional(),
    consecutiveFailureThreshold: z.number().int().min(1).max(20).optional(),
    consecutiveRecoveryThreshold: z.number().int().min(1).max(20).optional(),
    followRedirects: z.boolean().optional(),
    maxRedirects: z.number().int().min(0).max(5).optional(),
    assertions: z.array(assertionSchema).max(10).optional(),
  })
  .strict();

export type CreateMonitorInput = z.infer<typeof createMonitorSchema>;
export type UpdateMonitorInput = z.infer<typeof updateMonitorSchema>;
