import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  connectDatabase,
  disconnectDatabase,
  getDatabaseStatus,
  sanitizeMongoErrorMessage,
} from '../src/configuration/database.js';
import {
  AlertRuleModel,
  AuditLogModel,
  IncidentModel,
  MetricAggregateModel,
  MonitoringLogModel,
  MonitorModel,
  NotificationModel,
  StatusPageModel,
  UserModel,
  WorkspaceMemberModel,
  WorkspaceModel,
} from '../src/models/index.js';
import { assertSafeSeedEnvironment, runSeed } from '../src/scripts/seedDev.js';
import {
  isValidObjectId,
  pickAllowedFields,
  sanitizeMetadata,
  toObjectId,
  workspaceFilter,
} from '../src/utilities/database.js';
import {
  clearTestDatabase,
  startTestDatabase,
  type TestDatabaseHandle,
} from './helpers/testDatabase.js';

let testDb: TestDatabaseHandle;

async function syncAllIndexes(): Promise<void> {
  const models = [
    UserModel,
    WorkspaceModel,
    WorkspaceMemberModel,
    MonitorModel,
    MonitoringLogModel,
    IncidentModel,
    AlertRuleModel,
    NotificationModel,
    AuditLogModel,
    StatusPageModel,
    MetricAggregateModel,
  ];
  await Promise.all(models.map((m) => m.syncIndexes()));
}

async function createBaseFixture() {
  const user = await UserModel.create({
    name: 'Test Owner',
    email: 'owner@test.local',
    passwordHash: 'scrypt$testsalt$testhashvalue',
  });

  const workspace = await WorkspaceModel.create({
    name: 'Test Workspace',
    slug: 'test-workspace',
    ownerId: user._id,
  });

  const monitor = await MonitorModel.create({
    workspaceId: workspace._id,
    createdBy: user._id,
    name: 'Primary Health API',
    url: 'https://api.example.com/health',
    method: 'GET',
    intervalSeconds: 60,
  });

  return { user, workspace, monitor };
}

describe('Database foundation (MongoDB + Mongoose)', () => {
  beforeAll(async () => {
    testDb = await startTestDatabase();
    await syncAllIndexes();
  });

  afterAll(async () => {
    if (testDb) {
      await testDb.stop();
    }
  });

  beforeEach(async () => {
    await clearTestDatabase();
  });

  describe('Required schema fields & validation', () => {
    it('rejects missing required fields across core models', async () => {
      await expect(UserModel.create({})).rejects.toThrow(/required/i);
      await expect(WorkspaceModel.create({})).rejects.toThrow(/required/i);
      await expect(WorkspaceMemberModel.create({})).rejects.toThrow(/required/i);
      await expect(MonitorModel.create({})).rejects.toThrow(/required/i);
      await expect(MonitoringLogModel.create({})).rejects.toThrow(/required/i);
      await expect(IncidentModel.create({})).rejects.toThrow(/required/i);
      await expect(AlertRuleModel.create({})).rejects.toThrow(/required/i);
      await expect(NotificationModel.create({})).rejects.toThrow(/required/i);
      await expect(AuditLogModel.create({})).rejects.toThrow(/required/i);
      await expect(StatusPageModel.create({})).rejects.toThrow(/required/i);
      await expect(MetricAggregateModel.create({})).rejects.toThrow(/required/i);
    });

    it('rejects invalid monitor interval values', async () => {
      const { user, workspace } = await createBaseFixture();

      await expect(
        MonitorModel.create({
          workspaceId: workspace._id,
          createdBy: user._id,
          name: 'Too Fast',
          url: 'https://api.example.com/fast',
          intervalSeconds: 5,
        }),
      ).rejects.toThrow(/at least 10 seconds/i);

      await expect(
        MonitorModel.create({
          workspaceId: workspace._id,
          createdBy: user._id,
          name: 'Too Slow',
          url: 'https://api.example.com/slow',
          intervalSeconds: 100_000,
        }),
      ).rejects.toThrow(/must not exceed 86400/i);

      await expect(
        MonitorModel.create({
          workspaceId: workspace._id,
          createdBy: user._id,
          name: 'Fractional Interval',
          url: 'https://api.example.com/frac',
          intervalSeconds: 30.5,
        }),
      ).rejects.toThrow(/integer/i);
    });

    it('rejects invalid HTTP methods and embedded URL credentials', async () => {
      const { user, workspace } = await createBaseFixture();

      await expect(
        MonitorModel.create({
          workspaceId: workspace._id,
          createdBy: user._id,
          name: 'Bad Method',
          url: 'https://api.example.com/health',
          method: 'TRACE' as unknown as 'GET',
        }),
      ).rejects.toThrow(/Invalid HTTP method/i);

      await expect(
        MonitorModel.create({
          workspaceId: workspace._id,
          createdBy: user._id,
          name: 'Embedded Creds',
          url: 'https://admin:secret@api.example.com/health',
        }),
      ).rejects.toThrow(/without embedded credentials/i);
    });

    it('rejects invalid status and role enum values', async () => {
      const { user, workspace, monitor } = await createBaseFixture();

      await expect(
        UserModel.create({
          name: 'Bad Status User',
          email: 'badstatus@test.local',
          passwordHash: 'scrypt$salt$hash',
          accountStatus: 'banned' as unknown as 'active',
        }),
      ).rejects.toThrow(/Invalid account status/i);

      await expect(
        WorkspaceMemberModel.create({
          workspaceId: workspace._id,
          userId: user._id,
          role: 'superadmin' as unknown as 'owner',
        }),
      ).rejects.toThrow(/Invalid workspace role/i);

      await expect(
        MonitorModel.create({
          workspaceId: workspace._id,
          createdBy: user._id,
          name: 'Bad Status Monitor',
          url: 'https://api.example.com/status',
          status: 'exploding' as unknown as 'pending',
        }),
      ).rejects.toThrow(/Invalid monitor status/i);

      await expect(
        IncidentModel.create({
          workspaceId: workspace._id,
          monitorId: monitor._id,
          title: 'Invalid Incident Status',
          failureReason: 'Timeout',
          status: 'invalid' as unknown as 'open',
        }),
      ).rejects.toThrow(/Invalid incident status/i);

      await expect(
        StatusPageModel.create({
          workspaceId: workspace._id,
          name: 'Invalid Status Page',
          slug: 'invalid-status-page',
          publicationStatus: 'hidden' as unknown as 'draft',
        }),
      ).rejects.toThrow(/Invalid publication status/i);
    });
  });

  describe('Uniqueness & invariants', () => {
    it('enforces unique normalized user email', async () => {
      await UserModel.create({
        name: 'Alice',
        email: '  Alice@Example.COM  ',
        passwordHash: 'scrypt$salt$hash1',
      });

      const fetched = await UserModel.findOne({ email: 'alice@example.com' });
      expect(fetched).not.toBeNull();
      expect(fetched?.email).toBe('alice@example.com');

      await expect(
        UserModel.create({
          name: 'Alice Duplicate',
          email: 'alice@example.com',
          passwordHash: 'scrypt$salt$hash2',
        }),
      ).rejects.toMatchObject({ code: 11000 });
    });

    it('enforces unique compound workspace membership (workspaceId + userId)', async () => {
      const { user, workspace } = await createBaseFixture();

      await WorkspaceMemberModel.create({
        workspaceId: workspace._id,
        userId: user._id,
        role: 'owner',
      });

      await expect(
        WorkspaceMemberModel.create({
          workspaceId: workspace._id,
          userId: user._id,
          role: 'admin',
        }),
      ).rejects.toMatchObject({ code: 11000 });
    });

    it('inserts monitoring logs and prevents duplicate executionId values', async () => {
      const { workspace, monitor } = await createBaseFixture();

      const log = await MonitoringLogModel.create({
        workspaceId: workspace._id,
        monitorId: monitor._id,
        executionId: 'exec-unique-001',
        checkedAt: new Date(),
        responseTimeMs: 142,
        statusCode: 200,
        success: true,
        errorType: 'none',
        responseSizeBytes: 512,
      });

      expect(log.executionId).toBe('exec-unique-001');

      await expect(
        MonitoringLogModel.create({
          workspaceId: workspace._id,
          monitorId: monitor._id,
          executionId: 'exec-unique-001',
          checkedAt: new Date(),
          responseTimeMs: 160,
          statusCode: 200,
          success: true,
        }),
      ).rejects.toMatchObject({ code: 11000 });
    });

    it('creates TTL retention index on MonitoringLog.checkedAt', async () => {
      const indexes = await MonitoringLogModel.collection.indexes();
      const ttlIndex = indexes.find(
        (idx) =>
          idx.key &&
          Object.keys(idx.key).length === 1 &&
          idx.key.checkedAt === 1 &&
          typeof idx.expireAfterSeconds === 'number',
      );
      expect(ttlIndex).toBeDefined();
      expect(ttlIndex?.expireAfterSeconds).toBeGreaterThan(0);
    });

    it('computes incident duration and rejects resolvedAt earlier than startedAt', async () => {
      const { workspace, monitor } = await createBaseFixture();
      const startedAt = new Date('2026-12-01T10:00:00.000Z');
      const resolvedAt = new Date('2026-12-01T10:15:00.000Z');

      const incident = await IncidentModel.create({
        workspaceId: workspace._id,
        monitorId: monitor._id,
        title: 'API Timeout Incident',
        failureReason: 'Request timed out',
        startedAt,
        resolvedAt,
        status: 'resolved',
      });

      expect(incident.durationMs).toBe(15 * 60 * 1000);

      await expect(
        IncidentModel.create({
          workspaceId: workspace._id,
          monitorId: monitor._id,
          title: 'Invalid Time Incident',
          failureReason: 'Clock skew',
          startedAt,
          resolvedAt: new Date('2026-12-01T09:59:00.000Z'),
        }),
      ).rejects.toThrow(/earlier than startedAt/i);
    });

    it('enforces MetricAggregate uniqueness and counter invariants', async () => {
      const { workspace, monitor } = await createBaseFixture();
      const bucketStart = new Date('2026-12-01T10:00:00.000Z');

      await MetricAggregateModel.create({
        workspaceId: workspace._id,
        monitorId: monitor._id,
        period: 'hour',
        bucketStart,
        totalChecks: 10,
        successfulChecks: 9,
        failedChecks: 1,
        totalResponseTimeMs: 1450,
        minResponseTimeMs: 90,
        maxResponseTimeMs: 420,
      });

      await expect(
        MetricAggregateModel.create({
          workspaceId: workspace._id,
          monitorId: monitor._id,
          period: 'hour',
          bucketStart,
          totalChecks: 5,
          successfulChecks: 5,
          failedChecks: 0,
          totalResponseTimeMs: 500,
          minResponseTimeMs: 80,
          maxResponseTimeMs: 120,
        }),
      ).rejects.toMatchObject({ code: 11000 });

      await expect(
        MetricAggregateModel.create({
          workspaceId: workspace._id,
          monitorId: monitor._id,
          period: 'hour',
          bucketStart: new Date('2026-12-01T11:00:00.000Z'),
          totalChecks: 10,
          successfulChecks: 7,
          failedChecks: 1,
          totalResponseTimeMs: 1000,
          minResponseTimeMs: 90,
          maxResponseTimeMs: 200,
        }),
      ).rejects.toThrow(/successfulChecks \+ failedChecks/i);
    });
  });

  describe('Security & serialization', () => {
    it('excludes passwordHash from normal queries, toJSON, and toObject', async () => {
      const created = await UserModel.create({
        name: 'Secure User',
        email: 'secure@test.local',
        passwordHash: 'scrypt$secret$hashvalue',
      });

      const queried = await UserModel.findById(created._id);
      expect(queried).not.toBeNull();
      expect(queried?.get('passwordHash')).toBeUndefined();

      const json = created.toJSON() as unknown as Record<string, unknown>;
      expect(json.passwordHash).toBeUndefined();
      expect(json.__v).toBeUndefined();

      const obj = created.toObject() as unknown as Record<string, unknown>;
      expect(obj.passwordHash).toBeUndefined();
      expect(obj.__v).toBeUndefined();

      const withSecret = await UserModel.findById(created._id).select('+passwordHash');
      expect(withSecret?.passwordHash).toBe('scrypt$secret$hashvalue');
    });

    it('sanitizes sensitive keys inside AuditLog metadata', async () => {
      const { user, workspace } = await createBaseFixture();

      const audit = await AuditLogModel.create({
        workspaceId: workspace._id,
        performedBy: user._id,
        action: 'monitor.updated',
        resourceType: 'monitor',
        metadata: {
          field: 'intervalSeconds',
          password: 'plain-text-password',
          nested: {
            apiKey: 'sk_live_secret',
            mongoUri: 'mongodb+srv://user:pass@cluster.example.net/db',
          },
        },
      });

      expect(audit.metadata.field).toBe('intervalSeconds');
      expect(audit.metadata.password).toBe('[REDACTED]');
      expect((audit.metadata.nested as Record<string, unknown>).apiKey).toBe('[REDACTED]');
      expect((audit.metadata.nested as Record<string, unknown>).mongoUri).toBe('[REDACTED]');
    });

    it('validates ObjectIds, prevents mass assignment, and scopes workspace queries', async () => {
      const validId = new mongoose.Types.ObjectId();

      expect(isValidObjectId(validId)).toBe(true);
      expect(isValidObjectId(validId.toHexString())).toBe(true);
      expect(isValidObjectId('not-an-id')).toBe(false);
      expect(isValidObjectId('123456789012')).toBe(false);
      expect(() => toObjectId('invalid', 'monitorId')).toThrow(/Invalid ObjectId/i);

      const safe = pickAllowedFields(
        {
          name: 'Renamed',
          intervalSeconds: 120,
          workspaceId: 'attacker-id',
          role: 'owner',
          passwordHash: 'hijacked',
        },
        ['name', 'intervalSeconds'],
      );
      expect(safe).toEqual({ name: 'Renamed', intervalSeconds: 120 });

      const filter = workspaceFilter(validId, { status: 'operational' });
      expect(filter.workspaceId).toEqual(validId);
      expect(filter.status).toBe('operational');

      const sanitized = sanitizeMetadata({ token: 'abc', ok: true }) as Record<string, unknown>;
      expect(sanitized.token).toBe('[REDACTED]');
      expect(sanitized.ok).toBe(true);
    });
  });

  describe('Connection handling', () => {
    it('reports accurate status transitions and redacts credentials in errors', async () => {
      const redacted = sanitizeMongoErrorMessage(
        new Error('Connection failed for mongodb+srv://alice:supersecret@cluster.example/db'),
      );
      expect(redacted).not.toContain('supersecret');
      expect(redacted).toContain('[REDACTED_MONGODB_URI]');

      // Verify connected status during active test connection.
      expect(getDatabaseStatus()).toEqual({ status: 'connected', connected: true });

      // Disconnect and test unconfigured handling.
      await disconnectDatabase();
      const unconfigured = await connectDatabase({ uri: '', silent: true });
      expect(unconfigured).toEqual({ status: 'not_configured', connected: false });

      // Test unreachable host error handling (short timeout).
      const errorStatus = await connectDatabase({
        uri: 'mongodb://127.0.0.1:1/apiwatch_unreachable',
        serverSelectionTimeoutMS: 300,
        silent: true,
      });
      expect(errorStatus).toEqual({ status: 'error', connected: false });

      // Restore test database connection for subsequent tests.
      const reconnected = await connectDatabase({ uri: testDb.uri, silent: true });
      expect(reconnected).toEqual({ status: 'connected', connected: true });
    });
  });

  describe('Development seed script safety & idempotency', () => {
    it('refuses to run in production or when MONGODB_URI is empty', () => {
      expect(() =>
        assertSafeSeedEnvironment('production', 'mongodb://127.0.0.1:27017/apiwatch_test'),
      ).toThrow(/production/i);
      expect(() => assertSafeSeedEnvironment('development', '')).toThrow(/MONGODB_URI/i);
    });

    it('seeds demo data idempotently and marks records with isDemo=true', async () => {
      const firstRun = await runSeed({ silent: true });
      expect(firstRun.usersCount).toBe(4);
      expect(firstRun.monitorsCount).toBe(5);
      expect(firstRun.logsUpserted).toBe(60);

      const secondRun = await runSeed({ silent: true });
      expect(secondRun.logsUpserted).toBe(0);

      expect(await UserModel.countDocuments()).toBe(4);
      expect(await WorkspaceModel.countDocuments({ isDemo: true })).toBe(1);
      expect(await WorkspaceMemberModel.countDocuments()).toBe(4);
      expect(await MonitorModel.countDocuments({ isDemo: true })).toBe(5);
      expect(await MonitoringLogModel.countDocuments({ isDemo: true })).toBe(60);
      expect(await IncidentModel.countDocuments({ isDemo: true })).toBe(2);
      expect(await AlertRuleModel.countDocuments({ isDemo: true })).toBe(3);
      expect(await StatusPageModel.countDocuments({ isDemo: true })).toBe(1);
    });
  });
});
