import { heartbeat } from './heartbeat.js';
import { Queue, Worker } from 'bullmq';
import { pathToFileURL } from 'node:url';
import { connectDatabase, disconnectDatabase } from '../configuration/database.js';
import {
  connectRedis,
  createRedisConnection,
  disconnectRedis,
  getSharedRedisClient,
} from '../configuration/redis.js';
import { config } from '../configuration/notifications.js';
import { Delivery } from '../models/Delivery.js';
import { processDelivery } from '../services/deliveryService.js';
export async function startNotifications(url?: string) {
  const name = 'apiwatch-notifications';
  const connection = createRedisConnection('worker', url);
  const queue = new Queue(name, {
    connection: getSharedRedisClient()!,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: 500,
      removeOnFail: 1000,
    },
  });
  const worker = new Worker(
    name,
    async (job) => {
      try {
        await processDelivery(job.data);
      } catch {
        throw Error('Delivery processing failed');
      }
    },
    { connection, concurrency: config.concurrency },
  );
  worker.on('error', () => console.warn('Notification worker unavailable'));
  queue.on('error', () => console.warn('Notification queue unavailable'));
  let running: Promise<void> | undefined;
  async function pump() {
    for (let i = 0; i < 50; i++) {
      const now = new Date();
      const d = await Delivery.findOneAndUpdate(
        {
          $or: [
            { deliveryStatus: 'pending' },
            { deliveryStatus: 'retrying', nextRetryAt: { $lte: now } },
            { deliveryStatus: { $in: ['queued', 'processing'] }, lease: { $lte: now } },
          ],
        },
        {
          $set: { deliveryStatus: 'queued', lease: new Date(+now + 120000) },
          $inc: { generation: 1 },
        },
        { new: true, sort: { createdAt: 1 } },
      ).select('generation');
      if (!d) break;
      await queue.add(
        'deliver',
        { deliveryId: String(d._id), generation: d.generation },
        { jobId: d._id + '-' + d.generation },
      );
    }
  }
  const timer = setInterval(() => {
    running ??= pump()
      .catch(() => console.warn('Notification dispatch deferred'))
      .finally(() => {
        running = undefined;
      });
  }, 750);
  return async () => {
    clearInterval(timer);
    await running;
    await worker.close();
    await queue.close();
    await connection.quit();
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!(await connectDatabase()).connected || !(await connectRedis()).connected)
    throw Error('Notification worker requires MongoDB and Redis');
  const close = await startNotifications();
  const stopHealth = heartbeat('notifications');
  const stop = async () => {
    stopHealth();
    await close();
    await disconnectRedis();
    await disconnectDatabase();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
