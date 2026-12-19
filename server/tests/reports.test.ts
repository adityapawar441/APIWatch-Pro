import { afterAll, beforeAll, it, expect, vi } from 'vitest';
import { Types } from 'mongoose';
import request from 'supertest';
import { mkdtemp, readdir, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createApp } from '../src/app.js';
import { startTestDatabase } from './helpers/testDatabase.js';
import { Report, ReportSchedule } from '../src/models/Report.js';
import { Delivery } from '../src/models/Delivery.js';
import { MonitoringLogModel, MonitorModel, WorkspaceMemberModel } from '../src/models/index.js';
import { settings, nextRun, previous } from '../src/reports/settings.js';
import { neutral, storage } from '../src/reports/files.js';
import { runDue } from '../src/reports/service.js';
import { generate, maintenance } from '../src/workers/reportWorker.js';
import { processDelivery } from '../src/services/deliveryService.js';
import { providers, reportAttachments } from '../src/services/notificationProviders.js';
import { scheduleSchema } from '../src/types/reports.js';
const app = createApp(),
  url = '/api/v1/reports',
  schedules = '/api/v1/report-schedules';
const input = {
  reportType: 'performance',
  reportName: 'Fixture résumé',
  fileFormat: 'pdf',
  timezone: 'UTC',
  range: '24h',
};
const recurring = {
  reportType: 'performance',
  reportName: 'Weekly review',
  fileFormat: 'csv',
  timezone: 'America/New_York',
  deliveryTime: '09:00',
  frequency: 'weekly',
  dayOfWeek: 1,
};
let db: Awaited<ReturnType<typeof startTestDatabase>>,
  workspaceId: string,
  monitorId: string,
  userId: string,
  otherId: string,
  auth: Record<string, string>,
  other: Record<string, string>;
const original = settings.root;
async function register(email: string) {
  const password = 'correct horse battery staple';
  return (
    await request(app)
      .post('/api/v1/auth/register')
      .send({
        name: 'Test Operator',
        email,
        password,
        confirmPassword: password,
        acceptTerms: true,
      })
      .expect(201)
  ).body;
}
beforeAll(async () => {
  db = await startTestDatabase();
  settings.root = await mkdtemp(join(tmpdir(), 'apiwatch-report-test-'));
  const a = await register('reports@example.com'),
    b = await register('outsider@example.com');
  userId = a.user.id;
  otherId = b.user.id;
  workspaceId = (
    await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', 'Bearer ' + a.accessToken)
      .send({ name: 'Report Lab' })
  ).body.workspace.id;
  auth = { Authorization: 'Bearer ' + a.accessToken, 'x-workspace-id': workspaceId };
  other = { Authorization: 'Bearer ' + b.accessToken, 'x-workspace-id': workspaceId };
  const m = await MonitorModel.create({
    workspaceId,
    createdBy: userId,
    name: '=Résumé, Test',
    url: 'https://example.com/private?token=secret',
    intervalSeconds: 60,
  });
  monitorId = String(m._id);
  await Report.init();
});
afterAll(async () => {
  if (settings.root !== original) await rm(settings.root, { force: true, recursive: true });
  settings.root = original;
  await db?.stop();
});
async function create(fileFormat = 'pdf', extra = {}) {
  const res = await request(app)
    .post(url + '/generate')
    .set(auth)
    .send({ ...input, fileFormat, ...extra })
    .expect(202);
  expect(res.body.fileStorageKey).toBeUndefined();
  return res.body.id;
}
it('shows unavailable latency with no checks and validates dates and workspace scope', async () => {
  const p = await request(app)
    .post(url + '/preview')
    .set(auth)
    .send(input)
    .expect(200);
  expect(p.body.metrics['Mean ms']).toBeNull();
  await request(app)
    .post(url + '/preview')
    .set(other)
    .send(input)
    .expect(403);
  await request(app)
    .post(url + '/preview')
    .set(auth)
    .send({ ...input, range: 'custom', startDate: '2025-04-05', endDate: '2025-04-02' })
    .expect(400);
  await request(app)
    .post(url + '/generate')
    .set(auth)
    .send({ ...input, selectedMonitorIds: [otherId] })
    .expect(400);
  await request(app)
    .post(url + '/generate')
    .set(auth)
    .send({ ...input, reportType: 'sla' })
    .expect(400);
});
it('previews real percentiles and separates manual and infrastructure checks', async () => {
  await MonitoringLogModel.insertMany(
    [100, 200, 300, 900, 600, 888].map((responseTimeMs, i) => ({
      workspaceId,
      monitorId,
      checkedAt: new Date(Date.now() - 60000 * (7 - i)),
      responseTimeMs,
      executionId: 'fixture-' + i,
      source: i === 4 ? 'manual' : 'scheduled',
      success: i !== 3,
      isInfrastructureFailure: i === 5,
      statusCode: i === 3 ? 503 : 200,
    })),
  );
  const p = await request(app)
    .post(url + '/preview')
    .set(auth)
    .send(input)
    .expect(200);
  expect(p.body.checks).toEqual({ Scheduled: 4, Manual: 1, Infrastructure: 1 });
  expect(p.body.rows[0]).toMatchObject({
    'P50 ms': 200,
    'P95 ms': 900,
    'Uptime %': 75,
    'Average ms': 375,
  });
  for (const reportType of [
    'executive',
    'sla',
    'uptime',
    'incidents',
    'notifications',
    'anomalies',
    'logs',
  ]) {
    await request(app)
      .post(url + '/preview')
      .set(auth)
      .send({
        ...input,
        reportType,
        fileFormat: 'csv',
        filters: reportType === 'sla' ? { target: 99.9 } : {},
      })
      .expect(200);
  }
});
it('creates a paginated, readable PDF once and rejects another member and expired downloads', async () => {
  const id = await create();
  await Promise.all([generate({ id, revision: 0 }), generate({ id, revision: 0 })]);
  const doc = await Report.findById(id).select('+fileStorageKey').orFail();
  expect(doc.generationStatus).toBe('completed');
  expect(doc.attempts).toBe(1);
  const bytes = await readFile(join(settings.root, doc.fileStorageKey!));
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdf.getDocument({ data: new Uint8Array(bytes) });
  const file = await task.promise;
  expect(file.numPages).toBeGreaterThan(1);
  for (let n = 1; n <= file.numPages; n++) {
    const page = await file.getPage(n);
    const text = (await page.getTextContent()).items
      .map((i) => ('str' in i ? i.str : ''))
      .join(' ');
    expect(text).toContain('Page ' + n);
    expect(text.length).toBeGreaterThan(90);
  }
  await task.destroy();
  await request(app)
    .get(url + '/' + id + '/download')
    .set(auth)
    .expect(200);
  await WorkspaceMemberModel.create({ workspaceId, userId: otherId, role: 'developer' });
  await request(app)
    .get(url + '/' + id + '/download')
    .set(other)
    .expect(404);
  await request(app)
    .get(url + '/' + id)
    .set(other)
    .expect(404);
  await Report.updateOne({ _id: id }, { expiresAt: new Date(0) });
  await request(app)
    .get(url + '/' + id + '/download')
    .set(auth)
    .expect(410);
  await maintenance();
  expect(await readdir(settings.root)).not.toContain(doc.fileStorageKey);
});
it('streams sanitized CSV with quoted UTF-8 fields and neutralizes spreadsheet formulas', async () => {
  for (const v of [' =A1', '+123', '@SUM(A1)', '\tvalue', '-2']) expect(neutral(v)).toBe("'" + v);
  const id = await create('csv');
  await generate({ id, revision: 0 });
  const res = await request(app)
    .get(url + '/' + id + '/download')
    .set(auth)
    .expect(200);
  expect(res.text).toContain('"\'=Résumé, Test"');
  expect(res.text).toContain('375');
  expect(res.text).not.toContain('private');
  await request(app)
    .delete(url + '/' + id)
    .set(auth)
    .expect(200);
  await request(app)
    .get(url + '/' + id)
    .set(auth)
    .expect(404);
});
it('supports history pagination, idempotency keys, cancellation and retry after a storage fault', async () => {
  const requestId = crypto.randomUUID(),
    id = await create('csv', { requestId });
  expect(await create('csv', { requestId })).toBe(id);
  await request(app)
    .post(url + '/' + id + '/cancel')
    .set(auth)
    .send({})
    .expect(200);
  await generate({ id, revision: 0 });
  expect((await Report.findById(id))?.generationStatus).toBe('cancelled');
  const failed = await create('csv');
  const originalLimit = settings.bytes;
  try {
    settings.bytes = 5;
    await expect(
      storage.put(Readable.from(['long payload']), AbortSignal.timeout(2000)),
    ).rejects.toThrow();
    await generate({ id: failed, revision: 0 });
    expect((await Report.findById(failed))?.revision).toBe(1);
    expect((await readdir(settings.root)).filter((x) => x.endsWith('.part'))).toHaveLength(0);
  } finally {
    settings.bytes = originalLimit;
  }
  await generate({ id: failed, revision: 1 });
  expect((await Report.findById(failed))?.generationStatus).toBe('completed');
  const history = await request(app)
    .get(url + '?limit=1&page=2')
    .set(auth)
    .expect(200);
  expect(history.body.items).toHaveLength(1);
});
it('handles February month end and DST-aware previous weeks', () => {
  const s = scheduleSchema.parse({ ...recurring, frequency: 'monthly', dayOfMonth: 31 });
  expect(nextRun(s, new Date('2025-02-01T00:00Z')).toISOString()).toBe('2025-02-28T14:00:00.000Z');
  const p = previous(scheduleSchema.parse(recurring), new Date('2025-03-10T13:00Z'));
  expect(+p.endDate - +p.startDate).toBe(167 * 3600000);
});
it('reconciles one scheduled report, rechecks access and delivers via a mocked email provider', async () => {
  await request(app).post(schedules).set(other).send(recurring).expect(403);
  await request(app)
    .post(schedules)
    .set(auth)
    .send({ ...recurring, recipients: [monitorId] })
    .expect(400);
  const res = await request(app)
    .post(schedules)
    .set(auth)
    .send({ ...recurring, recipients: [userId] })
    .expect(201);
  const id = res.body._id;
  await request(app)
    .patch(schedules + '/' + id)
    .set(auth)
    .send({ deliveryTime: '11:00' })
    .expect(200);
  await ReportSchedule.updateOne({ _id: id }, { nextScheduledAt: new Date(Date.now() - 1000) });
  await Promise.all([runDue(), runDue()]);
  expect(await Report.countDocuments({ scheduleId: id })).toBe(1);
  const report = await Report.findOne({ scheduleId: id }).orFail();
  await generate({ id: String(report._id), revision: 0 });
  const d = await Delivery.findOneAndUpdate(
    { 'notice.reportId': String(report._id) },
    { $set: { deliveryStatus: 'queued', generation: 1 } },
  ).orFail();
  const cap = settings.attachmentBytes;
  try {
    settings.attachmentBytes = 1;
    expect(await reportAttachments(d.notice, userId)).toEqual([]);
    settings.attachmentBytes = 1048576;
    expect(await reportAttachments(d.notice, otherId)).toEqual([]);
    expect((await reportAttachments(d.notice, userId))[0].filename).toBe('APIWatch-report.csv');
  } finally {
    settings.attachmentBytes = cap;
  }
  const email = vi.fn().mockResolvedValue({ providerId: 'mock-accepted' });
  await processDelivery({ deliveryId: String(d._id), generation: 1 }, { ...providers, email });
  expect(email).toHaveBeenCalledOnce();
  expect((await Delivery.findById(d._id))?.deliveryStatus).toBe('sent');
  await request(app)
    .post(schedules + '/' + id + '/disable')
    .set(auth)
    .send({})
    .expect(200);
  await request(app)
    .delete(schedules + '/' + id)
    .set(auth)
    .expect(200);
});
it('exports over 5000 monitoring logs without a fixed row cutoff', async () => {
  await MonitoringLogModel.collection.insertMany(
    Array.from({ length: 5010 }, (_, i) => ({
      workspaceId: new Types.ObjectId(workspaceId),
      monitorId: new Types.ObjectId(monitorId),
      checkedAt: new Date(Date.now() - 3000),
      source: 'manual',
      success: true,
      responseTimeMs: i,
      executionId: 'bulk-' + i,
      isDemo: false,
      isInfrastructureFailure: false,
    })),
  );
  const id = await create('csv', { reportType: 'logs' });
  await generate({ id, revision: 0 });
  const res = await request(app)
    .get(url + '/' + id + '/download')
    .set(auth)
    .expect(200);
  expect(res.text.trim().split('\n')).toHaveLength(5017);
});
