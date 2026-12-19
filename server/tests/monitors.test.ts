import http from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  AuditLogModel,
  MonitoringLogModel,
  MonitorModel,
  SessionModel,
  UserModel,
  WorkspaceMemberModel,
  WorkspaceModel,
} from '../src/models/index.js';
import { executeManualHealthCheck } from '../src/services/healthCheckService.js';
import { getSafeJsonPath } from '../src/utilities/assertions.js';
import { decryptSecret, encryptSecret } from '../src/utilities/encryption.js';
import {
  isBlockedIpAddress,
  isRestrictedHeaderName,
  normalizeAndValidateUrlSyntax,
  validateOutboundTarget,
} from '../src/utilities/ssrfGuard.js';
import {
  clearTestDatabase,
  startTestDatabase,
  type TestDatabaseHandle,
} from './helpers/testDatabase.js';

const app = createApp();
let testDb: TestDatabaseHandle;
let mockServer: http.Server;
let mockPort: number;
let customHeader: string | string[] | undefined;
let lastReceivedAuthHeader: string | undefined;

async function createAuthedWorkspace(email = 'owner-mon@example.com') {
  const reg = await request(app).post('/api/v1/auth/register').send({
    name: 'Monitor Owner',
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
    .send({ name: 'Monitor Test WS' });

  return {
    token,
    userId,
    workspaceId: ws.body.workspace.id as string,
  };
}

describe('Phase 5 – Monitor Management, Encryption, SSRF & Manual Checks', () => {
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

    mockServer = http.createServer((req, res) => {
      lastReceivedAuthHeader = req.headers.authorization;
      customHeader = req.headers['x-partner'];

      if (req.url === '/ok') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', service: { healthy: true } }));
        return;
      }

      if (req.url === '/error') {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'unavailable' }));
        return;
      }

      if (req.url === '/slow') {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok' }));
        }, 120);
        return;
      }

      if (req.url === '/timeout') {
        setTimeout(() => {
          res.writeHead(200);
          res.end('too late');
        }, 1500);
        return;
      }

      if (req.url === '/large') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('x'.repeat(20_000));
        return;
      }

      if (req.url === '/redirect-private') {
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
        res.end();
        return;
      }

      if (req.url === '/redirect-cross-origin') {
        res.writeHead(302, { Location: `http://localhost:${mockPort}/ok` });
        res.end();
        return;
      }

      res.writeHead(404);
      res.end('not found');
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
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    if (testDb) {
      await testDb.stop();
    }
  });

  beforeEach(async () => {
    lastReceivedAuthHeader = undefined;
    await clearTestDatabase();
  });

  describe('Credential Encryption & Safe Assertions', () => {
    it('encrypts secrets with unique IVs and detects tampering', () => {
      const a = encryptSecret('super-secret-api-key');
      const b = encryptSecret('super-secret-api-key');
      expect(a).not.toBe(b);
      expect(decryptSecret(a)).toBe('super-secret-api-key');
      expect(decryptSecret(b)).toBe('super-secret-api-key');

      const parts = a.split(':');
      parts[3] = Buffer.from('tampered').toString('base64');
      expect(() => decryptSecret(parts.join(':'))).toThrow();
    });

    it('blocks prototype-pollution segments in safe JSON path traversal', () => {
      const obj = { data: { status: 'healthy' } };
      expect(getSafeJsonPath(obj, 'data.status')).toEqual({ found: true, value: 'healthy' });
      expect(getSafeJsonPath(obj, '__proto__.polluted')).toEqual({
        found: false,
        value: undefined,
      });
      expect(getSafeJsonPath(obj, 'constructor.prototype')).toEqual({
        found: false,
        value: undefined,
      });
    });
  });

  describe('SSRF Protection & Header Hardening', () => {
    it('blocks localhost, private ranges, cloud metadata, IPv4-mapped IPv6, and bad ports', () => {
      expect(isBlockedIpAddress('127.0.0.1')).toBe(true);
      expect(isBlockedIpAddress('10.0.0.1')).toBe(true);
      expect(isBlockedIpAddress('172.16.0.1')).toBe(true);
      expect(isBlockedIpAddress('192.168.1.1')).toBe(true);
      expect(isBlockedIpAddress('169.254.169.254')).toBe(true);
      expect(isBlockedIpAddress('::1')).toBe(true);
      expect(isBlockedIpAddress('fc00::1')).toBe(true);
      expect(isBlockedIpAddress('fe80::1')).toBe(true);
      expect(isBlockedIpAddress('::ffff:127.0.0.1')).toBe(true);
      for (const ip of ['0:0:0:0:0:0:0:1', '64:ff9b::7f00:1', '2002:7f00:1::1'])
        expect(isBlockedIpAddress(ip)).toBe(true);
      expect(isBlockedIpAddress('93.184.216.34')).toBe(false);

      expect(() => normalizeAndValidateUrlSyntax('http://localhost:3000/health')).toThrow();
      expect(() => normalizeAndValidateUrlSyntax('http://127.0.0.1/health')).toThrow();
      expect(() => normalizeAndValidateUrlSyntax('http://169.254.169.254/latest')).toThrow();
      expect(() => normalizeAndValidateUrlSyntax('ftp://example.com/file')).toThrow();
      expect(() => normalizeAndValidateUrlSyntax('https://user:pass@example.com')).toThrow();
      expect(() => normalizeAndValidateUrlSyntax('https://example.com:22/ssh')).toThrow();
      expect(normalizeAndValidateUrlSyntax('https://example.com/health').hostname).toBe(
        'example.com',
      );
    });

    it('rejects DNS rebinding when resolver returns a private address', async () => {
      await expect(
        validateOutboundTarget('https://rebind.example.com/health', {
          resolver: async () => [{ address: '127.0.0.1', family: 4 }],
        }),
      ).rejects.toThrow(/restricted/i);

      const pinned = await validateOutboundTarget('https://public.example.com/health', {
        resolver: async () => [{ address: '93.184.216.34', family: 4 }],
      });
      expect(pinned.resolvedAddress).toBe('93.184.216.34');
    });

    it('blocks overriding Host and proxy headers', () => {
      expect(isRestrictedHeaderName('Host')).toBe(true);
      expect(isRestrictedHeaderName('X-Forwarded-For')).toBe(true);
      expect(isRestrictedHeaderName('Proxy-Authorization')).toBe(true);
      expect(isRestrictedHeaderName('X-Custom-Header')).toBe(false);
    });
  });

  describe('Monitor CRUD, Filtering, Permissions & Soft Delete', () => {
    it('creates monitor with encrypted secret, hides secret in responses, and records audit log', async () => {
      const { token, workspaceId } = await createAuthedWorkspace();

      const res = await request(app)
        .post('/api/v1/monitors')
        .set('Authorization', `Bearer ${token}`)
        .send({
          workspaceId,
          name: 'Auth Health Check',
          url: 'https://example.com/health',
          method: 'GET',
          tags: ['Production', 'Auth'],
          auth: { type: 'bearer', secret: 'my-super-secret-jwt' },
          intervalSeconds: 60,
          timeoutMs: 5000,
          expectedStatusCodes: [200],
        });

      expect(res.status).toBe(201);
      expect(res.body.monitor.auth.hasSecret).toBe(true);
      expect(res.body.monitor.auth.encryptedSecret).toBeUndefined();
      expect(res.body.monitor.auth.secret).toBeUndefined();
      expect(res.body.monitor.tags).toEqual(['production', 'auth']);

      const rawDbDoc = await MonitorModel.findById(res.body.monitor.id)
        .select('+auth.encryptedSecret')
        .lean();
      expect(rawDbDoc?.auth.encryptedSecret).toMatch(/^v1:/);
      expect(rawDbDoc?.auth.encryptedSecret).not.toContain('my-super-secret-jwt');
      for (const change of [
        { url: 'https://example.org/v2' },
        { headers: [{ key: 'Authorization', value: 'private' }] },
        { auth: { type: 'api_key', apiKeyName: 'Host' } },
      ]) {
        await request(app)
          .patch('/api/v1/monitors/' + res.body.monitor.id)
          .set('Authorization', 'Bearer ' + token)
          .send(change)
          .expect(400);
      }

      const audit = await AuditLogModel.findOne({ action: 'monitor.created' }).lean();
      expect(audit).not.toBeNull();
      expect(JSON.stringify(audit?.metadata)).not.toContain('my-super-secret-jwt');
    });

    it('requires confirmation for non-read-only methods and rejects SSRF URLs', async () => {
      const { token, workspaceId } = await createAuthedWorkspace();

      const missingConfirm = await request(app)
        .post('/api/v1/monitors')
        .set('Authorization', `Bearer ${token}`)
        .send({
          workspaceId,
          name: 'Unsafe POST',
          url: 'https://example.com/webhook',
          method: 'POST',
          authorizationConfirmed: false,
        });
      expect(missingConfirm.status).toBe(400);

      const ssrfAttempt = await request(app)
        .post('/api/v1/monitors')
        .set('Authorization', `Bearer ${token}`)
        .send({
          workspaceId,
          name: 'SSRF Attempt',
          url: 'http://169.254.169.254/latest/meta-data',
        });
      expect(ssrfAttempt.status).toBe(400);
    });

    it('supports pagination, search, filtering, update, pause, resume, and soft delete', async () => {
      const { token, workspaceId } = await createAuthedWorkspace();

      const m1 = await request(app)
        .post('/api/v1/monitors')
        .set('Authorization', `Bearer ${token}`)
        .send({
          workspaceId,
          name: 'Payments API',
          url: 'https://pay.example.com/health',
          method: 'GET',
          tags: ['billing'],
        });
      const id = m1.body.monitor.id as string;

      await request(app)
        .post('/api/v1/monitors')
        .set('Authorization', `Bearer ${token}`)
        .send({
          workspaceId,
          name: 'Users API',
          url: 'https://users.example.com/health',
          method: 'HEAD',
          tags: ['core'],
        });

      const filtered = await request(app)
        .get(
          `/api/v1/monitors?workspaceId=${workspaceId}&search=Payments&method=GET&page=1&limit=5`,
        )
        .set('Authorization', `Bearer ${token}`);
      expect(filtered.status).toBe(200);
      expect(filtered.body.items).toHaveLength(1);
      expect(filtered.body.items[0].name).toBe('Payments API');

      const updated = await request(app)
        .patch(`/api/v1/monitors/${id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Payments Gateway v2', intervalSeconds: 300 });
      expect(updated.status).toBe(200);
      expect(updated.body.monitor.name).toBe('Payments Gateway v2');

      const paused = await request(app)
        .post(`/api/v1/monitors/${id}/pause`)
        .set('Authorization', `Bearer ${token}`);
      expect(paused.status).toBe(200);
      expect(paused.body.monitor.status).toBe('paused');

      // Manual check must be disallowed while paused.
      const checkPaused = await request(app)
        .post(`/api/v1/monitors/${id}/check`)
        .set('Authorization', `Bearer ${token}`);
      expect(checkPaused.status).toBe(409);
      expect(checkPaused.body.code).toBe('MONITOR_PAUSED');

      const resumed = await request(app)
        .post(`/api/v1/monitors/${id}/resume`)
        .set('Authorization', `Bearer ${token}`);
      expect(resumed.status).toBe(200);
      expect(resumed.body.monitor.status).toBe('pending');

      const deleted = await request(app)
        .delete(`/api/v1/monitors/${id}`)
        .set('Authorization', `Bearer ${token}`);
      expect(deleted.status).toBe(200);

      const afterDelete = await request(app)
        .get(`/api/v1/monitors/${id}`)
        .set('Authorization', `Bearer ${token}`);
      expect(afterDelete.status).toBe(404);

      // Soft-deleted record remains in DB with deletedAt set.
      const raw = await MonitorModel.findById(id).lean();
      expect(raw?.deletedAt).not.toBeNull();
    });

    it('enforces viewer restrictions and blocks unauthorized workspaces', async () => {
      const owner = await createAuthedWorkspace();
      const outsider = await createAuthedWorkspace('outsider-mon@example.com');
      const viewerReg = await request(app).post('/api/v1/auth/register').send({
        name: 'Viewer',
        email: 'viewer-mon@example.com',
        password: 'correct horse battery staple',
        confirmPassword: 'correct horse battery staple',
        acceptTerms: true,
      });
      await WorkspaceMemberModel.create({
        workspaceId: owner.workspaceId,
        userId: viewerReg.body.user.id,
        role: 'viewer',
      });

      const created = await request(app)
        .post('/api/v1/monitors')
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          workspaceId: owner.workspaceId,
          name: 'Public Health',
          url: 'https://example.com',
        });
      const monitorId = created.body.monitor.id as string;

      // Viewer can read list & details, cannot create/edit/check/delete.
      expect(
        (
          await request(app)
            .get(`/api/v1/monitors?workspaceId=${owner.workspaceId}`)
            .set('Authorization', `Bearer ${viewerReg.body.accessToken}`)
        ).status,
      ).toBe(200);
      expect(
        (
          await request(app)
            .post('/api/v1/monitors')
            .set('Authorization', `Bearer ${viewerReg.body.accessToken}`)
            .send({ workspaceId: owner.workspaceId, name: 'Denied', url: 'https://example.com' })
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .post(`/api/v1/monitors/${monitorId}/check`)
            .set('Authorization', `Bearer ${viewerReg.body.accessToken}`)
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .delete(`/api/v1/monitors/${monitorId}`)
            .set('Authorization', `Bearer ${viewerReg.body.accessToken}`)
        ).status,
      ).toBe(403);

      // Outsider denied access.
      expect(
        (
          await request(app)
            .get(`/api/v1/monitors/${monitorId}`)
            .set('Authorization', `Bearer ${outsider.token}`)
        ).status,
      ).toBe(403);
    });
  });

  describe('Manual Health Check Execution Engine (Controlled Mock Server)', () => {
    it('executes successful check, decrypts Bearer token, evaluates assertions, and logs result', async () => {
      const { userId, workspaceId } = await createAuthedWorkspace();
      const monitor = await MonitorModel.create({
        workspaceId,
        createdBy: userId,
        name: 'Mock OK',
        url: `http://127.0.0.1:${mockPort}/ok`,
        method: 'GET',
        auth: {
          type: 'bearer',
          encryptedSecret: encryptSecret('mock-token-123'),
          hasSecret: true,
        },
        expectedStatusCodes: [200],
        responseTimeThresholdMs: 2000,
        assertions: [
          { type: 'body_contains', expectedValue: '"status":"ok"' },
          { type: 'json_field_equals', path: 'service.healthy', expectedValue: 'true' },
        ],
      });

      const result = await executeManualHealthCheck(String(monitor._id), workspaceId, {
        allowPrivateIpsForTests: true,
        resolver: async () => [{ address: '127.0.0.1', family: 4 }],
      });

      expect(result.success).toBe(true);
      expect(result.degraded).toBe(false);
      expect(result.status).toBe('operational');
      expect(result.statusCode).toBe(200);
      expect(lastReceivedAuthHeader).toBe('Bearer mock-token-123');
      expect(result.assertionResults.every((a) => a.passed)).toBe(true);

      const savedLog = await MonitoringLogModel.findById(result.logId).lean();
      expect(savedLog?.source).toBe('manual');
      expect(savedLog?.success).toBe(true);
    });

    it('classifies HTTP errors, slow responses, failed assertions, timeouts, and oversized bodies', async () => {
      const { userId, workspaceId } = await createAuthedWorkspace();

      // 1. HTTP 503 error
      const mErr = await MonitorModel.create({
        workspaceId,
        createdBy: userId,
        name: 'Mock 503',
        url: `http://127.0.0.1:${mockPort}/error`,
        expectedStatusCodes: [200],
      });
      const rErr = await executeManualHealthCheck(String(mErr._id), workspaceId, {
        allowPrivateIpsForTests: true,
      });
      expect(rErr.success).toBe(false);
      expect(rErr.errorType).toBe('http_error');
      expect(rErr.status).toBe('down');

      // 2. Slow response (degraded, not down)
      const mSlow = await MonitorModel.create({
        workspaceId,
        createdBy: userId,
        name: 'Mock Slow',
        url: `http://127.0.0.1:${mockPort}/slow`,
        expectedStatusCodes: [200],
        responseTimeThresholdMs: 50,
      });
      const rSlow = await executeManualHealthCheck(String(mSlow._id), workspaceId, {
        allowPrivateIpsForTests: true,
      });
      expect(rSlow.success).toBe(true);
      expect(rSlow.degraded).toBe(true);
      expect(rSlow.status).toBe('degraded');
      expect(rSlow.errorType).toBe('slow_response');

      // 3. Failed JSON assertion
      const mAssert = await MonitorModel.create({
        workspaceId,
        createdBy: userId,
        name: 'Mock Assert Fail',
        url: `http://127.0.0.1:${mockPort}/ok`,
        expectedStatusCodes: [200],
        assertions: [{ type: 'json_field_equals', path: 'status', expectedValue: 'maintenance' }],
      });
      const rAssert = await executeManualHealthCheck(String(mAssert._id), workspaceId, {
        allowPrivateIpsForTests: true,
      });
      expect(rAssert.success).toBe(false);
      expect(rAssert.errorType).toBe('assertion_failed');

      // 4. Timeout
      const mTimeout = await MonitorModel.create({
        workspaceId,
        createdBy: userId,
        name: 'Mock Timeout',
        url: `http://127.0.0.1:${mockPort}/timeout`,
        timeoutMs: 1000,
      });
      const rTimeout = await executeManualHealthCheck(String(mTimeout._id), workspaceId, {
        allowPrivateIpsForTests: true,
      });
      expect(rTimeout.success).toBe(false);
      expect(rTimeout.errorType).toBe('timeout');

      // 5. Oversized response
      const mLarge = await MonitorModel.create({
        workspaceId,
        createdBy: userId,
        name: 'Mock Large',
        url: `http://127.0.0.1:${mockPort}/large`,
      });
      const rLarge = await executeManualHealthCheck(String(mLarge._id), workspaceId, {
        allowPrivateIpsForTests: true,
        maxResponseBytes: 4096,
      });
      expect(rLarge.success).toBe(false);
      expect(rLarge.errorType).toBe('response_too_large');
    });

    it('strips auth secrets on cross-origin redirects', async () => {
      const { userId, workspaceId } = await createAuthedWorkspace();
      const monitor = await MonitorModel.create({
        workspaceId,
        createdBy: userId,
        name: 'Cross Origin Redirect',
        headers: [{ key: 'X-Partner', value: 'private' }],
        url: `http://127.0.0.1:${mockPort}/redirect-cross-origin`,
        followRedirects: true,
        maxRedirects: 2,
        auth: {
          type: 'bearer',
          encryptedSecret: encryptSecret('top-secret-bearer'),
          hasSecret: true,
        },
      });

      const result = await executeManualHealthCheck(String(monitor._id), workspaceId, {
        allowPrivateIpsForTests: true,
        resolver: async () => [{ address: '127.0.0.1', family: 4 }],
      });

      expect(result.success).toBe(true);
      expect(lastReceivedAuthHeader).toBeUndefined();
      expect(customHeader).toBeUndefined();
      await MonitorModel.updateOne(
        { _id: monitor._id },
        { method: 'POST', body: '{"value":"private"}', authorizationConfirmed: true },
      );
      const blocked = await executeManualHealthCheck(String(monitor._id), workspaceId, {
        allowPrivateIpsForTests: true,
        resolver: async () => [{ address: '127.0.0.1', family: 4 }],
      });
      expect(blocked.errorType).toBe('ssrf_blocked');
    });
  });
});
