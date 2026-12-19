import { Queue, Worker } from 'bullmq';
import { createRedisConnection, getSharedRedisClient } from '../configuration/redis.js';
import { MonitorModel } from '../models/index.js';
import { Maintenance } from '../models/Maintenance.js';
import { Certificate, check, destination, secure } from '../services/certificates.js';
import { isMonitorSchedulable } from '../services/schedulerService.js';
import { publish } from '../sockets/bridge.js';
export async function reconcile(q: Queue) {
  const now = new Date();
  for (const completed of [false, true]) {
    const status = completed ? 'Completed' : 'In progress';
    for await (const w of Maintenance.find(
      completed
        ? { status: 'In progress', endTime: { $lte: now } }
        : { status: 'Scheduled', startTime: { $lte: now } },
    )) {
      if (
        (
          await Maintenance.updateOne(
            { _id: w._id, status: w.status, updatedAt: w.updatedAt },
            { status },
          )
        ).modifiedCount
      )
        publish({
          type: completed ? 'maintenance:completed' : 'maintenance:started',
          workspaceId: String(w.workspaceId),
        });
    }
  }
  // Batch destination lookups to keep reconciliation bounded on large workspaces.
  const cursor = MonitorModel.find({ ...secure, isActive: true })
    .select(
      'workspaceId url method deletedAt status isActive authorizationConfirmed allowScheduledExecution',
    )
    .lean()
    .cursor();
  type Key = ReturnType<typeof destination>;
  const key = (k: Key) => [k.workspaceId, k.hostname, k.port].join('/');
  const batch = new Map<string, { target: Key; id: string }>();
  async function flush() {
    if (!batch.size) return;
    const fresh = await Certificate.find({
      $or: Array.from(batch.values(), (v) => v.target),
      nextCheckAt: { $gt: now },
    })
      .select('workspaceId hostname port')
      .lean();
    for (const c of fresh) batch.delete(key(c));
    for (const { id } of batch.values())
      await q.add(
        'check',
        { id },
        { jobId: 'ssl-' + id, removeOnComplete: true, removeOnFail: true },
      );
    batch.clear();
  }
  for await (const m of cursor) {
    if (!isMonitorSchedulable(m)) continue;
    const target = destination(m);
    batch.set(key(target), { target, id: String(m._id) });
    if (batch.size >= 100) await flush();
  }
  await flush();
}
export async function startCertificates() {
  const connection = createRedisConnection('worker');
  const queue = new Queue('certificates', { connection: getSharedRedisClient()! });
  const worker = new Worker(
    'certificates',
    async (j) => {
      if (j.name === 'sync') return reconcile(queue);
      const m = await MonitorModel.findOne({ ...secure, isActive: true, _id: j.data.id })
        .select(
          'workspaceId url method deletedAt status isActive authorizationConfirmed allowScheduledExecution',
        )
        .lean();
      if (m && isMonitorSchedulable(m)) await check(m);
    },
    { connection, concurrency: 3, limiter: { max: 30, duration: 1000 } },
  );
  worker.on('error', () => console.warn('Certificate worker unavailable'));
  await queue.upsertJobScheduler(
    'reconcile',
    { every: 60000 },
    { name: 'sync', opts: { removeOnComplete: true, removeOnFail: 10 } },
  );
  return async () => {
    await worker.close();
    await queue.close();
    connection.disconnect();
  };
}
