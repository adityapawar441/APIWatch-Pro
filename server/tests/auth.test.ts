import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/configuration/env.js';
import {
  AuditLogModel,
  PasswordResetTokenModel,
  SessionModel,
  UserModel,
  WorkspaceMemberModel,
  WorkspaceModel,
} from '../src/models/index.js';
import { generateOpaqueToken, hashOpaqueToken } from '../src/utilities/crypto.js';
import {
  clearTestDatabase,
  startTestDatabase,
  type TestDatabaseHandle,
} from './helpers/testDatabase.js';

const app = createApp();
let testDb: TestDatabaseHandle;

const VALID_REGISTER_BODY = {
  name: 'Alex Morgan',
  email: 'alex@example.com',
  password: 'correct horse battery staple',
  confirmPassword: 'correct horse battery staple',
  acceptTerms: true,
};

function extractRefreshCookie(setCookieHeader: string[] | string | undefined): string {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const match = cookies.find((c) => c.startsWith(`${env.refreshCookieName}=`));
  if (!match) {
    throw new Error('Expected refresh token cookie to be set');
  }
  return match.split(';')[0] ?? '';
}

async function registerAndGetAuth(overrides: Partial<typeof VALID_REGISTER_BODY> = {}) {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ ...VALID_REGISTER_BODY, ...overrides });

  expect(res.status).toBe(201);
  return {
    accessToken: res.body.accessToken as string,
    user: res.body.user as { id: string; email: string; name: string },
    cookie: extractRefreshCookie(res.headers['set-cookie']),
    rawSetCookie: res.headers['set-cookie'] as string[],
  };
}

describe('Phase 3 – Authentication, Authorization & Workspaces API', () => {
  beforeAll(async () => {
    testDb = await startTestDatabase();
    await Promise.all([
      UserModel.syncIndexes(),
      SessionModel.syncIndexes(),
      PasswordResetTokenModel.syncIndexes(),
      WorkspaceModel.syncIndexes(),
      WorkspaceMemberModel.syncIndexes(),
      AuditLogModel.syncIndexes(),
    ]);
  });

  afterAll(async () => {
    if (testDb) {
      await testDb.stop();
    }
  });

  beforeEach(async () => {
    await clearTestDatabase();
  });

  describe('Registration', () => {
    it('registers a user securely, sets an HttpOnly refresh cookie, and excludes passwordHash', async () => {
      const res = await request(app)
        .post('/api/v1/auth/register')
        .send({ ...VALID_REGISTER_BODY, email: '  Alex@Example.COM  ' });

      expect(res.status).toBe(201);
      expect(res.body.accessToken).toEqual(expect.any(String));
      expect(res.body.user.email).toBe('alex@example.com');
      expect(res.body.user.passwordHash).toBeUndefined();
      expect(res.body.user.isEmailVerified).toBe(false);
      expect(res.body.workspaces).toEqual([]);

      const rawCookie = (res.headers['set-cookie'] as string[]).join('; ');
      expect(rawCookie).toContain(`${env.refreshCookieName}=`);
      expect(rawCookie).toMatch(/HttpOnly/i);
      expect(rawCookie).toMatch(/Path=\/api\/v1\/auth/i);
    });

    it('rejects duplicate email registration with 409', async () => {
      await registerAndGetAuth();

      const dup = await request(app)
        .post('/api/v1/auth/register')
        .send({ ...VALID_REGISTER_BODY, email: 'ALEX@example.com' });

      expect(dup.status).toBe(409);
      expect(dup.body.code).toBe('EMAIL_ALREADY_EXISTS');
    });

    it('rejects weak passwords, mismatched confirmation, and missing terms', async () => {
      const shortPw = await request(app)
        .post('/api/v1/auth/register')
        .send({
          ...VALID_REGISTER_BODY,
          password: 'short',
          confirmPassword: 'short',
        });
      expect(shortPw.status).toBe(400);

      const mismatch = await request(app)
        .post('/api/v1/auth/register')
        .send({
          ...VALID_REGISTER_BODY,
          confirmPassword: 'different passphrase value',
        });
      expect(mismatch.status).toBe(400);

      const noTerms = await request(app)
        .post('/api/v1/auth/register')
        .send({
          ...VALID_REGISTER_BODY,
          acceptTerms: false,
        });
      expect(noTerms.status).toBe(400);
    });
  });

  describe('Login & Account Status', () => {
    it('logs in with valid credentials and updates lastLoginAt', async () => {
      const { user } = await registerAndGetAuth();
      const before = await UserModel.findById(user.id).lean();

      await new Promise((resolve) => setTimeout(resolve, 20));

      const res = await request(app).post('/api/v1/auth/login').send({
        email: VALID_REGISTER_BODY.email,
        password: VALID_REGISTER_BODY.password,
      });

      expect(res.status).toBe(200);
      expect(res.body.accessToken).toEqual(expect.any(String));
      expect(res.body.user.passwordHash).toBeUndefined();
      expect(extractRefreshCookie(res.headers['set-cookie'])).toContain(env.refreshCookieName);

      const after = await UserModel.findById(user.id).lean();
      expect(after?.lastLoginAt?.getTime()).toBeGreaterThan(before?.lastLoginAt?.getTime() ?? 0);
    });

    it('returns identical generic error for unknown email and wrong password', async () => {
      await registerAndGetAuth();

      const unknown = await request(app).post('/api/v1/auth/login').send({
        email: 'nonexistent@example.com',
        password: 'some wrong password 123',
      });

      const wrongPw = await request(app).post('/api/v1/auth/login').send({
        email: VALID_REGISTER_BODY.email,
        password: 'some wrong password 123',
      });

      expect(unknown.status).toBe(401);
      expect(wrongPw.status).toBe(401);
      expect(unknown.body.message).toBe('Invalid email or password');
      expect(wrongPw.body.message).toBe('Invalid email or password');
    });

    it('blocks suspended accounts from logging in', async () => {
      const { user } = await registerAndGetAuth();
      await UserModel.updateOne({ _id: user.id }, { $set: { accountStatus: 'suspended' } });

      const res = await request(app).post('/api/v1/auth/login').send({
        email: VALID_REGISTER_BODY.email,
        password: VALID_REGISTER_BODY.password,
      });

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ACCOUNT_DISABLED');
    });
  });

  describe('JWT Access Tokens, Refresh Rotation & Reuse Detection', () => {
    it('rejects expired and invalidly signed access tokens', async () => {
      const { user } = await registerAndGetAuth();

      const expiredToken = jwt.sign({ sid: '507f1f77bcf86cd799439011' }, env.jwtAccessSecret, {
        algorithm: 'HS256',
        subject: user.id,
        issuer: env.jwtIssuer,
        audience: env.jwtAudience,
        expiresIn: -10,
      });

      const expiredRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${expiredToken}`);
      expect(expiredRes.status).toBe(401);
      expect(expiredRes.body.code).toBe('TOKEN_EXPIRED');

      const badAudienceToken = jwt.sign({ sid: '507f1f77bcf86cd799439011' }, env.jwtAccessSecret, {
        algorithm: 'HS256',
        subject: user.id,
        issuer: env.jwtIssuer,
        audience: 'wrong-audience',
        expiresIn: 900,
      });

      const badRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${badAudienceToken}`);
      expect(badRes.status).toBe(401);
      expect(badRes.body.code).toBe('TOKEN_INVALID');
    });

    it('rejects invalid refresh tokens', async () => {
      const res = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', `${env.refreshCookieName}=invalid-fake-token`)
        .send({});

      expect(res.status).toBe(401);
      expect(res.body.code).toBe('REFRESH_INVALID');
    });

    it('rotates refresh tokens and revokes entire family on token reuse', async () => {
      const initial = await registerAndGetAuth();

      // Rotate once.
      const rotated = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', initial.cookie)
        .send({});

      expect(rotated.status).toBe(200);
      const rotatedCookie = extractRefreshCookie(rotated.headers['set-cookie']);
      expect(rotatedCookie).not.toBe(initial.cookie);

      // Reusing the old cookie must trigger reuse detection and revoke the entire session family.
      const reuseAttempt = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', initial.cookie)
        .send({});

      expect(reuseAttempt.status).toBe(401);
      expect(reuseAttempt.body.code).toBe('TOKEN_REUSE_DETECTED');

      // Even the newly issued rotated cookie must now be revoked!
      const followUp = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', rotatedCookie)
        .send({});
      expect(followUp.status).toBe(401);

      // And the access token issued from that compromised family is also rejected.
      const meRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${rotated.body.accessToken}`);
      expect(meRes.status).toBe(401);
    });

    it('enforces CSRF origin and custom header protection on refresh', async () => {
      const { cookie } = await registerAndGetAuth();

      const badOrigin = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Origin', 'https://evil.example.com')
        .set('X-Requested-With', 'APIWatchPro')
        .set('Cookie', cookie);
      expect(badOrigin.status).toBe(403);

      const missingHeader = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Origin', 'http://localhost:5173')
        .set('Cookie', cookie);
      expect(missingHeader.status).toBe(403);
      expect(missingHeader.body.code).toBe('CSRF_HEADER_MISSING');

      const valid = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Origin', 'http://localhost:5173')
        .set('X-Requested-With', 'APIWatchPro')
        .set('Cookie', cookie);
      expect(valid.status).toBe(200);
    });

    it('revokes session on logout and all sessions on logout-all', async () => {
      const sessionA = await registerAndGetAuth();
      const loginB = await request(app).post('/api/v1/auth/login').send({
        email: VALID_REGISTER_BODY.email,
        password: VALID_REGISTER_BODY.password,
      });
      const cookieB = extractRefreshCookie(loginB.headers['set-cookie']);

      // Logout session A only.
      const logoutRes = await request(app)
        .post('/api/v1/auth/logout')
        .set('Cookie', sessionA.cookie)
        .send({});
      expect(logoutRes.status).toBe(200);

      const refreshA = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', sessionA.cookie)
        .send({});
      expect(refreshA.status).toBe(401);

      // Session B remains active until logout-all.
      const meB = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${loginB.body.accessToken}`);
      expect(meB.status).toBe(200);

      const logoutAllRes = await request(app)
        .post('/api/v1/auth/logout-all')
        .set('Authorization', `Bearer ${loginB.body.accessToken}`)
        .send({});
      expect(logoutAllRes.status).toBe(200);

      const refreshB = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieB)
        .send({});
      expect(refreshB.status).toBe(401);
    });
  });

  describe('Password Recovery', () => {
    it('refuses to pretend reset emails were sent when SMTP is unconfigured', async () => {
      await registerAndGetAuth();

      const res = await request(app)
        .post('/api/v1/auth/forgot-password')
        .send({ email: VALID_REGISTER_BODY.email });

      expect(res.status).toBe(503);
      expect(res.body.code).toBe('EMAIL_SERVICE_UNAVAILABLE');
    });

    it('rejects expired password reset tokens', async () => {
      const { user } = await registerAndGetAuth();
      const rawToken = generateOpaqueToken(32);

      await PasswordResetTokenModel.create({
        userId: user.id,
        tokenHash: hashOpaqueToken(rawToken),
        expiresAt: new Date(Date.now() - 60_000),
      });

      const res = await request(app).post('/api/v1/auth/reset-password').send({
        token: rawToken,
        password: 'new ultra strong passphrase 2026',
        confirmPassword: 'new ultra strong passphrase 2026',
      });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('RESET_TOKEN_INVALID');
    });

    it('resets password once, prevents token reuse, and revokes existing sessions', async () => {
      const session = await registerAndGetAuth();
      const rawToken = generateOpaqueToken(32);

      await PasswordResetTokenModel.create({
        userId: session.user.id,
        tokenHash: hashOpaqueToken(rawToken),
        expiresAt: new Date(Date.now() + 15 * 60_000),
      });

      const newPassword = 'brand new secure passphrase 2026';
      const resetRes = await request(app).post('/api/v1/auth/reset-password').send({
        token: rawToken,
        password: newPassword,
        confirmPassword: newPassword,
      });
      expect(resetRes.status).toBe(200);

      // Reusing the same reset token must fail.
      const reuseRes = await request(app).post('/api/v1/auth/reset-password').send({
        token: rawToken,
        password: 'another passphrase attempt 2026',
        confirmPassword: 'another passphrase attempt 2026',
      });
      expect(reuseRes.status).toBe(400);

      // Existing session access token must be revoked.
      const meAfterReset = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${session.accessToken}`);
      expect(meAfterReset.status).toBe(401);

      // Old password fails, new password succeeds.
      const oldLogin = await request(app).post('/api/v1/auth/login').send({
        email: VALID_REGISTER_BODY.email,
        password: VALID_REGISTER_BODY.password,
      });
      expect(oldLogin.status).toBe(401);

      const newLogin = await request(app).post('/api/v1/auth/login').send({
        email: VALID_REGISTER_BODY.email,
        password: newPassword,
      });
      expect(newLogin.status).toBe(200);
    });
  });

  describe('Protected Routes, Workspaces & RBAC', () => {
    it('blocks unauthenticated access to protected routes', async () => {
      expect((await request(app).get('/api/v1/auth/me')).status).toBe(401);
      expect((await request(app).get('/api/v1/workspaces')).status).toBe(401);
      expect((await request(app).post('/api/v1/workspaces').send({ name: 'Test' })).status).toBe(
        401,
      );
    });

    it('creates a workspace with owner membership and rejects mass-assignment fields', async () => {
      const owner = await registerAndGetAuth();

      const badRes = await request(app)
        .post('/api/v1/workspaces')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ name: 'Bad Workspace', ownerId: '507f1f77bcf86cd799439011' });
      expect(badRes.status).toBe(400);

      const createRes = await request(app)
        .post('/api/v1/workspaces')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ name: 'Acme APIs', description: 'Production API monitoring' });

      expect(createRes.status).toBe(201);
      expect(createRes.body.workspace.slug).toBe('acme-apis');
      expect(createRes.body.workspace.role).toBe('owner');

      const membership = await WorkspaceMemberModel.findOne({
        workspaceId: createRes.body.workspace.id,
        userId: owner.user.id,
      }).lean();
      expect(membership?.role).toBe('owner');
    });

    it('prevents unauthorized access and enforces role permissions', async () => {
      const owner = await registerAndGetAuth();
      const outsider = await registerAndGetAuth({
        email: 'outsider@example.com',
        name: 'Outsider',
      });
      const admin = await registerAndGetAuth({ email: 'admin@example.com', name: 'Admin User' });
      const developer = await registerAndGetAuth({ email: 'dev@example.com', name: 'Dev User' });
      const viewer = await registerAndGetAuth({ email: 'viewer@example.com', name: 'Viewer User' });

      const wsRes = await request(app)
        .post('/api/v1/workspaces')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ name: 'RBAC Test Workspace' });
      const workspaceId = wsRes.body.workspace.id as string;

      await WorkspaceMemberModel.create([
        { workspaceId, userId: admin.user.id, role: 'admin' },
        { workspaceId, userId: developer.user.id, role: 'developer' },
        { workspaceId, userId: viewer.user.id, role: 'viewer' },
      ]);

      // Outsider denied read & members.
      expect(
        (
          await request(app)
            .get(`/api/v1/workspaces/${workspaceId}`)
            .set('Authorization', `Bearer ${outsider.accessToken}`)
        ).status,
      ).toBe(403);

      // Viewer, developer, and admin can read details and member list.
      for (const actor of [viewer, developer, admin]) {
        const readWs = await request(app)
          .get(`/api/v1/workspaces/${workspaceId}`)
          .set('Authorization', `Bearer ${actor.accessToken}`);
        expect(readWs.status).toBe(200);

        const membersRes = await request(app)
          .get(`/api/v1/workspaces/${workspaceId}/members`)
          .set('Authorization', `Bearer ${actor.accessToken}`);
        expect(membersRes.status).toBe(200);
        expect(membersRes.body.members).toHaveLength(4);
        expect(membersRes.body.members[0].passwordHash).toBeUndefined();

        // Only owner may update workspace settings/metadata.
        const patchDenied = await request(app)
          .patch(`/api/v1/workspaces/${workspaceId}`)
          .set('Authorization', `Bearer ${actor.accessToken}`)
          .send({ name: 'Unauthorized Rename' });
        expect(patchDenied.status).toBe(403);
      }

      // Owner can update workspace.
      const ownerPatch = await request(app)
        .patch(`/api/v1/workspaces/${workspaceId}`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ name: 'Renamed By Owner' });
      expect(ownerPatch.status).toBe(200);
      expect(ownerPatch.body.workspace.name).toBe('Renamed By Owner');

      // Invalid workspace ObjectId returns 400.
      const invalidId = await request(app)
        .get('/api/v1/workspaces/not-a-valid-id')
        .set('Authorization', `Bearer ${owner.accessToken}`);
      expect(invalidId.status).toBe(400);
    });

    it('returns real workspace-scoped counts and null unmeasured metrics from /summary', async () => {
      const owner = await registerAndGetAuth();
      const outsider = await registerAndGetAuth({
        email: 'outsider-summary@example.com',
        name: 'Outsider',
      });

      const wsRes = await request(app)
        .post('/api/v1/workspaces')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ name: 'Summary Workspace' });
      const workspaceId = wsRes.body.workspace.id as string;

      const denied = await request(app)
        .get(`/api/v1/workspaces/${workspaceId}/summary`)
        .set('Authorization', `Bearer ${outsider.accessToken}`);
      expect(denied.status).toBe(403);

      const summaryRes = await request(app)
        .get(`/api/v1/workspaces/${workspaceId}/summary?range=7d`)
        .set('Authorization', `Bearer ${owner.accessToken}`);
      expect(summaryRes.status).toBe(200);
      expect(summaryRes.body.summary.workspaceId).toBe(workspaceId);
      expect(summaryRes.body.summary.range).toBe('7d');
      expect(summaryRes.body.summary.metrics).toEqual({
        totalMonitors: 0,
        operationalMonitors: 0,
        overallUptimePercent: null,
        avgResponseTimeMs: null,
        activeIncidents: 0,
        errorRatePercent: null,
      });
      expect(summaryRes.body.summary.hasMeasurements).toBe(false);
      expect(summaryRes.body.summary.recentMonitors).toEqual([]);
      expect(summaryRes.body.summary.recentIncidents).toEqual([]);
    });
  });
});
