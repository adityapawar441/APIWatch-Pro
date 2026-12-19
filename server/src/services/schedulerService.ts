import type { Queue } from 'bullmq';
import type { Types } from 'mongoose';
import { env } from '../configuration/env.js';
import { MonitorModel, type IMonitor } from '../models/index.js';
import {
  getMonitoringQueue,
  getSchedulerId,
  type MonitoringJobPayload,
} from '../queues/monitoringQueue.js';

const NON_READ_ONLY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function isMonitorSchedulable(
  monitor: Pick<
    IMonitor,
    | 'deletedAt'
    | 'isActive'
    | 'status'
    | 'method'
    | 'authorizationConfirmed'
    | 'allowScheduledExecution'
  >,
): boolean {
  if (monitor.deletedAt !== null) return false;
  if (!monitor.isActive) return false;
  if (monitor.status === 'paused') return false;
  if (NON_READ_ONLY_METHODS.has(monitor.method)) {
    return Boolean(monitor.authorizationConfirmed && monitor.allowScheduledExecution);
  }
  return true;
}

export function computeNextEstimatedCheckAt(intervalSeconds: number, from = new Date()): Date {
  return new Date(from.getTime() + intervalSeconds * 1000);
}

/**
 * Synchronizes a single monitor's recurring BullMQ v6 JobScheduler with MongoDB state.
 * Safe no-op when Redis is not connected (scheduleEnabled & nextEstimatedCheckAt still
 * reflect MongoDB desired state and reconciliation restores schedules once Redis returns).
 */
export async function syncMonitorSchedule(
  monitor: IMonitor & { _id: Types.ObjectId },
  queueOverride?: Pick<Queue<MonitoringJobPayload>, 'upsertJobScheduler' | 'removeJobScheduler'>,
): Promise<{ scheduled: boolean; nextEstimatedCheckAt: Date | null }> {
  const monitorId = String(monitor._id);
  const schedulerId = getSchedulerId(monitorId);
  const queue = queueOverride ?? getMonitoringQueue();

  if (!isMonitorSchedulable(monitor)) {
    if (queue) {
      await queue.removeJobScheduler(schedulerId);
    }
    await MonitorModel.updateOne(
      { _id: monitor._id },
      { $set: { scheduleEnabled: false, nextEstimatedCheckAt: null } },
    );
    return { scheduled: false, nextEstimatedCheckAt: null };
  }

  const effectiveInterval = Math.max(monitor.intervalSeconds, env.monitorMinIntervalSeconds);
  const nextEstimatedCheckAt = computeNextEstimatedCheckAt(effectiveInterval);

  if (!queue) {
    await MonitorModel.updateOne(
      { _id: monitor._id },
      { $set: { scheduleEnabled: true, nextEstimatedCheckAt } },
    );
    return { scheduled: false, nextEstimatedCheckAt };
  }

  // Secret-free job template stored in Redis.
  const payload: MonitoringJobPayload = {
    monitorId,
    workspaceId: String(monitor.workspaceId),
    configVersion: monitor.configVersion ?? 1,
    source: 'scheduled',
    enqueuedAt: Date.now(),
    intervalSeconds: effectiveInterval,
  };

  await queue.upsertJobScheduler(
    schedulerId,
    {
      every: effectiveInterval * 1000,
    },
    {
      name: 'scheduled-health-check',
      data: payload,
      opts: {
        attempts: env.monitorMaxRetries + 1,
        backoff: {
          type: 'exponential',
          delay: 2000,
        },
        removeOnComplete: { count: env.monitorJobRetention },
        removeOnFail: { count: env.monitorJobRetention * 2 },
      },
    },
  );

  await MonitorModel.updateOne(
    { _id: monitor._id },
    { $set: { scheduleEnabled: true, nextEstimatedCheckAt } },
  );

  return { scheduled: true, nextEstimatedCheckAt };
}

export async function removeMonitorSchedule(
  monitorId: string | Types.ObjectId,
  queueOverride?: Pick<Queue<MonitoringJobPayload>, 'removeJobScheduler'>,
): Promise<boolean> {
  const idStr = String(monitorId);
  const queue = queueOverride ?? getMonitoringQueue();

  await MonitorModel.updateOne(
    { _id: monitorId },
    { $set: { scheduleEnabled: false, nextEstimatedCheckAt: null } },
  );

  if (!queue) {
    return false;
  }

  return queue.removeJobScheduler(getSchedulerId(idStr));
}

export interface ReconcileResult {
  upserted: number;
  removed: number;
  skippedNoQueue: boolean;
}

/**
 * Reconciles MongoDB desired monitor schedules against active BullMQ JobSchedulers.
 * Restores missing/outdated schedules and deletes orphaned/paused/deleted schedules.
 */
export async function reconcileSchedules(
  queueOverride?: Pick<
    Queue<MonitoringJobPayload>,
    'getJobSchedulers' | 'upsertJobScheduler' | 'removeJobScheduler'
  >,
): Promise<ReconcileResult> {
  const queue = queueOverride ?? getMonitoringQueue();
  if (!queue) {
    return { upserted: 0, removed: 0, skippedNoQueue: true };
  }

  const [monitors, existingSchedulers] = await Promise.all([
    MonitorModel.find({ deletedAt: null, isActive: true, status: { $ne: 'paused' } })
      .select(
        'workspaceId method isActive deletedAt status intervalSeconds configVersion authorizationConfirmed allowScheduledExecution',
      )
      .lean(),
    queue.getJobSchedulers(0, -1, true),
  ]);

  const desiredById = new Map<string, (typeof monitors)[number]>();
  for (const m of monitors) {
    if (isMonitorSchedulable(m)) {
      desiredById.set(getSchedulerId(String(m._id)), m);
    }
  }

  const existingById = new Map<string, (typeof existingSchedulers)[number]>();
  for (const s of existingSchedulers) {
    existingById.set(s.key, s);
  }

  let upserted = 0;
  let removed = 0;

  for (const [schedulerId, monitor] of desiredById.entries()) {
    const existing = existingById.get(schedulerId);
    const expectedEveryMs = Math.max(monitor.intervalSeconds, env.monitorMinIntervalSeconds) * 1000;
    const existingVersion = (existing?.template?.data as MonitoringJobPayload | undefined)
      ?.configVersion;

    if (
      !existing ||
      existing.every !== expectedEveryMs ||
      existingVersion !== (monitor.configVersion ?? 1)
    ) {
      await syncMonitorSchedule(monitor, queue);
      upserted += 1;
    }
  }

  for (const [schedulerId] of existingById.entries()) {
    if (!desiredById.has(schedulerId)) {
      await queue.removeJobScheduler(schedulerId);
      removed += 1;
    }
  }

  return { upserted, removed, skippedNoQueue: false };
}

export async function getMonitorScheduleInfo(
  monitorId: Types.ObjectId,
  workspaceId: Types.ObjectId,
) {
  const monitor = await MonitorModel.findOne({
    _id: monitorId,
    workspaceId,
    deletedAt: null,
  }).lean();

  if (!monitor) {
    return null;
  }

  const schedulable = isMonitorSchedulable(monitor);
  const queue = getMonitoringQueue();
  let queueScheduler: {
    registered: boolean;
    everyMs: number | null;
    nextRunAt: string | null;
  } = {
    registered: false,
    everyMs: null,
    nextRunAt: null,
  };

  if (queue) {
    try {
      const info = await queue.getJobScheduler(getSchedulerId(String(monitor._id)));
      if (info) {
        queueScheduler = {
          registered: true,
          everyMs: typeof info.every === 'number' ? info.every : null,
          nextRunAt: typeof info.next === 'number' ? new Date(info.next).toISOString() : null,
        };
      }
    } catch {
      // Leave registered false if Redis query fails.
    }
  }

  return {
    monitorId: String(monitor._id),
    schedulable,
    scheduleEnabled: Boolean(monitor.scheduleEnabled),
    intervalSeconds: monitor.intervalSeconds,
    configVersion: monitor.configVersion ?? 1,
    allowScheduledExecution: Boolean(monitor.allowScheduledExecution),
    nextEstimatedCheckAt:
      queueScheduler.nextRunAt ??
      (monitor.nextEstimatedCheckAt ? new Date(monitor.nextEstimatedCheckAt).toISOString() : null),
    nextCheckIsEstimate: true,
    lastScheduledAt: monitor.lastScheduledAt
      ? new Date(monitor.lastScheduledAt).toISOString()
      : null,
    lastCheckedAt: monitor.lastCheckedAt ? new Date(monitor.lastCheckedAt).toISOString() : null,
    queueScheduler,
  };
}
