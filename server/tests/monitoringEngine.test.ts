import http from 'node:http';
import type { JobSchedulerJson } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { getRedisStatus, sanitizeRedisErrorMessage } from '../src/configuration/redis.js';
import {
  AuditLogModel,
  MonitoringLogModel,
  MonitorModel,
  SessionModel,
  UserModel,
  WorkspaceMemberModel,
  WorkspaceModel,
} from '../src/models/index.js';
import type { MonitoringJobPayload } from '../src/queues/monitoringQueue.js';
import { executeHealthCheck } from '../src/services/healthCheckService.js';
import { computeNextMonitorState } from '../src/services/monitorStateMachine.js';
import {
  isMonitorSchedulable,
  reconcileSchedules,
  removeMonitorSchedule,
  syncMonitorSchedule,
} from '../src/services/schedulerService.js';
import {
  acquireConcurrencySlot,
  acquireDistributedLock,
  resetInMemoryLocksForTests,
} from '../src/utilities/distributedLock.js';
import { encryptSecret } from '../src/utilities/encryption.js';
import { processMonitoringJob } from '../src/workers/monitoringWorker.js';
import {
  clearTestDatabase,
  startTestDatabase,
  type TestDatabaseHandle,
} from './helpers/testDatabase.js';

const app = createApp();
let testDb: TestDatabaseHandle;
let mockServer: http.Server;
let mockPort: number;
let nextStatus = 200;
let nextDelayMs = 0;

function createInMemorySchedulerQueue() {
  const schedulers = new Map<string, JobSchedulerJson<MonitoringJobPayload>>();

  return {
    schedulers,
    async upsertJobScheduler(
      id: string,
      repeatOpts: { every?: number },
      jobTemplate?: { name?: string; data?: MonitoringJobPayload },
    ) {
      schedulers.set(id, {
        key: id,
        name: jobTemplate?.name ?? 'scheduled-health-check',
        every: repeatOpts.every,
        next: Date.now() + (repeatOpts.every ?? 60_000),
        template: { data: jobTemplate?.data },
      });
      return {} as never;
    },
    async removeJobScheduler(id: string) {
      return schedulers.delete(id);
    },
    async getJobSchedulers() {
      return Array.from(schedulers.values());
    },
  };
}

async function createAuthedWorkspace(email = 'engine-owner@example.com') {
  const reg = await request(app).post('/api/v1/auth/register').send({
    name: 'Engine Owner',
    email,
    password: 'correct horse battery staple',
    confirmPassword: 'correct horse battery staple',
    acceptTerms: true,
  });
  const token = reg.body.accessToken as string;
  const userId = reg.body.user.id as string;

  const ws = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'Engine WS' });

  return { token, userId, workspaceId: ws.body.workspace.id as string };
}

describe('Phase 6 – Automated Background Monitoring Engine', () => {
  beforeAll(async () => {
    testDb = await startTestDatabase();
    await Promise.all([
      UserModel.syncIndexes(),
      SessionModel.syncIndexes(),
      WorkspaceModel.syncIndexes(),
      WorkspaceMemberModel.syncIndexes(),
      MonitorModel.syncIndexes(),
      MonitoringLogModel.syncIndexes(),
      AuditLogModel.syncIndexes(),
    ]);

    mockServer = http.createServer((_req, res) => {
      const respond = () => {
        res.writeHead(nextStatus, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: nextStatus < 400 }));
      };
      if (nextDelayMs > 0) {
        setTimeout(respond, nextDelayMs);
      } else {
        respond();
      }
    });

    await new Promise<void>((resolve) => {
      mockServer.listen(0, '127.0.0.1', () => {
        const addr = mockServer.address();
        if (addr && typeof addr !== 'string') {
          mockPort = addr.port;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (mockServer) await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    if (testDb) {
      await testDb.stop();
    }
  });

  beforeEach(async () => {
    nextStatus = 200;
    nextDelayMs = 0;
    resetInMemoryLocksForTests();
    await clearTestDatabase();
  });

  describe('Redis Safety & Health Reporting', () => {
    it('redacts Redis credentials and reports not_configured honestly when REDIS_URL is empty', () => {
      const sanitized = sanitizeRedisErrorMessage(
        new Error('Connection refused for rediss://default:supersecret@redis.example.com:6379'),
      );
      expect(sanitized).not.toContain('supersecret');
      expect(sanitized).toContain('[REDACTED_REDIS_URL]');
      expect(getRedisStatus()).toEqual({ status: 'not_configured', connected: false });
    });
  });

  describe('Monitor Status State Machine', () => {
    it('transitions pending -> operational -> degraded -> down -> recovering -> operational', () => {
      const base = {
        status: 'pending' as const,
        consecutiveFailures: 0,
        consecutiveSuccesses: 0,
        consecutiveFailureThreshold: 3,
        consecutiveRecoveryThreshold: 2,
      };

      const op = computeNextMonitorState(base, { success: true, degraded: false });
      expect(op).toEqual({
        status: 'operational',
        consecutiveFailures: 0,
        consecutiveSuccesses: 1,
        ignored: false,
      });

      const deg = computeNextMonitorState({ ...base, ...op }, { success: true, degraded: true });
      expect(deg.status).toBe('degraded');

      const f1 = computeNextMonitorState({ ...base, ...deg }, { success: false, degraded: false });
      expect(f1.status).toBe('degraded');
      expect(f1.consecutiveFailures).toBe(1);

      const f2 = computeNextMonitorState({ ...base, ...f1 }, { success: false, degraded: false });
      expect(f2.status).toBe('degraded');
      expect(f2.consecutiveFailures).toBe(2);

      const f3 = computeNextMonitorState({ ...base, ...f2 }, { success: false, degraded: false });
      expect(f3.status).toBe('down');
      expect(f3.consecutiveFailures).toBe(3);

      // Single success does not recover yet (threshold is 2).
      const r1 = computeNextMonitorState({ ...base, ...f3 }, { success: true, degraded: false });
      expect(r1.status).toBe('down');
      expect(r1.consecutiveSuccesses).toBe(1);

      const r2 = computeNextMonitorState({ ...base, ...r1 }, { success: true, degraded: false });
      expect(r2.status).toBe('operational');
      expect(r2.consecutiveSuccesses).toBe(2);
    });

    it('never overwrites paused monitors or counts infrastructure failures as downtime', () => {
      const paused = computeNextMonitorState(
        {
          status: 'paused',
          consecutiveFailures: 0,
          consecutiveSuccesses: 0,
          consecutiveFailureThreshold: 1,
          consecutiveRecoveryThreshold: 1,
        },
        { success: false, degraded: false },
      );
      expect(paused.status).toBe('paused');
      expect(paused.ignored).toBe(true);

      const infra = computeNextMonitorState(
        {
          status: 'operational',
          consecutiveFailures: 0,
          consecutiveSuccesses: 5,
          consecutiveFailureThreshold: 1,
          consecutiveRecoveryThreshold: 1,
        },
        { success: false, degraded: false, isInfrastructureFailure: true },
      );
      expect(infra.status).toBe('operational');
      expect(infra.ignored).toBe(true);
    });
  });

  describe('Scheduler Lifecycle & Reconciliation (BullMQ JobScheduler Contract)', () => {
    it('creates, updates, pauses, deletes, and keeps secret-free job payloads', async () => {
      const { userId, workspaceId } = await createAuthedWorkspace();
      const queue = createInMemorySchedulerQueue();

      const monitor = await MonitorModel.create({
        workspaceId,
        createdBy: userId,
        name: 'Scheduled API',
        url: 'https://example.com/health',
        method: 'GET',
        intervalSeconds: 60,
        auth: {
          type: 'bearer',
          encryptedSecret: encryptSecret('top-secret-do-not-queue'),
          hasSecret: true,
        },
      });

      const created = await syncMonitorSchedule(monitor.toObject(), queue);
      expect(created.scheduled).toBe(true);
      expect(queue.schedulers.size).toBe(1);

      const storedPayload = JSON.stringify(Array.from(queue.schedulers.values()));
      expect(storedPayload).not.toContain('top-secret-do-not-queue');
      expect(storedPayload).not.toContain('encryptedSecret');

      // Update interval -> replaces existing scheduler without duplicating.
      monitor.intervalSeconds = 300;
      monitor.configVersion = 2;
      await monitor.save();
      await syncMonitorSchedule(monitor.toObject(), queue);
      expect(queue.schedulers.size).toBe(1);
      const entry = Array.from(queue.schedulers.values())[0];
      expect(entry.every).toBe(300_000);
      expect(entry.template?.data?.configVersion).toBe(2);

      // Pause / remove clears schedule.
      await removeMonitorSchedule(monitor._id, queue);
      expect(queue.schedulers.size).toBe(0);
    });

    it('refuses to auto-schedule non-read-only methods unless explicitly authorized', () => {
      expect(
        isMonitorSchedulable({
          deletedAt: null,
          isActive: true,
          status: 'pending',
          method: 'POST',
          authorizationConfirmed: true,
          allowScheduledExecution: false,
        }),
      ).toBe(false);

      expect(
        isMonitorSchedulable({
          deletedAt: null,
          isActive: true,
          status: 'pending',
          method: 'POST',
          authorizationConfirmed: true,
          allowScheduledExecution: true,
        }),
      ).toBe(true);
    });

    it('reconciles missing schedules and removes orphaned schedules', async () => {
      const { userId, workspaceId } = await createAuthedWorkspace();
      const queue = createInMemorySchedulerQueue();

      const active = await MonitorModel.create({
        workspaceId,
        createdBy: userId,
        name: 'Active API',
        url: 'https://example.com/active',
        intervalSeconds: 60,
        status: 'pending',
        isActive: true,
      });

      // Inject orphan schedule for a deleted/non-existent monitor.
      await queue.upsertJobScheduler('monitor-000000000000000000000000', { every: 60_000 });

      const result = await reconcileSchedules(queue);
      expect(result.upserted).toBe(1);
      expect(result.removed).toBe(1);
      expect(queue.schedulers.has(`monitor-${String(active._id)}`)).toBe(true);
      expect(queue.schedulers.has('monitor-000000000000000000000000')).toBe(false);
    });
  });

  describe('Worker Execution, Locking & Idempotency', () => {
    it('executes scheduled job, updates counters, prevents duplicates, and rejects stale jobs', async () => {
      const { userId, workspaceId } = await createAuthedWorkspace();
      const monitor = await MonitorModel.create({
        workspaceId,
        createdBy: userId,
        name: 'Worker Target',
        url: `http://127.0.0.1:${mockPort}/ok`,
        method: 'GET',
        intervalSeconds: 30,
        configVersion: 2,
        consecutiveFailureThreshold: 2,
        consecutiveRecoveryThreshold: 2,
      });

      const execOpts = {
        allowPrivateIpsForTests: true,
        resolver: async () => [{ address: '127.0.0.1', family: 4 }],
      };

      // Invalid payload rejected.
      const invalid = await processMonitoringJob({
        monitorId: 'bad',
        workspaceId,
        configVersion: 2,
        source: 'scheduled',
        enqueuedAt: Date.now(),
        intervalSeconds: 30,
      });
      expect(invalid.outcome).toBe('skipped_invalid_payload');

      // Stale configVersion rejected.
      const stale = await processMonitoringJob({
        monitorId: String(monitor._id),
        workspaceId,
        configVersion: 1,
        source: 'scheduled',
        enqueuedAt: Date.now(),
        intervalSeconds: 30,
      });
      expect(stale.outcome).toBe('skipped_stale_config');

      // Valid scheduled execution.
      const jobPayload: MonitoringJobPayload = {
        monitorId: String(monitor._id),
        workspaceId,
        configVersion: 2,
        source: 'scheduled',
        enqueuedAt: Date.now() - 100,
        intervalSeconds: 30,
      };
      const first = await processMonitoringJob(jobPayload, {
        jobId: 'job-1',
        timestamp: Date.now() - 100,
        execOptions: execOpts,
      });
      expect(first.outcome).toBe('executed');
      expect(first.status).toBe('operational');

      // Duplicate job replay produces no duplicate MonitoringLog.
      const dup = await processMonitoringJob(jobPayload, {
        jobId: 'job-1',
        timestamp: Date.now() - 100,
        execOptions: execOpts,
      });
      expect(dup.outcome).toBe('skipped_duplicate');
      expect(await MonitoringLogModel.countDocuments({ monitorId: monitor._id })).toBe(1);

      // Pause monitor -> subsequent job skipped safely.
      await MonitorModel.updateOne(
        { _id: monitor._id },
        { $set: { status: 'paused', isActive: false } },
      );
      const pausedRun = await processMonitoringJob(jobPayload, {
        jobId: 'job-2',
        execOptions: execOpts,
      });
      expect(pausedRun.outcome).toBe('skipped_inactive');
    });

    it('prevents overlapping executions via ownership-verified lock and concurrency slots', async () => {
      const lock1 = await acquireDistributedLock('test:lock:m1', 5000);
      expect(lock1).not.toBeNull();

      const lock2 = await acquireDistributedLock('test:lock:m1', 5000);
      expect(lock2).toBeNull();

      await lock1!.release();
      const lock3 = await acquireDistributedLock('test:lock:m1', 5000);
      expect(lock3).not.toBeNull();
      await lock3!.release();

      const slot1 = await acquireConcurrencySlot('test:slot:ws1', 1);
      expect(slot1).not.toBeNull();
      const slot2 = await acquireConcurrencySlot('test:slot:ws1', 1);
      expect(slot2).toBeNull();
      await slot1!();
      const slot3 = await acquireConcurrencySlot('test:slot:ws1', 1);
      expect(slot3).not.toBeNull();
      await slot3!();
    });

    it('does not distort scheduled uptime or counters when running manual checks', async () => {
      const { userId, workspaceId } = await createAuthedWorkspace();
      const monitor = await MonitorModel.create({
        workspaceId,
        createdBy: userId,
        name: 'Isolation Check',
        url: `http://127.0.0.1:${mockPort}/ok`,
        consecutiveFailures: 1,
        consecutiveSuccesses: 0,
      });

      await executeHealthCheck(String(monitor._id), workspaceId, {
        source: 'manual',
        allowPrivateIpsForTests: true,
        resolver: async () => [{ address: '127.0.0.1', family: 4 }],
      });

      const updated = await MonitorModel.findById(monitor._id).lean();
      expect(updated?.consecutiveFailures).toBe(1);
      expect(updated?.consecutiveSuccesses).toBe(0);
    });
  });

  describe('Monitoring Engine APIs & Metrics Calculations', () => {
    it('returns accurate workspace-scoped health, uptime, coverage, and enforces workspace isolation', async () => {
      const owner = await createAuthedWorkspace();
      const outsider = await createAuthedWorkspace('engine-outsider@example.com');

      const monitor = await MonitorModel.create({
        workspaceId: owner.workspaceId,
        createdBy: owner.userId,
        name: 'Metrics Target',
        url: 'https://example.com/health',
        intervalSeconds: 60,
        scheduleEnabled: true,
        status: 'operational',
        createdAt: new Date(Date.now() - 10 * 60_000),
      });

      // Initially 0 scheduled checks -> uptime is null (never fabricated).
      const emptySummary = await request(app)
        .get(`/api/v1/monitoring/summary?workspaceId=${owner.workspaceId}&range=24h`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(emptySummary.status).toBe(200);
      expect(emptySummary.body.summary.scheduled.uptimePercent).toBeNull();

      // Insert 3 successful + 1 failed scheduled check (75% uptime).
      await MonitoringLogModel.insertMany([
        {
          workspaceId: owner.workspaceId,
          monitorId: monitor._id,
          executionId: 'm-s-1',
          source: 'scheduled',
          checkedAt: new Date(),
          responseTimeMs: 100,
          statusCode: 200,
          success: true,
        },
        {
          workspaceId: owner.workspaceId,
          monitorId: monitor._id,
          executionId: 'm-s-2',
          source: 'scheduled',
          checkedAt: new Date(),
          responseTimeMs: 120,
          statusCode: 200,
          success: true,
        },
        {
          workspaceId: owner.workspaceId,
          monitorId: monitor._id,
          executionId: 'm-s-3',
          source: 'scheduled',
          checkedAt: new Date(),
          responseTimeMs: 140,
          statusCode: 200,
          success: true,
        },
        {
          workspaceId: owner.workspaceId,
          monitorId: monitor._id,
          executionId: 'm-s-4',
          source: 'scheduled',
          checkedAt: new Date(),
          responseTimeMs: 200,
          statusCode: 500,
          success: false,
          errorType: 'http_error',
        },
        // Manual failure must NOT affect scheduled uptime.
        {
          workspaceId: owner.workspaceId,
          monitorId: monitor._id,
          executionId: 'm-manual-1',
          source: 'manual',
          checkedAt: new Date(),
          responseTimeMs: 500,
          statusCode: 503,
          success: false,
          errorType: 'http_error',
        },
      ]);

      const metricsRes = await request(app)
        .get(`/api/v1/monitors/${monitor._id}/metrics?range=24h`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(metricsRes.status).toBe(200);
      expect(metricsRes.body.metrics.totalScheduledChecks).toBe(4);
      expect(metricsRes.body.metrics.observedUptimePercent).toBe(75);
      expect(metricsRes.body.metrics.avgResponseTimeMs).toBe(140);

      const healthRes = await request(app)
        .get(`/api/v1/monitoring/health?workspaceId=${owner.workspaceId}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(healthRes.status).toBe(200);
      expect(healthRes.body.engine.redis.connected).toBe(false);
      expect(healthRes.body.workspace.scheduledChecks24h).toBe(4);

      const scheduleRes = await request(app)
        .get(`/api/v1/monitors/${monitor._id}/schedule`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(scheduleRes.status).toBe(200);
      expect(scheduleRes.body.schedule.nextCheckIsEstimate).toBe(true);

      // Outsider is blocked from all workspace-scoped monitoring endpoints.
      expect(
        (
          await request(app)
            .get(`/api/v1/monitoring/health?workspaceId=${owner.workspaceId}`)
            .set('Authorization', `Bearer ${outsider.token}`)
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .get(`/api/v1/monitoring/summary?workspaceId=${owner.workspaceId}`)
            .set('Authorization', `Bearer ${outsider.token}`)
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .get(`/api/v1/monitors/${monitor._id}/metrics`)
            .set('Authorization', `Bearer ${outsider.token}`)
        ).status,
      ).toBe(403);
    });
  });
});
