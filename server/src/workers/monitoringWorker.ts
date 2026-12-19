import { prepareIncidents } from '../services/incidentUpgrade.js';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, type Job } from 'bullmq';
import { connectDatabase, disconnectDatabase } from '../configuration/database.js';
import { env } from '../configuration/env.js';
import {
  connectRedis,
  createRedisConnection,
  disconnectRedis,
  getSharedRedisClient,
  sanitizeRedisErrorMessage,
} from '../configuration/redis.js';
import { MonitorModel } from '../models/index.js';
import {
  closeMonitoringQueue,
  MONITORING_QUEUE_NAME,
  type MonitoringJobPayload,
} from '../queues/monitoringQueue.js';
import { executeHealthCheck, type CheckExecutionOptions } from '../services/healthCheckService.js';
import { isMonitorSchedulable, reconcileSchedules } from '../services/schedulerService.js';
import { isValidObjectId } from '../utilities/database.js';
import { acquireConcurrencySlot, acquireDistributedLock } from '../utilities/distributedLock.js';

const WORKER_HEARTBEAT_TTL_SEC = 30;
const WORKER_HEARTBEAT_INTERVAL_MS = 10_000;
const SHUTDOWN_TIMEOUT_MS = 15_000;

export interface ProcessJobMeta {
  jobId?: string;
  timestamp?: number;
  execOptions?: CheckExecutionOptions;
}

export interface ProcessJobResult {
  outcome:
    | 'executed'
    | 'skipped_invalid_payload'
    | 'skipped_missing'
    | 'skipped_inactive'
    | 'skipped_stale_config'
    | 'skipped_overlap'
    | 'skipped_workspace_limit'
    | 'skipped_destination_limit'
    | 'skipped_duplicate';
  monitorId?: string;
  status?: string;
  success?: boolean;
}

/**
 * Core job handler extracted for deterministic unit/integration testing without requiring
 * a running Redis daemon during isolated tests.
 */
export async function processMonitoringJob(
  payload: MonitoringJobPayload,
  meta: ProcessJobMeta = {},
): Promise<ProcessJobResult> {
  if (
    !payload ||
    !isValidObjectId(payload.monitorId) ||
    !isValidObjectId(payload.workspaceId) ||
    payload.source !== 'scheduled'
  ) {
    return { outcome: 'skipped_invalid_payload' };
  }

  const monitor = await MonitorModel.findOne({
    _id: payload.monitorId,
    workspaceId: payload.workspaceId,
  })
    .select(
      'url method workspaceId intervalSeconds status deletedAt isActive authorizationConfirmed allowScheduledExecution configVersion',
    )
    .lean();

  if (!monitor || monitor.deletedAt !== null) {
    return { outcome: 'skipped_missing', monitorId: payload.monitorId };
  }

  if (!isMonitorSchedulable(monitor)) {
    return { outcome: 'skipped_inactive', monitorId: payload.monitorId };
  }

  if (
    typeof payload.configVersion === 'number' &&
    (monitor.configVersion ?? 1) !== payload.configVersion
  ) {
    return { outcome: 'skipped_stale_config', monitorId: payload.monitorId };
  }

  // Acquire per-monitor lock to prevent overlapping executions across workers.
  const monitorLock = await acquireDistributedLock(
    `apiwatch:lock:monitor:${payload.monitorId}`,
    env.monitorLockTtlMs,
  );
  if (!monitorLock) {
    return { outcome: 'skipped_overlap', monitorId: payload.monitorId };
  }

  let releaseWorkspaceSlot: (() => Promise<void>) | null = null;
  let releaseDestinationSlot: (() => Promise<void>) | null = null;

  try {
    releaseWorkspaceSlot = await acquireConcurrencySlot(
      `apiwatch:conc:ws:${payload.workspaceId}`,
      env.monitorPerWorkspaceConcurrency,
      env.monitorLockTtlMs,
    );
    if (!releaseWorkspaceSlot) {
      return { outcome: 'skipped_workspace_limit', monitorId: payload.monitorId };
    }

    let destinationHost = 'unknown';
    try {
      destinationHost = new URL(monitor.url).hostname.toLowerCase();
    } catch {
      destinationHost = 'invalid';
    }

    releaseDestinationSlot = await acquireConcurrencySlot(
      `apiwatch:conc:dest:${destinationHost}`,
      env.monitorPerDestinationConcurrency,
      env.monitorLockTtlMs,
    );
    if (!releaseDestinationSlot) {
      return { outcome: 'skipped_destination_limit', monitorId: payload.monitorId };
    }

    // Re-validate immediately before outbound request to honor mid-queue pause/delete.
    const fresh = await MonitorModel.findOne({
      _id: payload.monitorId,
      workspaceId: payload.workspaceId,
    })
      .select(
        'deletedAt isActive status method authorizationConfirmed allowScheduledExecution configVersion',
      )
      .lean();

    if (!fresh || fresh.deletedAt !== null || !isMonitorSchedulable(fresh)) {
      return { outcome: 'skipped_inactive', monitorId: payload.monitorId };
    }

    if ((fresh.configVersion ?? 1) !== (monitor.configVersion ?? 1)) {
      return { outcome: 'skipped_stale_config', monitorId: payload.monitorId };
    }

    const scheduledAt =
      typeof meta.timestamp === 'number'
        ? new Date(meta.timestamp)
        : new Date(payload.enqueuedAt || Date.now());
    const queueDelayMs = Math.max(0, Date.now() - scheduledAt.getTime());

    // Deterministic executionId prevents duplicate logs across worker restarts or retries.
    const executionId = meta.jobId
      ? `sched-${payload.monitorId}-${meta.jobId}`
      : `sched-${payload.monitorId}-${Math.floor(scheduledAt.getTime() / 1000)}`;

    const result = await executeHealthCheck(payload.monitorId, payload.workspaceId, {
      ...meta.execOptions,
      source: 'scheduled',
      executionId,
      expectedConfigVersion: monitor.configVersion ?? 1,
      scheduledAt,
      queueDelayMs,
    });

    if (result.duplicate) {
      return {
        outcome: 'skipped_duplicate',
        monitorId: payload.monitorId,
        status: result.status,
        success: result.success,
      };
    }

    return {
      outcome: 'executed',
      monitorId: payload.monitorId,
      status: result.status,
      success: result.success,
    };
  } finally {
    if (releaseDestinationSlot) await releaseDestinationSlot();
    if (releaseWorkspaceSlot) await releaseWorkspaceSlot();
    await monitorLock.release();
  }
}

import { heartbeat } from './heartbeat.js';
import { startCertificates } from './certificates.js';
async function startWorkerProcess(): Promise<void> {
  if (!env.mongoUri) {
    throw new Error('MONGODB_URI is required to run the monitoring worker.');
  }
  if (!env.redisUrl) {
    throw new Error('REDIS_URL is required to run the monitoring worker.');
  }

  const dbStatus = await connectDatabase();
  if (!dbStatus.connected) {
    throw new Error('Failed to connect to MongoDB.');
  }

  if (dbStatus.connected) await prepareIncidents();
  const redisStatus = await connectRedis();
  if (!redisStatus.connected) {
    throw new Error('Failed to connect to Redis.');
  }

  const workerId = `worker-${crypto.randomUUID().slice(0, 8)}`;
  const stopCertificates = await startCertificates();
  const workerConnection = createRedisConnection('worker');

  const worker = new Worker<MonitoringJobPayload, ProcessJobResult>(
    MONITORING_QUEUE_NAME,
    async (job: Job<MonitoringJobPayload>) => {
      return processMonitoringJob(job.data, {
        jobId: job.id ? String(job.id) : undefined,
        timestamp: job.timestamp,
      });
    },
    {
      connection: workerConnection,
      concurrency: env.monitorWorkerConcurrency,
      lockDuration: env.monitorLockTtlMs,
    },
  );

  worker.on('completed', (job, result) => {
    console.log(
      `[worker:${workerId}] Job ${job.id} (${result.outcome}) monitor=${result.monitorId ?? 'n/a'} status=${result.status ?? 'n/a'}`,
    );
  });

  worker.on('failed', (job, error) => {
    console.error(
      `[worker:${workerId}] Infrastructure failure on job ${job?.id ?? 'unknown'}: ${sanitizeRedisErrorMessage(error)}`,
    );
  });

  worker.on('error', (error) => {
    console.error(`[worker:${workerId}] Worker error: ${sanitizeRedisErrorMessage(error)}`);
  });

  // Publish periodic heartbeat for accurate engine health reporting.
  const publishHeartbeat = async () => {
    const client = getSharedRedisClient();
    if (client && client.status === 'ready') {
      try {
        await client.set(
          `apiwatch:worker:heartbeat:${workerId}`,
          JSON.stringify({ workerId, concurrency: env.monitorWorkerConcurrency, ts: Date.now() }),
          'EX',
          WORKER_HEARTBEAT_TTL_SEC,
        );
      } catch {
        // Non-fatal heartbeat error.
      }
    }
  };

  const stopHealth = heartbeat('monitoring');
  await publishHeartbeat();
  const heartbeatTimer = setInterval(() => void publishHeartbeat(), WORKER_HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref();

  // Initial & periodic schedule reconciliation against MongoDB.
  const runReconcile = async () => {
    try {
      const res = await reconcileSchedules();
      if (!res.skippedNoQueue && (res.upserted > 0 || res.removed > 0)) {
        console.log(
          `[worker:${workerId}] Reconciled schedules: upserted=${res.upserted}, removed=${res.removed}`,
        );
      }
    } catch (error) {
      console.error(
        `[worker:${workerId}] Schedule reconciliation error: ${sanitizeRedisErrorMessage(error)}`,
      );
    }
  };

  await runReconcile();
  const reconcileTimer = setInterval(
    () => void runReconcile(),
    env.monitorReconcileIntervalSeconds * 1000,
  );
  reconcileTimer.unref();

  console.log(
    `[worker:${workerId}] Monitoring worker running (concurrency=${env.monitorWorkerConcurrency})`,
  );

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;

    console.log(`[worker:${workerId}] Received ${signal}. Shutting down gracefully...`);
    stopHealth();
    clearInterval(heartbeatTimer);
    clearInterval(reconcileTimer);

    const forceTimer = setTimeout(() => {
      console.error(`[worker:${workerId}] Shutdown timed out. Forcing exit.`);
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceTimer.unref();

    void (async () => {
      try {
        await stopCertificates();
        await worker.close();
        await closeMonitoringQueue();
        const client = getSharedRedisClient();
        if (client && client.status === 'ready') {
          await client.del(`apiwatch:worker:heartbeat:${workerId}`);
        }
        await workerConnection.quit().catch(() => workerConnection.disconnect());
        await disconnectRedis();
        await disconnectDatabase();
        console.log(`[worker:${workerId}] Shutdown complete.`);
        clearTimeout(forceTimer);
        process.exit(0);
      } catch (error) {
        console.error(`[worker:${workerId}] Shutdown error: ${sanitizeRedisErrorMessage(error)}`);
        clearTimeout(forceTimer);
        process.exit(1);
      }
    })();
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const currentFile = fileURLToPath(import.meta.url);
const executedFile = process.argv[1] ? path.resolve(process.argv[1]) : '';

if (currentFile === executedFile) {
  startWorkerProcess().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unknown worker startup error';
    console.error(`[worker] Fatal startup error: ${sanitizeRedisErrorMessage(new Error(message))}`);
    process.exit(1);
  });
}
