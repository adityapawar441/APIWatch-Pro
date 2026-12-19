import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  AlertRuleModel,
  AuditLogModel,
  IncidentModel,
  MonitoringLogModel,
  MonitorModel,
  NotificationModel,
  SessionModel,
  StatusPageModel,
  UserModel,
  WorkspaceMemberModel,
  WorkspaceModel,
} from '../src/models/index.js';
import {
  handleMonitorOutageTransition,
  handleMonitorRecoveryTransition,
} from '../src/services/incidentService.js';
import {
  clearTestDatabase,
  startTestDatabase,
  type TestDatabaseHandle,
} from './helpers/testDatabase.js';

const app = createApp();
let testDb: TestDatabaseHandle;

async function registerUser(email: string, name: string) {
  const res = await request(app).post('/api/v1/auth/register').send({
    name,
    email,
    password: 'correct horse battery staple',
    confirmPassword: 'correct horse battery staple',
    acceptTerms: true,
  });
  return { token: res.body.accessToken as string, userId: res.body.user.id as string };
}

async function createWorkspace(token: string, name = 'Full SaaS WS') {
  const res = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', `Bearer ${token}`)
    .send({ name });
  return res.body.workspace.id as string;
}

describe('Phases 7–9 – Incidents, Analytics, Alerts, Reports, SSL, Team & Status Pages', () => {
  beforeAll(async () => {
    testDb = await startTestDatabase();
    await Promise.all([
      UserModel.syncIndexes(),
      SessionModel.syncIndexes(),
      WorkspaceModel.syncIndexes(),
      WorkspaceMemberModel.syncIndexes(),
      MonitorModel.syncIndexes(),
      MonitoringLogModel.syncIndexes(),
      IncidentModel.syncIndexes(),
      AlertRuleModel.syncIndexes(),
      NotificationModel.syncIndexes(),
      AuditLogModel.syncIndexes(),
      StatusPageModel.syncIndexes(),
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

  it('auto-creates and auto-resolves incidents with notifications and timeline', async () => {
    const owner = await registerUser('inc-owner@example.com', 'Owner');
    const workspaceId = await createWorkspace(owner.token);

    const monitor = await MonitorModel.create({
      workspaceId,
      createdBy: owner.userId,
      name: 'Billing API',
      url: 'https://example.com/billing',
    });

    const created = await handleMonitorOutageTransition({
      workspaceId: monitor.workspaceId,
      monitorId: monitor._id,
      monitorName: monitor.name,
      failureReason: 'HTTP 503',
    });
    expect(created).not.toBeNull();
    expect(created?.status).toBe('open');

    // Duplicate call should not create a second open incident.
    const dup = await handleMonitorOutageTransition({
      workspaceId: monitor.workspaceId,
      monitorId: monitor._id,
      monitorName: monitor.name,
      failureReason: 'HTTP 503',
    });
    expect(dup).toBeNull();

    // Notifications created for workspace members.
    const notifRes = await request(app)
      .get(`/api/v1/notifications?workspaceId=${workspaceId}`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(notifRes.status).toBe(200);
    expect(notifRes.body.unreadCount).toBe(1);

    await request(app)
      .post('/api/v1/notifications/read-all')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ workspaceId });

    // Recovery auto-resolves incident.
    await handleMonitorRecoveryTransition({
      workspaceId: monitor.workspaceId,
      monitorId: monitor._id,
      monitorName: monitor.name,
    });

    const listRes = await request(app)
      .get(`/api/v1/incidents?workspaceId=${workspaceId}&status=resolved`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.items).toHaveLength(1);
    expect(listRes.body.items[0].timeline.length).toBeGreaterThanOrEqual(2);
  });

  it('computes exact latency percentiles, flags latency anomaly, and exports sanitized CSV', async () => {
    const owner = await registerUser('analytics@example.com', 'Analyst');
    const workspaceId = await createWorkspace(owner.token);

    const monitor = await MonitorModel.create({
      workspaceId,
      createdBy: owner.userId,
      name: '=FORMULA_NAME',
      url: 'https://example.com/data',
    });

    const now = Date.now();
    // 6 baseline fast checks (~100ms) + 3 recent slow checks (~800ms) -> latency_spike anomaly!
    const samples = [100, 110, 95, 105, 100, 108, 780, 820, 850];
    await MonitoringLogModel.insertMany(
      samples.map((ms, idx) => ({
        workspaceId,
        monitorId: monitor._id,
        executionId: `an-${idx}`,
        source: 'scheduled',
        checkedAt: new Date(now - (samples.length - idx) * 60_000),
        responseTimeMs: ms,
        statusCode: 200,
        success: true,
      })),
    );

    const analyticsRes = await request(app)
      .get(`/api/v1/analytics/overview?workspaceId=${workspaceId}&range=24h`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.analytics.summary.totalChecks).toBe(9);
    expect(analyticsRes.body.analytics.summary.p95ResponseTimeMs).toBe(850);
    expect(analyticsRes.body.analytics.anomalies).toHaveLength(1);
    expect(analyticsRes.body.analytics.anomalies[0].type).toBe('latency_spike');

    // CSV export neutralizes leading `=` formula injection characters.
    const csvRes = await request(app)
      .get(`/api/v1/reports/export?workspaceId=${workspaceId}&range=24h`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text).toContain('"\'=FORMULA_NAME"');
  });

  it('supports alert rules CRUD and blocks SSRF inside /ssl/check', async () => {
    const owner = await registerUser('alerts@example.com', 'Alerts');
    const workspaceId = await createWorkspace(owner.token);

    const createRule = await request(app)
      .post('/api/v1/alert-rules')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        workspaceId,
        name: 'High Latency Alert',
        condition: 'response_time_gt',
        threshold: 800,
        channels: [{ type: 'email', target: 'ops@example.com', enabled: true }],
      });
    expect(createRule.status).toBe(201);

    const listRules = await request(app)
      .get(`/api/v1/alert-rules?workspaceId=${workspaceId}`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(listRules.body.items).toHaveLength(1);

    const ssrfSsl = await request(app)
      .post('/api/v1/ssl/check')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ url: 'https://127.0.0.1:443' });
    expect(ssrfSsl.status).toBe(400);
  });

  it('manages team members with anti-escalation and exposes safe public status pages', async () => {
    const owner = await registerUser('team-owner@example.com', 'Owner');
    const dev = await registerUser('team-dev@example.com', 'Dev');
    const workspaceId = await createWorkspace(owner.token);

    // Owner adds developer.
    const addRes = await request(app)
      .post(`/api/v1/workspaces/${workspaceId}/members`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ email: 'team-dev@example.com', role: 'developer' });
    expect(addRes.status).toBe(201);

    // Developer cannot assign roles or view owner-only audit logs.
    expect(
      (
        await request(app)
          .get(`/api/v1/workspaces/${workspaceId}/audit-logs`)
          .set('Authorization', `Bearer ${dev.token}`)
      ).status,
    ).toBe(403);

    // Owner can view audit logs.
    const auditRes = await request(app)
      .get(`/api/v1/workspaces/${workspaceId}/audit-logs`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.items.length).toBeGreaterThanOrEqual(2);

    // Create published status page and verify public endpoint leaks no secrets/workspaceId.
    const mon = await MonitorModel.create({
      workspaceId,
      createdBy: owner.userId,
      name: 'Core API',
      url: 'https://secret-internal.example.com/health?token=nope',
      status: 'operational',
    });

    const spRes = await request(app)
      .post('/api/v1/status-pages')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        workspaceId,
        name: 'Acme Public Status',
        slug: 'acme-public-status',
        monitorIds: [String(mon._id)],
        publicationStatus: 'published',
      });
    expect(spRes.status).toBe(201);

    const pubRes = await request(app).get('/api/v1/public/status/acme-public-status');
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.statusPage.overallStatus).toBe('operational');
    expect(pubRes.body.statusPage.workspaceId).toBeUndefined();
    expect(JSON.stringify(pubRes.body)).not.toContain('secret-internal');
  });
});
