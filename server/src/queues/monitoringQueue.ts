import { Queue } from 'bullmq';
import { env } from '../configuration/env.js';
import { getRedisStatus, getSharedRedisClient } from '../configuration/redis.js';

export const MONITORING_QUEUE_NAME = 'apiwatch-monitoring';

/**
 * Secret-free job payload stored in Redis.
 * Credentials, custom headers, and request bodies are NEVER placed in Redis;
 * workers load the authoritative monitor document directly from MongoDB.
 */
export interface MonitoringJobPayload {
  monitorId: string;
  workspaceId: string;
  configVersion: number;
  source: 'scheduled';
  enqueuedAt: number;
  intervalSeconds: number;
}

export function getSchedulerId(monitorId: string): string {
  return `monitor-${monitorId}`;
}

let queueInstance: Queue<MonitoringJobPayload> | null = null;

export function getMonitoringQueue(): Queue<MonitoringJobPayload> | null {
  if (!env.redisUrl || !getRedisStatus().connected) {
    return null;
  }

  const connection = getSharedRedisClient();
  if (!connection) {
    return null;
  }

  if (!queueInstance) {
    queueInstance = new Queue<MonitoringJobPayload>(MONITORING_QUEUE_NAME, {
      connection,
      defaultJobOptions: {
        attempts: env.monitorMaxRetries + 1,
        backoff: {
          type: 'exponential',
          delay: 2000,
        },
        removeOnComplete: {
          count: env.monitorJobRetention,
        },
        removeOnFail: {
          count: env.monitorJobRetention * 2,
        },
      },
    });
  }

  return queueInstance;
}

export async function closeMonitoringQueue(): Promise<void> {
  if (!queueInstance) {
    return;
  }

  const q = queueInstance;
  queueInstance = null;
  await q.close();
}

export async function getQueueBacklogSummary(): Promise<{
  available: boolean;
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  schedulers: number;
}> {
  const queue = getMonitoringQueue();
  if (!queue) {
    return {
      available: false,
      waiting: 0,
      active: 0,
      delayed: 0,
      failed: 0,
      schedulers: 0,
    };
  }

  try {
    const [counts, schedulers] = await Promise.all([
      queue.getJobCounts('waiting', 'active', 'delayed', 'failed'),
      queue.getJobSchedulersCount(),
    ]);

    return {
      available: true,
      waiting: counts.waiting ?? 0,
      active: counts.active ?? 0,
      delayed: counts.delayed ?? 0,
      failed: counts.failed ?? 0,
      schedulers,
    };
  } catch {
    return {
      available: false,
      waiting: 0,
      active: 0,
      delayed: 0,
      failed: 0,
      schedulers: 0,
    };
  }
}
