import { heartbeat } from './heartbeat.js';
import { Queue, Worker } from 'bullmq';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { connectDatabase, disconnectDatabase } from '../configuration/database.js';
import {
  connectRedis,
  createRedisConnection,
  disconnectRedis,
  getSharedRedisClient,
} from '../configuration/redis.js';
import { Report, ReportSchedule } from '../models/Report.js';
import { oid } from '../types/reports.js';
import { reportData } from '../reports/data.js';
import { settings } from '../reports/settings.js';
import { storage, cleanupParts, writeReport } from '../reports/files.js';
import { audit, dataSpec, event, permitted, queueMail, runDue } from '../reports/service.js';
import { AppError } from '../utilities/appError.js';
const payload = z.strictObject({ id: oid, revision: z.int().nonnegative() });
export async function generate(raw: unknown) {
  const { id, revision } = payload.parse(raw);
  const key = { _id: id, revision, deletedAt: null };
  const r = await Report.findOneAndUpdate(
    { ...key, generationStatus: 'pending' },
    {
      $set: {
        generationStatus: 'processing',
        progress: 5,
        lease: new Date(Date.now() + settings.timeout + 15000),
      },
      $inc: { attempts: 1 },
    },
    { new: true },
  );
  if (!r) return;
  const guard = { ...key, generationStatus: 'processing' };
  const signal = AbortSignal.timeout(settings.timeout);
  let orphan: string | undefined;
  try {
    event('report:processing', r.workspaceId, r.generatedBy, id);
    if (
      !(await permitted(r.workspaceId, r.generatedBy, r.reportType, !!r.scheduleId)) ||
      (r.scheduleId &&
        !(await ReportSchedule.exists({
          _id: r.scheduleId,
          workspaceId: r.workspaceId,
          enabled: true,
        })))
    )
      throw new AppError('Access revoked', 403);
    const spec = dataSpec(r);
    const data = await reportData(spec, false, signal);
    signal.throwIfAborted();
    if (!(await Report.updateOne(guard, { $set: { progress: 60 } })).matchedCount) return;
    event('report:progress', r.workspaceId, r.generatedBy, id);
    const file = await writeReport(spec, data, signal);
    orphan = file.fileStorageKey;
    signal.throwIfAborted();
    const summary = Object.entries(data.metrics)
      .slice(0, 6)
      .map(([k, v]) => k + ' ' + (v ?? '—'))
      .join(' · ');
    const done = await Report.findOneAndUpdate(
      guard,
      {
        $set: {
          ...file,
          summary,
          generationStatus: 'completed',
          progress: 100,
          lease: null,
          errorMessage: null,
          generatedAt: new Date(),
          expiresAt: new Date(Date.now() + settings.retention * 86400000),
        },
      },
      { new: true },
    );
    if (!done) return;
    orphan = undefined;
    await audit(r.workspaceId, null, id, 'generated');
    for (const user of [r.generatedBy, ...(r.recipients ?? [])])
      event('report:completed', r.workspaceId, user, id);
    await queueMail(done);
  } catch (e) {
    const retry = !(e instanceof AppError) && r.attempts <= settings.retries;
    const status = retry ? 'pending' : 'failed';
    const message =
      e instanceof AppError
        ? 'Invalid scope or report too large'
        : signal.aborted
          ? 'Generation timed out'
          : 'Generation failed. Check worker configuration or reduce the period.';
    if (
      (
        await Report.updateOne(guard, {
          $set: {
            generationStatus: status,
            lease: null,
            progress: 0,
            nextAttemptAt: new Date(Date.now() + 2000 * 2 ** r.attempts),
            errorMessage: message,
          },
          $inc: { revision: 1 },
        })
      ).matchedCount
    )
      event(retry ? 'report:queued' : 'report:failed', r.workspaceId, r.generatedBy, id);
  } finally {
    if (orphan) await storage.remove(orphan);
  }
}
export async function maintenance() {
  await runDue();
  await cleanupParts();
  const expired = await Report.find({
    generationStatus: 'completed',
    expiresAt: { $lte: new Date() },
  })
    .select('+fileStorageKey')
    .limit(200);
  for (const r of expired) {
    if (r.fileStorageKey) await storage.remove(r.fileStorageKey);
    await Report.updateOne(
      { _id: r._id },
      { $set: { generationStatus: 'expired' }, $unset: { fileStorageKey: 1 } },
    );
    for (const u of [r.generatedBy, ...(r.recipients ?? [])])
      event('report:expired', r.workspaceId, u, r._id);
  }
  for (const r of await Report.find({
    generationStatus: 'completed',
    scheduleId: { $ne: null },
    mailQueued: { $ne: true },
    deletedAt: null,
  }).limit(100))
    await queueMail(r);
}
export async function startReports(url?: string) {
  const name = 'apiwatch-reports',
    connection = createRedisConnection('worker', url);
  await Report.init();
  const queue = new Queue(name, {
    connection: getSharedRedisClient()!,
    defaultJobOptions: {
      attempts: settings.retries + 1,
      backoff: { type: 'exponential', delay: 3000 },
      removeOnComplete: 100,
      removeOnFail: 200,
    },
  });
  const worker = new Worker(
    name,
    async (job) => {
      try {
        if (job.name === 'maintenance') await maintenance();
        else await generate(job.data);
      } catch {
        throw Error('Report job failed');
      }
    },
    { connection, concurrency: settings.concurrency },
  );
  worker.on('error', () => console.warn('Report worker unavailable'));
  queue.on('error', () => console.warn('Report queue unavailable'));
  await queue.upsertJobScheduler(
    'report-clock',
    { every: 60000 },
    { name: 'maintenance', data: {} },
  );
  async function pump() {
    const now = new Date();
    for (const r of await Report.find({
      generationStatus: 'processing',
      lease: { $lte: now },
    }).limit(50)) {
      await Report.updateOne(
        { _id: r._id, generationStatus: 'processing', revision: r.revision },
        {
          $set: {
            generationStatus: r.attempts > settings.retries ? 'failed' : 'pending',
            errorMessage: 'Worker lease expired',
            lease: null,
          },
          $inc: { revision: 1 },
        },
      );
    }
    for (let i = 0; i < 20; i++) {
      const r = await Report.findOneAndUpdate(
        {
          generationStatus: 'pending',
          deletedAt: null,
          $and: [
            { $or: [{ lease: null }, { lease: { $lte: now } }] },
            { $or: [{ nextAttemptAt: null }, { nextAttemptAt: { $lte: now } }] },
          ],
        },
        { $set: { lease: new Date(Date.now() + 120000) } },
        { new: true, sort: { createdAt: 1 } },
      );
      if (!r) break;
      await queue.add(
        'generate',
        { id: String(r._id), revision: r.revision },
        { jobId: r._id + '-' + r.revision },
      );
    }
  }
  let running: Promise<void> | undefined;
  const timer = setInterval(() => {
    running ??= pump()
      .catch(() => console.warn('Report dispatch deferred'))
      .finally(() => {
        running = undefined;
      });
  }, 1000);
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
    throw Error('Reports require MongoDB and Redis');
  const close = await startReports();
  const stopHealth = heartbeat('reports');
  const stop = async () => {
    stopHealth();
    await close();
    await disconnectRedis();
    await disconnectDatabase();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
