import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { chromium, type BrowserContext } from 'playwright-core';
import { preview, build } from 'vite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  getFreePort,
  startTestDatabase,
  startTestRedis,
  stopChildProcess,
  waitForPort,
} from './helpers/testDatabase.js';

const cleanup: Array<() => Promise<unknown>> = [];
try {
  process.env.NODE_ENV = 'test';
  if (process.argv.includes('--reports')) {
    const root = await mkdtemp(join(tmpdir(), 'apiwatch-reports-'));
    process.env.REPORT_STORAGE_PATH = root;
    cleanup.push(() => rm(root, { recursive: true, force: true }));
  }
  delete process.env.TEST_MONGODB_URI;
  const db = await startTestDatabase();
  cleanup.push(db.stop);
  const redis = await startTestRedis();
  cleanup.push(redis.stop);
  const port = await getFreePort(),
    ui = await getFreePort();
  const web = 'http://127.0.0.1:' + ui,
    api = 'http://127.0.0.1:' + port + '/api/v1';
  const env = {
    ...process.env,
    MONGODB_URI: db.uri,
    REDIS_URL: redis.url,
    PORT: String(port),
    CLIENT_URL: web,
  };
  for (const file of ['server']) {
    const child = spawn(process.execPath, ['--import', 'tsx', 'server/src/' + file + '.ts'], {
      env,
      stdio: 'inherit',
      windowsHide: true,
    });
    cleanup.push(() => stopChildProcess(child));
  }
  await waitForPort('127.0.0.1', port, 60_000);
  process.env.VITE_API_BASE_URL = api;
  const outDir = await mkdtemp(join(tmpdir(), 'apiwatch-ui-'));
  cleanup.push(() => rm(outDir, { recursive: true, force: true }));
  const config = { root: 'client', build: { outDir }, logLevel: 'error' as const };
  await build(config);
  const vite = await preview({
    ...config,
    preview: { port: ui, host: '127.0.0.1', strictPort: true },
  });
  cleanup.push(() => new Promise((resolve) => vite.httpServer.close(resolve)));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  cleanup.push(() => browser.close());
  async function post(c: BrowserContext, path: string, data: object, token?: string) {
    const r = await c.request.post(api + path, {
      data,
      headers: {
        'X-Requested-With': 'APIWatchPro',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
    });
    if (!r.ok()) throw new Error(path + ' ' + r.status() + ' ' + (await r.json()).message);
    return r.json();
  }
  const c = await browser.newContext({ viewport: { width: 1440, height: 1050 } });
  const password = 'correct horse battery staple';
  const auth = await post(c, '/auth/register', {
    name: 'Test Responder',
    email: 'owner@example.com',
    password,
    confirmPassword: password,
    acceptTerms: true,
  });
  const workspaceId = (
    await post(
      c,
      '/workspaces',
      { name: process.argv.includes('--reports') ? 'Reporting Demo Lab' : 'Incident Test Lab' },
      auth.accessToken,
    )
  ).workspace.id;
  const p = await c.newPage();
  const frames = new Set<string>();
  p.on('pageerror', (e) => console.error(e.message));
  p.on('websocket', (socket) =>
    socket.on('framereceived', (f) => {
      const event = String(f.payload).match(/(?:incident|notification|alert|report):[a-z-]+/)?.[0];
      if (event) frames.add(event);
    }),
  );
  p.setDefaultTimeout(13000);
  const { createServer } = await import('node:http');
  const fixturePort = await getFreePort();
  let status = 200;
  const fixture = createServer((_req, res) => {
    res.writeHead(status);
    res.end('fixture');
  });
  fixture.listen(fixturePort, '127.0.0.1');
  cleanup.push(() => new Promise((resolve) => fixture.close(resolve)));
  const { connectRedis, disconnectRedis } = await import('../src/configuration/redis.js');
  await connectRedis({ url: redis.url });
  cleanup.push(disconnectRedis);
  const { MonitorModel, IncidentModel } = await import('../src/models/index.js');
  const { processMonitoringJob } = await import('../src/workers/monitoringWorker.js');
  const monitor = await MonitorModel.create({
    workspaceId,
    createdBy: auth.user.id,
    name: '[TEST] Checkout API',
    url: 'http://127.0.0.1:' + fixturePort + '/health',
    intervalSeconds: 30,
    consecutiveFailureThreshold: 3,
    consecutiveRecoveryThreshold: 2,
  });
  let seq = 0;
  async function check(code: number) {
    status = code;
    const result = await processMonitoringJob(
      {
        workspaceId,
        monitorId: String(monitor._id),
        configVersion: 1,
        source: 'scheduled',
        intervalSeconds: 30,
        enqueuedAt: Date.now(),
      },
      {
        jobId: 'incident-' + ++seq,
        timestamp: Date.now(),
        execOptions: {
          allowPrivateIpsForTests: true,
          resolver: async () => [{ address: '127.0.0.1', family: 4 }],
        },
      },
    );
    assert.equal(result.outcome, 'executed');
    console.log(seq, code, result.status);
  }
  try {
    if (process.argv.includes('--availability')) {
      const { availabilityBrowser } = await import('./availabilityBrowser.js');
      await availabilityBrowser(p, web, api, workspaceId, auth.accessToken, monitor);
    } else if (process.argv.includes('--reports')) {
      const { reportBrowser } = await import('./reportBrowser.js');
      await reportBrowser(p, web, workspaceId, String(monitor._id), redis.url, frames);
    } else if (process.argv.includes('--notifications')) {
      const { startNotifications } = await import('../src/workers/notificationWorker.js');
      const { Delivery } = await import('../src/models/Delivery.js');
      const { NotificationModel, AlertRuleModel } = await import('../src/models/index.js');
      cleanup.push(await startNotifications(redis.url));
      await p.goto(web + '/alerts', { waitUntil: 'domcontentloaded', timeout: 60000 });
      const click = async (name: string) => p.getByRole('button', { name, exact: true }).click();
      const shot = async (name: string) => {
        await p.waitForTimeout(1200);
        assert(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
        await p.screenshot({ path: '.local/screenshots/alerts-' + name + '.png', fullPage: true });
      };
      await p.getByText('Live', { exact: true }).first().waitFor();
      await click('Notification Channels');
      await click('Add In-app');
      await click('Save channel');
      await click('Send test');
      async function sent(count: number) {
        for (let i = 0; i < 70; i++) {
          if ((await Delivery.countDocuments({ workspaceId, deliveryStatus: 'sent' })) === count)
            return;
          await p.waitForTimeout(200);
        }
        console.log(await Delivery.find().select('deliveryStatus lastError'));
        throw Error('Expected ' + count + ' accepted deliveries');
      }
      await sent(1);
      await click('Create Alert Rule');
      const modal = p.getByRole('dialog');
      await modal.locator('[name=name]').fill('Checkout availability');
      await modal.locator('[name=notificationChannelIds]').selectOption({ label: 'In-app' });
      await modal.locator('[name=recipientUserIds]').selectOption({ label: 'Test Responder' });
      await modal.locator('[name=notifyOnRecovery]').check();
      await click('Save rule');
      await modal.waitFor({ state: 'hidden' });
      assert.equal(await AlertRuleModel.countDocuments({ workspaceId }), 1);
      await click('Alert Rules');
      await check(200);
      await check(503);
      await check(503);
      assert.equal(await Delivery.countDocuments(), 1);
      await check(503);
      await sent(2);
      assert.equal(await IncidentModel.countDocuments({ workspaceId, status: 'open' }), 1);
      await check(503);
      assert.equal(await Delivery.countDocuments(), 2);
      await check(200);
      await check(200);
      await sent(3);
      assert.equal(await NotificationModel.countDocuments({ workspaceId }), 3);
      await p.waitForTimeout(2200);
      assert(frames.has('notification:created'));
      await shot('desktop');
      await click('Delivery History');
      await p
        .getByText(/Service recovered/)
        .filter({ visible: true })
        .first()
        .waitFor();
      await shot('history');
      await click('Notifications');
      await click('View all notifications');
      await p
        .getByText(/API unavailable.*Checkout API/)
        .filter({ visible: true })
        .first()
        .waitFor();
      await p.setViewportSize({ width: 390, height: 844 });
      await shot('mobile');
      await p.getByRole('button', { name: 'Mark read', exact: true }).first().click();
      await click('Mark all read (2)');
      await p.getByText('Mark all read (0)').waitFor();
      assert.equal(await NotificationModel.countDocuments({ workspaceId, readAt: null }), 0);
      console.log('Verified inbox, queue, outage, recovery and reads', Array.from(frames));
    } else {
      await p.goto(web + '/incidents', { waitUntil: 'domcontentloaded', timeout: 60000 });
      await p.getByText('Live', { exact: true }).first().waitFor();
      await check(200);
      await check(503);
      await check(503);
      assert.equal(await IncidentModel.countDocuments({ workspaceId }), 0);
      await check(503);
      await p.getByText('INC-0001', { exact: true }).first().waitFor();
      assert(frames.has('incident:created'));
      async function shot(name: string) {
        await p.waitForTimeout(600);
        assert(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
        await p.screenshot({
          path: '.local/screenshots/incidents-' + name + '.png',
          fullPage: true,
        });
      }
      await shot('desktop');
      await p.getByText('INC-0001', { exact: true }).first().click();
      async function action(value: string, button: string) {
        await p.getByLabel('Actions for INC-0001').selectOption(value);
        if (value === 'assign')
          await p.locator('select[name=assignedTo]').selectOption(auth.user.id);
        if (value === 'investigation')
          await p
            .locator('textarea')
            .fill('Controlled fixture returned HTTP 503. Checking recovery.');
        await p.getByRole('button', { name: button, exact: true }).click();
        await p.getByRole('dialog').waitFor({ state: 'hidden' });
        await p.waitForTimeout(500);
      }
      await action('acknowledged', 'Acknowledge');
      await action('assign', 'Assign developer');
      await action('investigating', 'Investigate');
      await action('investigation', 'Investigation notes');
      await check(200);
      assert.equal((await IncidentModel.findOne({ workspaceId }))?.status, 'investigating');
      await check(200);
      await p.getByText('Automatically resolved after confirmed recovery').waitFor();
      assert(frames.has('incident:resolved') && frames.has('incident:recovered'));
      await p.getByText('Incident updated', { exact: true }).first().waitFor({ state: 'hidden' });
      await shot('timeline');
      await p.getByRole('button', { name: 'Monitoring evidence' }).click();
      await p
        .getByText(/503 .* ms/)
        .first()
        .waitFor();
      await p.setViewportSize({ width: 390, height: 844 });
      await shot('mobile');
      await p.getByRole('link', { name: /Incidents .*INC-0001/ }).click();
      await p.getByText('1 sample').first().waitFor();
      await shot('summary');
      await p.setViewportSize({ width: 1440, height: 1050 });
      await p.getByRole('button', { name: 'Create Incident' }).click();
      const dialog = p.getByRole('dialog');
      async function submit(name: string) {
        await dialog.getByRole('button', { name, exact: true }).click();
        await dialog.waitFor({ state: 'hidden' });
      }
      await dialog.locator('select[name=monitorId]').selectOption(String(monitor._id));
      const title = '[TEST] Manual fixture report';
      await dialog.locator('input[name=title]').fill(title);
      await submit('Create Incident');
      await p.getByRole('button', { name: 'Board', exact: true }).click();
      const actions = p.getByLabel('Actions for INC-0002');
      await actions.selectOption('comments');
      await dialog.locator('textarea').fill('Review scheduled results');
      await submit('Add comment');
      await p.getByText(title, { exact: true }).click();
      await p.getByText('Review scheduled results').waitFor();
      await actions.selectOption('resolved');
      await dialog.locator('textarea[name=resolutionSummary]').fill('Fixture review complete');
      await submit('Resolve incident');
      await p.getByRole('button', { name: 'Postmortem', exact: true }).click();
      await p.getByText('Fixture review complete').waitFor();
      await actions.selectOption('closed');
      await submit('Close incident');
      await p.getByText('Closed', { exact: true }).first().waitFor();
      assert.equal(
        (await IncidentModel.findOne({ workspaceId, source: 'manual' }))?.status,
        'closed',
      );
      console.log('Verified lifecycle', Array.from(frames));
    }
  } catch (error) {
    console.log((await p.locator('body').innerText()).slice(-1400), frames);
    throw error;
  }
} finally {
  for (const close of cleanup.reverse()) await close();
}
