import { getUptime24h } from './monitoringMetricsService.js';
import { publish } from '../sockets/bridge.js';
import type { FilterQuery, Types } from 'mongoose';
import { env } from '../configuration/env.js';
import {
  AuditLogModel,
  MonitoringLogModel,
  MonitorModel,
  type IMonitor,
  type IMonitorAuthConfig,
  type MonitorStatus,
} from '../models/index.js';
import { AppError } from '../utilities/appError.js';
import { toObjectId } from '../utilities/database.js';
import { encryptSecret } from '../utilities/encryption.js';
import { redactHeadersForLog, SENSITIVE_HEADER_PATTERN } from '../utilities/ssrfGuard.js';
import type { CreateMonitorInput, UpdateMonitorInput } from '../validators/monitorValidators.js';
import { removeMonitorSchedule, syncMonitorSchedule } from './schedulerService.js';

const NON_READ_ONLY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export interface SafeMonitorAuth {
  type: IMonitorAuthConfig['type'];
  username: string | null;
  apiKeyName: string | null;
  apiKeyLocation: IMonitorAuthConfig['apiKeyLocation'];
  hasSecret: boolean;
}

export interface SafeMonitorDTO {
  id: string;
  workspaceId: string;
  createdBy: string;
  name: string;
  description: string;
  url: string;
  tags: string[];
  method: IMonitor['method'];
  headers: Array<{ key: string; value: string; redacted?: boolean }>;
  body: string | null;
  auth: SafeMonitorAuth;
  authorizationConfirmed: boolean;
  allowScheduledExecution: boolean;
  configVersion: number;
  scheduleEnabled: boolean;
  intervalSeconds: number;
  timeoutMs: number;
  expectedStatusCode: number;
  expectedStatusCodes: number[];
  responseTimeThresholdMs: number;
  importance: 'low' | 'normal' | 'high' | 'critical';
  performanceIncidents: boolean;
  anomalyThreshold: number;
  consecutiveFailureThreshold: number;
  consecutiveRecoveryThreshold: number;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  followRedirects: boolean;
  maxRedirects: number;
  assertions: IMonitor['assertions'];
  status: MonitorStatus;
  isActive: boolean;
  lastCheckedAt: string | null;
  lastScheduledAt: string | null;
  lastSuccessfulCheckAt: string | null;
  nextEstimatedCheckAt: string | null;
  lastResponseTimeMs: number | null;
  lastStatusCode: number | null;
  lastErrorMessage: string | null;
  lastCheckSource: 'manual' | 'scheduled' | null;
  createdAt: string;
  updatedAt: string;
}

export function serializeMonitor(doc: IMonitor & { _id: Types.ObjectId }): SafeMonitorDTO {
  return {
    id: String(doc._id),
    workspaceId: String(doc.workspaceId),
    createdBy: String(doc.createdBy),
    name: doc.name,
    description: doc.description,
    url: doc.url,
    tags: doc.tags ?? [],
    method: doc.method,
    headers: (doc.headers ?? []).map((h) => ({
      key: h.key,
      value: SENSITIVE_HEADER_PATTERN.test(h.key) ? '[REDACTED]' : h.value,
      redacted: SENSITIVE_HEADER_PATTERN.test(h.key),
    })),
    body: doc.body ?? null,
    auth: {
      type: doc.auth?.type ?? 'none',
      username: doc.auth?.username ?? null,
      apiKeyName: doc.auth?.apiKeyName ?? null,
      apiKeyLocation: doc.auth?.apiKeyLocation ?? 'header',
      hasSecret: Boolean(doc.auth?.hasSecret),
    },
    authorizationConfirmed: Boolean(doc.authorizationConfirmed),
    allowScheduledExecution: Boolean(doc.allowScheduledExecution),
    configVersion: doc.configVersion ?? 1,
    scheduleEnabled: Boolean(doc.scheduleEnabled),
    intervalSeconds: doc.intervalSeconds,
    timeoutMs: doc.timeoutMs,
    expectedStatusCode: doc.expectedStatusCode,
    expectedStatusCodes:
      doc.expectedStatusCodes && doc.expectedStatusCodes.length > 0
        ? doc.expectedStatusCodes
        : [doc.expectedStatusCode],
    responseTimeThresholdMs: doc.responseTimeThresholdMs,
    importance: doc.importance ?? 'normal',
    performanceIncidents: doc.performanceIncidents ?? false,
    anomalyThreshold: doc.anomalyThreshold ?? 4,
    consecutiveFailureThreshold: doc.consecutiveFailureThreshold ?? 3,
    consecutiveRecoveryThreshold: doc.consecutiveRecoveryThreshold ?? 2,
    consecutiveFailures: doc.consecutiveFailures ?? 0,
    consecutiveSuccesses: doc.consecutiveSuccesses ?? 0,
    followRedirects: Boolean(doc.followRedirects),
    maxRedirects: doc.maxRedirects ?? 3,
    assertions: doc.assertions ?? [],
    status: doc.status,
    isActive: Boolean(doc.isActive),
    lastCheckedAt: doc.lastCheckedAt ? new Date(doc.lastCheckedAt).toISOString() : null,
    lastScheduledAt: doc.lastScheduledAt ? new Date(doc.lastScheduledAt).toISOString() : null,
    lastSuccessfulCheckAt: doc.lastSuccessfulCheckAt
      ? new Date(doc.lastSuccessfulCheckAt).toISOString()
      : null,
    nextEstimatedCheckAt: doc.nextEstimatedCheckAt
      ? new Date(doc.nextEstimatedCheckAt).toISOString()
      : null,
    lastResponseTimeMs: doc.lastResponseTimeMs ?? null,
    lastStatusCode: doc.lastStatusCode ?? null,
    lastErrorMessage: doc.lastErrorMessage ?? null,
    lastCheckSource: doc.lastCheckSource ?? null,
    createdAt: new Date(doc.createdAt).toISOString(),
    updatedAt: new Date(doc.updatedAt).toISOString(),
  };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeTags(tags: string[] | undefined): string[] {
  if (!tags) return [];
  return Array.from(
    new Set(
      tags
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 10),
    ),
  );
}

export async function createMonitor(
  workspaceId: Types.ObjectId,
  actorId: Types.ObjectId,
  input: CreateMonitorInput,
): Promise<SafeMonitorDTO> {
  if (input.isActive) {
    const activeCount = await MonitorModel.countDocuments({
      workspaceId,
      deletedAt: null,
      isActive: true,
      status: { $ne: 'paused' },
    });
    if (activeCount >= env.monitorMaxActivePerWorkspace) {
      throw new AppError(
        `Maximum active monitor limit (${env.monitorMaxActivePerWorkspace}) reached for this workspace.`,
        409,
        { code: 'MONITOR_LIMIT_REACHED' },
      );
    }
  }

  if (input.auth.type !== 'none' && new URL(input.url).protocol !== 'https:')
    throw new AppError('Authenticated monitors require HTTPS', 400);
  const isNonReadOnly = NON_READ_ONLY_METHODS.has(input.method);

  const authConfig: IMonitorAuthConfig = {
    type: input.auth.type,
    username: input.auth.type === 'basic' ? (input.auth.username ?? null) : null,
    apiKeyName: input.auth.type === 'api_key' ? (input.auth.apiKeyName ?? null) : null,
    apiKeyLocation: input.auth.type === 'api_key' ? (input.auth.apiKeyLocation ?? 'header') : null,
    encryptedSecret: null,
    hasSecret: false,
  };

  if (input.auth.type !== 'none' && input.auth.secret && input.auth.secret.trim()) {
    authConfig.encryptedSecret = encryptSecret(input.auth.secret.trim());
    authConfig.hasSecret = true;
  }

  const monitor = await MonitorModel.create({
    workspaceId,
    createdBy: actorId,
    name: input.name,
    description: input.description ?? '',
    url: input.url,
    tags: normalizeTags(input.tags),
    method: input.method,
    headers: input.headers ?? [],
    body: input.body && input.body.trim() ? input.body : null,
    auth: authConfig,
    authorizationConfirmed: input.authorizationConfirmed,
    // Keep repeated execution of non-read-only methods disabled by default unless explicitly opted in.
    allowScheduledExecution: isNonReadOnly ? Boolean(input.allowScheduledExecution) : true,
    intervalSeconds: input.intervalSeconds,
    timeoutMs: input.timeoutMs,
    expectedStatusCode: input.expectedStatusCodes[0] ?? 200,
    expectedStatusCodes: input.expectedStatusCodes,
    responseTimeThresholdMs: input.responseTimeThresholdMs,
    importance: input.importance,
    performanceIncidents: input.performanceIncidents,
    anomalyThreshold: input.anomalyThreshold,
    consecutiveFailureThreshold: input.consecutiveFailureThreshold,
    consecutiveRecoveryThreshold: input.consecutiveRecoveryThreshold,
    followRedirects: input.followRedirects,
    maxRedirects: input.maxRedirects,
    assertions: input.assertions ?? [],
    status: input.isActive ? 'pending' : 'paused',
    isActive: input.isActive,
    deletedAt: null,
  });

  const scheduleSync = await syncMonitorSchedule(monitor.toObject());
  const refreshed = await MonitorModel.findById(monitor._id).lean();

  await AuditLogModel.create({
    workspaceId,
    performedBy: actorId,
    action: 'monitor.created',
    resourceType: 'monitor',
    resourceId: monitor._id,
    metadata: {
      name: monitor.name,
      method: monitor.method,
      authType: monitor.auth.type,
      scheduled: scheduleSync.scheduled,
      headerKeys: Object.keys(
        redactHeadersForLog(
          Object.fromEntries((monitor.headers ?? []).map((h) => [h.key, h.value])),
        ),
      ),
    },
  });
  publish({
    type: 'monitor:created',
    workspaceId: String(workspaceId),
    monitorId: String(monitor._id),
    configVersion: monitor.configVersion,
    status: monitor.status,
  });

  return serializeMonitor(refreshed ?? monitor.toObject());
}

export interface ListMonitorsQuery {
  page: number;
  limit: number;
  search?: string;
  status?: MonitorStatus;
  method?: string;
  tag?: string;
  sortBy?: 'name' | 'createdAt' | 'responseTime';
  sortOrder?: 'asc' | 'desc';
}

export async function listMonitors(workspaceId: Types.ObjectId, query: ListMonitorsQuery) {
  const filter: FilterQuery<IMonitor> = {
    workspaceId,
    deletedAt: null,
  };

  if (query.status) {
    filter.status = query.status;
  }

  if (query.method) {
    filter.method = query.method.toUpperCase();
  }

  if (query.tag) {
    filter.tags = query.tag.trim().toLowerCase();
  }

  if (query.search && query.search.trim()) {
    const safeRegex = new RegExp(escapeRegex(query.search.trim()), 'i');
    filter.$or = [{ name: safeRegex }, { url: safeRegex }];
  }

  const sortDirection = query.sortOrder === 'asc' ? 1 : -1;
  const sortField =
    query.sortBy === 'name'
      ? 'name'
      : query.sortBy === 'responseTime'
        ? 'lastResponseTimeMs'
        : 'createdAt';

  const skip = (query.page - 1) * query.limit;

  const [items, total, statusBuckets] = await Promise.all([
    MonitorModel.find(filter)
      .sort({ [sortField]: sortDirection })
      .skip(skip)
      .limit(query.limit)
      .lean(),
    MonitorModel.countDocuments(filter),
    MonitorModel.aggregate<{ _id: string; count: number }>([
      { $match: { workspaceId, deletedAt: null } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
  ]);

  const uptime = await getUptime24h(workspaceId, items);
  const counts = {
    total: 0,
    operational: 0,
    degraded: 0,
    down: 0,
    pending: 0,
    paused: 0,
  };
  for (const bucket of statusBuckets) {
    counts.total += bucket.count;
    if (bucket._id in counts) {
      counts[bucket._id as keyof typeof counts] = bucket.count;
    }
  }

  return {
    items: items.map((item) => ({
      ...serializeMonitor(item),
      uptime24h: uptime.get(String(item._id)) ?? null,
    })),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    },
    counts,
  };
}

export async function getMonitorById(
  monitorId: Types.ObjectId,
  workspaceId: Types.ObjectId,
): Promise<SafeMonitorDTO> {
  const monitor = await MonitorModel.findOne({
    _id: monitorId,
    workspaceId,
    deletedAt: null,
  }).lean();

  if (!monitor) {
    throw new AppError('Monitor not found', 404, { code: 'MONITOR_NOT_FOUND' });
  }

  return serializeMonitor(monitor);
}

export async function updateMonitor(
  monitorId: Types.ObjectId,
  workspaceId: Types.ObjectId,
  actorId: Types.ObjectId,
  input: UpdateMonitorInput,
): Promise<SafeMonitorDTO> {
  const existing = await MonitorModel.findOne({
    _id: monitorId,
    workspaceId,
    deletedAt: null,
  }).select('+auth.encryptedSecret');

  if (!existing) {
    throw new AppError('Monitor not found', 404, { code: 'MONITOR_NOT_FOUND' });
  }

  const nextMethod = input.method ?? existing.method;
  const nextAuthConfirmed = input.authorizationConfirmed ?? existing.authorizationConfirmed;
  if (NON_READ_ONLY_METHODS.has(nextMethod) && !nextAuthConfirmed) {
    throw new AppError(
      'You must confirm ownership or explicit authorization before monitoring non-read-only HTTP methods',
      400,
      { code: 'AUTHORIZATION_CONFIRMATION_REQUIRED' },
    );
  }

  const destination = new URL(input.url ?? existing.url);
  if (input.auth?.type === 'api_key' && !(input.auth.apiKeyName ?? existing.auth?.apiKeyName))
    throw new AppError('API key name required', 400);
  if (input.auth?.type === 'basic' && !(input.auth.username ?? existing.auth?.username))
    throw new AppError('Username required', 400);
  const keepsSecret =
    existing.auth?.hasSecret &&
    input.auth?.type !== 'none' &&
    !input.auth?.clearSecret &&
    !input.auth?.secret?.trim();
  if ((keepsSecret || input.auth?.secret?.trim()) && destination.protocol !== 'https:')
    throw new AppError('Authenticated monitors require HTTPS', 400);
  if (
    keepsSecret &&
    (destination.origin !== new URL(existing.url).origin ||
      (input.auth && input.auth.type !== existing.auth.type))
  )
    throw new AppError(
      'Clear or replace the credential when changing destination or authentication method',
      400,
    );
  const patch: Record<string, unknown> = {};
  if (input.url && input.url !== existing.url)
    Object.assign(patch, {
      lastScheduledAt: null,
      scheduledStatus: 'pending',
      lastScheduledLogId: null,
      status: existing.isActive ? 'pending' : 'paused',
    });
  if (input.name !== undefined) patch.name = input.name;
  if (input.description !== undefined) patch.description = input.description;
  if (input.url !== undefined) patch.url = input.url;
  if (input.tags !== undefined) patch.tags = normalizeTags(input.tags);
  if (input.method !== undefined) patch.method = input.method;
  if (input.headers !== undefined) patch.headers = input.headers;
  if (input.body !== undefined) patch.body = input.body && input.body.trim() ? input.body : null;
  if (input.authorizationConfirmed !== undefined) {
    patch.authorizationConfirmed = input.authorizationConfirmed;
  }
  if (input.allowScheduledExecution !== undefined) {
    patch.allowScheduledExecution = input.allowScheduledExecution;
  }
  if (input.intervalSeconds !== undefined) patch.intervalSeconds = input.intervalSeconds;
  if (input.timeoutMs !== undefined) patch.timeoutMs = input.timeoutMs;
  if (input.expectedStatusCodes !== undefined) {
    patch.expectedStatusCodes = input.expectedStatusCodes;
    patch.expectedStatusCode = input.expectedStatusCodes[0] ?? 200;
  }
  if (input.responseTimeThresholdMs !== undefined) {
    patch.responseTimeThresholdMs = input.responseTimeThresholdMs;
  }
  for (const field of ['importance', 'performanceIncidents', 'anomalyThreshold'] as const)
    if (input[field] !== undefined) patch[field] = input[field];
  patch.consecutiveFailures = 0;
  patch.consecutiveSuccesses = 0;
  if (input.consecutiveFailureThreshold !== undefined) {
    patch.consecutiveFailureThreshold = input.consecutiveFailureThreshold;
  }
  if (input.consecutiveRecoveryThreshold !== undefined) {
    patch.consecutiveRecoveryThreshold = input.consecutiveRecoveryThreshold;
  }
  if (input.followRedirects !== undefined) patch.followRedirects = input.followRedirects;
  if (input.maxRedirects !== undefined) patch.maxRedirects = input.maxRedirects;
  if (input.assertions !== undefined) patch.assertions = input.assertions;

  if (input.auth !== undefined) {
    if (input.auth.type === 'none') {
      patch.auth = {
        type: 'none',
        username: null,
        apiKeyName: null,
        apiKeyLocation: null,
        encryptedSecret: null,
        hasSecret: false,
      };
    } else {
      const nextSecret = input.auth.clearSecret
        ? null
        : input.auth.secret && input.auth.secret.trim()
          ? encryptSecret(input.auth.secret.trim())
          : (existing.auth.encryptedSecret ?? null);

      patch.auth = {
        type: input.auth.type,
        username:
          input.auth.type === 'basic'
            ? (input.auth.username ?? existing.auth.username ?? null)
            : null,
        apiKeyName:
          input.auth.type === 'api_key'
            ? (input.auth.apiKeyName ?? existing.auth.apiKeyName ?? null)
            : null,
        apiKeyLocation:
          input.auth.type === 'api_key'
            ? (input.auth.apiKeyLocation ?? existing.auth.apiKeyLocation ?? 'header')
            : null,
        encryptedSecret: nextSecret,
        hasSecret: Boolean(nextSecret),
      };
    }
  }

  const updated = await MonitorModel.findOneAndUpdate(
    { _id: monitorId, workspaceId, deletedAt: null, configVersion: existing.configVersion },
    { $set: patch, $inc: { configVersion: 1 } },
    { new: true, runValidators: true },
  ).lean();

  if (!updated) {
    throw new AppError('Monitor changed while editing. Reload and retry.', 409, {
      code: 'STALE_CONFIG_VERSION',
    });
  }

  await syncMonitorSchedule(updated);
  const refreshed = await MonitorModel.findById(updated._id).lean();

  await AuditLogModel.create({
    workspaceId,
    performedBy: actorId,
    action: 'monitor.updated',
    resourceType: 'monitor',
    resourceId: monitorId,
    metadata: { updatedFields: Object.keys(patch).filter((k) => k !== 'auth' && k !== 'headers') },
  });
  publish({
    type: 'monitor:updated',
    workspaceId: String(workspaceId),
    monitorId: String(updated._id),
    configVersion: updated.configVersion,
    status: updated.status,
  });

  return serializeMonitor(refreshed ?? updated);
}

export async function pauseMonitor(
  monitorId: Types.ObjectId,
  workspaceId: Types.ObjectId,
  actorId: Types.ObjectId,
): Promise<SafeMonitorDTO> {
  const updated = await MonitorModel.findOneAndUpdate(
    { _id: monitorId, workspaceId, deletedAt: null },
    {
      $set: {
        status: 'paused',
        isActive: false,
        scheduleEnabled: false,
        nextEstimatedCheckAt: null,
      },
      $inc: { configVersion: 1 },
    },
    { new: true },
  ).lean();

  if (!updated) {
    throw new AppError('Monitor not found', 404, { code: 'MONITOR_NOT_FOUND' });
  }

  await removeMonitorSchedule(monitorId);

  await AuditLogModel.create({
    workspaceId,
    performedBy: actorId,
    action: 'monitor.paused',
    resourceType: 'monitor',
    resourceId: monitorId,
    metadata: { name: updated.name },
  });
  publish({
    type: 'monitor:paused',
    workspaceId: String(workspaceId),
    monitorId: String(updated._id),
    configVersion: updated.configVersion,
    status: updated.status,
  });

  return serializeMonitor(updated);
}

export async function resumeMonitor(
  monitorId: Types.ObjectId,
  workspaceId: Types.ObjectId,
  actorId: Types.ObjectId,
): Promise<SafeMonitorDTO> {
  const existing = await MonitorModel.findOne({ _id: monitorId, workspaceId, deletedAt: null });
  if (!existing) {
    throw new AppError('Monitor not found', 404, { code: 'MONITOR_NOT_FOUND' });
  }

  const activeCount = await MonitorModel.countDocuments({
    workspaceId,
    deletedAt: null,
    isActive: true,
    status: { $ne: 'paused' },
    _id: { $ne: monitorId },
  });
  if (activeCount >= env.monitorMaxActivePerWorkspace) {
    throw new AppError(
      `Maximum active monitor limit (${env.monitorMaxActivePerWorkspace}) reached for this workspace.`,
      409,
      { code: 'MONITOR_LIMIT_REACHED' },
    );
  }

  existing.isActive = true;
  existing.status = 'pending';
  existing.scheduledStatus = 'pending';
  existing.consecutiveFailures = 0;
  existing.consecutiveSuccesses = 0;
  existing.configVersion = (existing.configVersion ?? 1) + 1;
  await existing.save();

  await syncMonitorSchedule(existing.toObject());
  const refreshed = await MonitorModel.findById(existing._id).lean();

  await AuditLogModel.create({
    workspaceId,
    performedBy: actorId,
    action: 'monitor.resumed',
    resourceType: 'monitor',
    resourceId: monitorId,
    metadata: { name: existing.name },
  });
  publish({
    type: 'monitor:resumed',
    workspaceId: String(workspaceId),
    monitorId: String(existing._id),
    configVersion: existing.configVersion,
    status: existing.status,
  });

  return serializeMonitor(refreshed ?? existing.toObject());
}

export async function softDeleteMonitor(
  monitorId: Types.ObjectId,
  workspaceId: Types.ObjectId,
  actorId: Types.ObjectId,
): Promise<void> {
  const deleted = await MonitorModel.findOneAndUpdate(
    { _id: monitorId, workspaceId, deletedAt: null },
    {
      $set: {
        deletedAt: new Date(),
        isActive: false,
        status: 'paused',
        scheduleEnabled: false,
        nextEstimatedCheckAt: null,
      },
      $inc: { configVersion: 1 },
    },
    { new: true },
  );

  if (!deleted) {
    throw new AppError('Monitor not found', 404, { code: 'MONITOR_NOT_FOUND' });
  }

  await removeMonitorSchedule(monitorId);

  await AuditLogModel.create({
    workspaceId,
    performedBy: actorId,
    action: 'monitor.deleted',
    resourceType: 'monitor',
    resourceId: monitorId,
    metadata: { name: deleted.name },
  });
  publish({
    type: 'monitor:deleted',
    workspaceId: String(workspaceId),
    monitorId: String(deleted._id),
    configVersion: deleted.configVersion,
    status: deleted.status,
  });
}

export async function listMonitorLogs(
  monitorId: Types.ObjectId,
  workspaceId: Types.ObjectId,
  page: number,
  limit: number,
) {
  const exists = await MonitorModel.exists({ _id: monitorId, workspaceId, deletedAt: null });
  if (!exists) {
    throw new AppError('Monitor not found', 404, { code: 'MONITOR_NOT_FOUND' });
  }

  const skip = (page - 1) * limit;
  const [logs, total] = await Promise.all([
    MonitoringLogModel.find({ monitorId, workspaceId })
      .sort({ checkedAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    MonitoringLogModel.countDocuments({ monitorId, workspaceId }),
  ]);

  return {
    items: logs.map((log) => ({
      id: String(log._id),
      executionId: log.executionId,
      source: log.source ?? 'manual',
      configVersion: log.configVersion ?? 1,
      scheduledAt: log.scheduledAt ? new Date(log.scheduledAt).toISOString() : null,
      startedAt: log.startedAt ? new Date(log.startedAt).toISOString() : null,
      completedAt: log.completedAt ? new Date(log.completedAt).toISOString() : null,
      checkedAt: new Date(log.checkedAt).toISOString(),
      responseTimeMs: log.responseTimeMs,
      workerProcessingDurationMs: log.workerProcessingDurationMs ?? null,
      queueDelayMs: log.queueDelayMs ?? null,
      statusCode: log.statusCode,
      success: log.success,
      degraded: Boolean(log.degraded),
      isInfrastructureFailure: Boolean(log.isInfrastructureFailure),
      errorType: log.errorType,
      errorMessage: log.errorMessage,
      responseSizeBytes: log.responseSizeBytes,
      assertionResults: log.assertionResults ?? [],
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export function resolveMonitorObjectId(id: string): Types.ObjectId {
  return toObjectId(id, 'monitorId');
}
