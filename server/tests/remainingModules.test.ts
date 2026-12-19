import { vi } from 'vitest';
import * as guard from '../src/utilities/ssrfGuard.js';
import { decryptSecret } from '../src/utilities/encryption.js';
import { onCheck } from '../src/services/alertEngine.js';
import { providers, ProviderError } from '../src/services/notificationProviders.js';
import { processDelivery } from '../src/services/deliveryService.js';
import { Delivery, ChannelModel } from '../src/models/Delivery.js';
import { prepareIncidents } from '../src/services/incidentUpgrade.js';
import { evaluateScheduledIncident } from '../src/services/incidentDetection.js';
import { mergeDowntime } from '../src/services/incidentQueries.js';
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

  it('isolates analytics by member, monitor and source and excludes demo, future and infrastructure records', async () => {
    const owner = await registerUser('measure@example.com', 'Measure');
    const workspaceId = await createWorkspace(owner.token);
    const other = await registerUser('different@example.com', 'Different');
    const foreign = await createWorkspace(other.token, 'Different team');
    const monitor = await MonitorModel.create({
      workspaceId,
      createdBy: owner.userId,
      name: 'Inventory',
      url: 'https://example.com/',
      intervalSeconds: 60,
      scheduleEnabled: true,
      createdAt: new Date(Date.now() - 600000),
    });
    const extra = await MonitorModel.create({
      workspaceId,
      createdBy: owner.userId,
      name: 'Another',
      url: 'https://example.com/',
    });
    const outside = await MonitorModel.create({
      workspaceId: foreign,
      createdBy: other.userId,
      name: 'Private',
      url: 'https://example.com/',
    });
    const now = Date.now();
    const rows = [
      {
        responseTimeMs: 500,
        success: false,
        errorType: 'timeout',
        intervalSeconds: 30,
        checkedAt: new Date(now - 100000),
      },
      { responseTimeMs: 100, checkedAt: new Date(now - 80000) },
      { responseTimeMs: 777, source: 'manual' },
      { responseTimeMs: 3000, isInfrastructureFailure: true, success: false },
      { responseTimeMs: 4000, isDemo: true },
      { responseTimeMs: 5000, checkedAt: new Date(now + 86400000) },
      { responseTimeMs: 6000, monitorId: extra._id },
      { responseTimeMs: 7000, workspaceId: foreign, monitorId: outside._id },
      { responseTimeMs: 8000, checkedAt: new Date(now - 7200000) },
    ];
    await MonitoringLogModel.insertMany(
      rows.map((row, i) => ({
        workspaceId,
        monitorId: monitor._id,
        executionId: 'measure-' + i,
        source: 'scheduled',
        success: true,
        checkedAt: new Date(now - 40000),
        ...row,
      })),
    );
    const get = (params: Record<string, string>, token = owner.token) =>
      request(app)
        .get('/api/v1/analytics/overview')
        .query({ workspaceId, range: '1h', monitorId: String(monitor._id), ...params })
        .set('Authorization', 'Bearer ' + token);
    const result = await get({});
    expect(result.status).toBe(200);
    const data = result.body.analytics;
    expect(data.summary).toMatchObject({
      totalChecks: 2,
      totalScheduledChecks: 2,
      manualChecks: 1,
      infrastructureFailures: 1,
      successfulChecks: 1,
      failedChecks: 1,
      avgResponseTimeMs: 300,
      medianResponseTimeMs: 300,
      uptimePercent: 50,
      errorRatePercent: 50,
      timeoutRatePercent: 50,
      estimatedDowntimeSeconds: 20,
      monitoringCoveragePercent: 20,
    });
    expect(data.responseTimeSeries.length).toBeLessThanOrEqual(60);
    expect(data.monitors.map((m: { name: string }) => m.name)).not.toContain('Private');
    expect((await get({ source: 'manual' })).body.analytics.summary).toMatchObject({
      totalChecks: 1,
      avgResponseTimeMs: 777,
      estimatedDowntimeSeconds: null,
      monitoringCoveragePercent: null,
      anomalyCount: 0,
    });
    expect((await get({ monitorId: String(outside._id) })).status).toBe(404);
    expect((await get({}, other.token)).status).toBe(403);
    for (const bad of [{ source: 'all' }, { range: '2y' }, { monitorId: 'nope' }])
      expect((await get(bad)).status).toBe(400);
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
  async function fixture() {
    const owner = await registerUser('response@example.com', 'Responder');
    const workspaceId = await createWorkspace(owner.token);
    const monitor = await MonitorModel.create({
      workspaceId,
      createdBy: owner.userId,
      name: 'Test API',
      url: 'https://example.com',
      consecutiveFailureThreshold: 3,
      consecutiveRecoveryThreshold: 2,
      performanceIncidents: true,
      anomalyThreshold: 3,
    });
    const monitorId = String(monitor._id);
    const path = '/api/v1/incidents';
    const headers = { Authorization: 'Bearer ' + owner.token, 'x-workspace-id': workspaceId };
    let n = 0,
      failures = 0,
      successes = 0;
    const start = Date.now() - 600000;
    async function observe(success: boolean, ms = 100, parallel = 1) {
      const row = await MonitoringLogModel.create({
        monitorId,
        workspaceId,
        executionId: 'phase9-' + ++n,
        checkedAt: new Date(start + n * 1000),
        source: 'scheduled',
        responseTimeMs: ms,
        success,
        errorType: success ? 'none' : 'http_error',
        statusCode: success ? 200 : 503,
      });
      failures = success ? 0 : failures + 1;
      successes = success ? successes + 1 : 0;
      await MonitorModel.updateOne(
        { _id: monitorId },
        {
          $set: {
            lastScheduledLogId: row._id,
            scheduledStatus: failures >= 3 ? 'down' : 'operational',
            consecutiveFailures: failures,
            consecutiveSuccesses: successes,
          },
        },
      );
      await Promise.all(
        Array.from({ length: parallel }, () => evaluateScheduledIncident(String(row._id))),
      );
      return String(row._id);
    }
    return { owner, workspaceId, monitorId, path, headers, observe };
  }
  it('adopts old automatic outages without inferring downtime or opening duplicates', async () => {
    const { observe, monitorId } = await fixture();
    const monitor = await MonitorModel.findById(monitorId).orFail();
    await IncidentModel.collection.insertOne({
      workspaceId: monitor.workspaceId,
      monitorId: monitor._id,
      description: 'Automated detection opened this incident after confirmed consecutive failures.',
      status: 'open',
      title: 'Test API is down',
      severity: 'high',
      failureReason: 'HTTP 503',
      startedAt: new Date(Date.now() - 700000),
      timeline: [],
      __v: 0,
    });
    await Promise.all([prepareIncidents(), prepareIncidents()]);
    await observe(true);
    await observe(true);
    expect(await IncidentModel.countDocuments()).toBe(1);
    expect(await IncidentModel.findOne()).toMatchObject({
      status: 'resolved',
      estimatedDowntimeMs: null,
      source: 'automatic',
    });
  });
  it('correlates concurrent scheduled failures and requires two recovery checks, excluding paused and stale results', async () => {
    const { monitorId, workspaceId, path, headers, observe } = await fixture();
    await observe(false);
    await observe(false);
    expect(await IncidentModel.countDocuments()).toBe(0);
    const trigger = await observe(false, 150, 4);
    const doc = await IncidentModel.findOne().orFail();
    expect(await IncidentModel.countDocuments()).toBe(1);
    expect(doc).toMatchObject({
      status: 'open',
      severity: 'high',
      incidentType: 'http_failure',
      failureCount: 3,
    });
    const url = path + '/' + doc._id;
    await request(app)
      .post(url + '/acknowledge')
      .set(headers)
      .send({})
      .expect(200);
    const ack = await IncidentModel.findById(doc._id).orFail();
    await MonitorModel.updateOne({ _id: monitorId }, { status: 'paused' });
    await observe(true);
    expect((await IncidentModel.findById(doc._id))?.recoveryCount).toBe(0);
    await MonitorModel.updateOne({ _id: monitorId }, { status: 'operational' });
    await observe(true, 110, 2);
    expect((await IncidentModel.findById(doc._id))?.status).toBe('acknowledged');
    const last = await observe(true, 110, 3);
    await evaluateScheduledIncident(trigger);
    await evaluateScheduledIncident(last);
    const final = await IncidentModel.findOne({ workspaceId }).orFail();
    expect(final).toMatchObject({
      durationMs: 5000,
      status: 'resolved',
      estimatedDowntimeMs: 5000,
    });
    expect(final.timeline.filter((t) => t.event === 'resolved')).toHaveLength(1);
    const metrics = await request(app)
      .get(path + '/summary')
      .set(headers)
      .expect(200);
    expect(metrics.body).toMatchObject({
      total: 1,
      active: 0,
      resolved: 1,
      recovery: 5000,
      recoverySamples: 1,
      downtime: 5000,
      detection: 2000,
      ack: +ack.acknowledgedAt! - +ack.detectedAt!,
    });
    expect(
      mergeDowntime([
        { monitorId, startedAt: new Date(1), recoveredAt: new Date(9) },
        { monitorId, startedAt: new Date(5), recoveredAt: new Date(12) },
      ]),
    ).toBe(11);
  });
  it('requires a baseline and sustained latency, separates availability and recovers below the threshold', async () => {
    const { observe } = await fixture();
    for (let i = 0; i < 9; i++) await observe(true);
    await observe(true, 900);
    await observe(true, 950);
    expect(await IncidentModel.countDocuments()).toBe(0);
    await observe(true, 1000, 2);
    expect((await IncidentModel.findOne())?.incidentType).toBe('sustained_degradation');
    for (let i = 0; i < 3; i++) await observe(false);
    expect(await IncidentModel.countDocuments({ status: 'open' })).toBe(2);
    await observe(true, 950);
    await observe(true, 960);
    expect(await IncidentModel.countDocuments({ status: 'open' })).toBe(1);
    await observe(true);
    await observe(true);
    expect(await IncidentModel.countDocuments({ status: 'resolved' })).toBe(2);
  });
  it('isolates workspace reports, verifies responder permissions and preserves comments, timestamps and audit history', async () => {
    const { owner, workspaceId, monitorId, path, headers, observe } = await fixture();
    const other = await registerUser('other@example.com', 'Other User');
    const body = {
      title: 'Test manual report',
      monitorId,
      severity: 'critical',
      requestId: crypto.randomUUID(),
    };
    const create = () => request(app).post(path).set(headers).send(body).expect(201);
    const [a, b] = await Promise.all([create(), create()]);
    const id = a.body.incident.id;
    expect(b.body.incident.id).toBe(id);
    const url = path + '/' + id;
    const foreign = { Authorization: 'Bearer ' + other.token };
    await request(app).get(url).expect(401);
    await request(app).get(url).set(foreign).expect(403);
    await request(app)
      .post(url + '/assign')
      .set(headers)
      .send({ assignedTo: other.userId })
      .expect(400);
    await WorkspaceMemberModel.create({ workspaceId, userId: other.userId, role: 'viewer' });
    await request(app).get(url).set(foreign).expect(200);
    await request(app)
      .post(url + '/resolve')
      .set(foreign)
      .send({})
      .expect(403);
    await request(app)
      .post(url + '/close')
      .set(headers)
      .send({})
      .expect(409);
    await request(app).patch(url).set(headers).send({ startedAt: new Date() }).expect(400);
    await request(app)
      .post(url + '/comments')
      .set(headers)
      .send({ comment: '<script>alert(1)</script>' })
      .expect(400);
    await request(app)
      .post(url + '/comments')
      .set(headers)
      .send({ comment: 'Investigating the fixture' })
      .expect(200);
    await request(app)
      .post(url + '/assign')
      .set(headers)
      .send({ assignedTo: owner.userId })
      .expect(200);
    await request(app)
      .patch(url)
      .set(headers)
      .send({ status: 'investigating', severity: 'medium', version: 0 })
      .expect(409);
    await request(app)
      .patch(url)
      .set(headers)
      .send({ status: 'investigating', severity: 'medium' })
      .expect(200);
    await observe(true);
    await observe(true);
    const list = await request(app)
      .get(path)
      .set(headers)
      .query({
        search: 'manual report',
        assignedTo: owner.userId,
        source: 'manual',
        severity: 'medium',
        status: 'active',
        monitorId,
      })
      .expect(200);
    expect(list.body.items).toHaveLength(1);
    await request(app)
      .post(url + '/resolve')
      .set(headers)
      .send({ resolutionSummary: 'Confirmed in lab' })
      .expect(200);
    await request(app)
      .post(url + '/close')
      .set(headers)
      .send({})
      .expect(200);
    const history = await request(app)
      .get(url + '/timeline')
      .set(headers)
      .expect(200);
    expect(history.body.timeline.map((t: { event: string }) => t.event)).toContain('comment-added');
    expect(
      await AuditLogModel.countDocuments({ resourceId: id, performedBy: owner.userId }),
    ).toBeGreaterThan(5);
    const metrics = await request(app)
      .get(path + '/analytics')
      .set(headers)
      .expect(200);
    expect(metrics.body).toMatchObject({ closed: 1, recovery: null, downtime: null, ack: null });
  });
  it('validates alert rules, prevents duplicates, applies cooldown, protects private inbox reads and limits test sends', async () => {
    const { headers, workspaceId, monitorId, owner, observe } = await fixture();
    const other = await registerUser('channel-member@example.com', 'Other User');
    const foreign = { Authorization: 'Bearer ' + other.token, 'x-workspace-id': workspaceId };
    const root = '/api/v1/',
      url = root + 'notification-channels',
      alerts = root + 'alerts';
    const create = await request(app)
      .post(url)
      .set(headers)
      .send({ name: 'Test Inbox', channelType: 'in_app' })
      .expect(201);
    const channelId = create.body.id;
    await request(app).get(url).set(foreign).expect(403);
    await WorkspaceMemberModel.create({ workspaceId, userId: other.userId, role: 'developer' });
    await request(app)
      .post(url)
      .set(foreign)
      .send({ name: 'Not allowed', channelType: 'email' })
      .expect(403);
    await request(app)
      .post(url)
      .set(headers)
      .send({ name: 'Private', channelType: 'webhook', url: 'https://127.0.0.1/hooks' })
      .expect(400);
    const rule = {
      name: 'Slow sample',
      monitorId,
      triggerType: 'latency',
      threshold: 100,
      severity: 'medium',
      notificationChannelIds: [channelId],
      recipientUserIds: [owner.userId],
    };
    await request(app)
      .post(alerts)
      .set(headers)
      .send({ ...rule, threshold: -1 })
      .expect(400);
    const res = await request(app).post(alerts).set(headers).send(rule).expect(201);
    const path = alerts + '/' + res.body.rule.id;
    await request(app).patch(path).set(headers).send({ name: 'Updated rule' }).expect(200);
    await request(app)
      .post(path + '/disable')
      .set(headers)
      .send({})
      .expect(200);
    await onCheck(await observe(true, 250));
    expect(await Delivery.countDocuments()).toBe(0);
    await request(app)
      .post(path + '/enable')
      .set(headers)
      .send({})
      .expect(200);
    const id = await observe(true, 250);
    await Promise.all([onCheck(id), onCheck(id)]);
    expect(await Delivery.countDocuments()).toBe(1);
    await onCheck(await observe(true, 250));
    expect(await Delivery.countDocuments({ deliveryStatus: 'suppressed' })).toBe(1);
    const delivery = await Delivery.findOneAndUpdate(
      { deliveryStatus: 'pending' },
      { $set: { deliveryStatus: 'queued', generation: 1 } },
    ).orFail();
    const job = { deliveryId: String(delivery._id), generation: 1 };
    await Promise.all([processDelivery(job), processDelivery(job)]);
    const note = await NotificationModel.findOne().orFail();
    const inbox = root + 'notifications';
    expect(
      (
        await request(app)
          .get(inbox + '/unread-count')
          .set(headers)
      ).body.unreadCount,
    ).toBe(1);
    expect((await request(app).get(inbox).set(foreign)).body.items).toHaveLength(0);
    await request(app)
      .patch(inbox + '/' + note._id + '/read')
      .set(foreign)
      .expect(404);
    await request(app)
      .patch(inbox + '/' + note._id + '/read')
      .set(headers)
      .expect(200);
    expect(
      (
        await request(app)
          .get(inbox + '/unread-count')
          .set(headers)
      ).body.unreadCount,
    ).toBe(0);
    await request(app)
      .patch(root + 'notification-preferences')
      .set(headers)
      .send({ in_app: false })
      .expect(200);
    for (let i = 0; i < 7; i++)
      await request(app)
        .post(url + '/' + channelId + '/test')
        .set(headers)
        .send({})
        .expect(i < 6 ? 202 : 429);
    await request(app)
      .post(inbox + '/read-all')
      .set(headers)
      .send({})
      .expect(200);
  });
  it('encrypts channel credentials, redacts responses and records bounded provider retries', async () => {
    const { workspaceId, headers } = await fixture();
    const root = '/api/v1/notification-channels';
    const secret = 'fixture-signing-secret';
    const dns = vi
      .spyOn(guard, 'validateOutboundTarget')
      .mockResolvedValue({ resolvedAddress: '93.184.216.34', family: 4 } as never);
    let channelId = '';
    try {
      const c = await request(app)
        .post(root)
        .set(headers)
        .send({
          name: 'Test webhook',
          channelType: 'webhook',
          url: 'https://example.com/private-hook',
          secret,
        })
        .expect(201);
      channelId = c.body.id;
    } finally {
      dns.mockRestore();
    }
    const channel = await ChannelModel.findById(channelId)
      .select('+encryptedConfiguration')
      .orFail();
    expect(channel.encryptedConfiguration).not.toContain(secret);
    expect(decryptSecret(channel.encryptedConfiguration!)).toContain(secret);
    const list = await request(app).get(root).set(headers).expect(200);
    expect(list.text).not.toMatch(/private-hook|encryptedConfiguration|fixture-signing/);
    const test = await request(app)
      .post(root + '/' + channelId + '/test')
      .set(headers)
      .send({})
      .expect(202);
    const deliveryId = test.body.id;
    const webhook = vi
      .fn()
      .mockRejectedValueOnce(new ProviderError('HTTP 429', true, 60000))
      .mockRejectedValueOnce(new ProviderError('HTTP 401'));
    for (const generation of [1, 2]) {
      await Delivery.updateOne(
        { _id: deliveryId },
        { $set: { generation, deliveryStatus: 'queued' } },
      );
      await processDelivery({ deliveryId, generation }, { ...providers, webhook });
      const result = await Delivery.findOne({ workspaceId, _id: deliveryId }).orFail();
      expect(result.attemptCount).toBe(generation);
      expect(result.deliveryStatus).toBe(generation === 1 ? 'retrying' : 'failed');
      if (generation === 1) expect(+result.nextRetryAt! - Date.now()).toBeGreaterThan(55000);
    }
    await request(app)
      .post('/api/v1/notification-deliveries/' + deliveryId + '/retry')
      .set(headers)
      .send({})
      .expect(409);
  });
  it('alerts on incident creation, assignment, upward severity changes and resolution', async () => {
    const { workspaceId, monitorId, headers, owner, path } = await fixture();
    const channel = await ChannelModel.create({
      workspaceId,
      createdBy: owner.userId,
      channelType: 'in_app',
      name: 'Incident channel',
    });
    for (const triggerType of ['incident_created', 'assigned', 'escalated', 'incident_resolved']) {
      await request(app)
        .post('/api/v1/alerts')
        .set(headers)
        .send({
          name: triggerType,
          triggerType,
          monitorId,
          severity: 'low',
          notificationChannelIds: [String(channel._id)],
          recipientUserIds: [owner.userId],
        })
        .expect(201);
    }
    const response = await request(app)
      .post(path)
      .set(headers)
      .send({ monitorId, title: 'Test report', severity: 'medium' })
      .expect(201);
    const url = path + '/' + response.body.incident.id;
    await request(app)
      .post(url + '/assign')
      .set(headers)
      .send({ assignedTo: owner.userId })
      .expect(200);
    await request(app).patch(url).set(headers).send({ severity: 'low' }).expect(200);
    expect(await Delivery.countDocuments()).toBe(2);
    await request(app).patch(url).set(headers).send({ severity: 'high' }).expect(200);
    await request(app)
      .post(url + '/resolve')
      .set(headers)
      .send({})
      .expect(200);
    expect(await Delivery.distinct('notice.eventType')).toEqual(
      expect.arrayContaining(['incident_created', 'assigned', 'escalated', 'incident_resolved']),
    );
  });
});
