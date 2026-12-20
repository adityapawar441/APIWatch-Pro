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
  for (const file of ['server', 'workers/monitoringWorker']) {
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
  const contexts = await Promise.all(
    [0, 1, 2].map(() => browser.newContext({ viewport: { width: 1440, height: 1050 } })),
  );
  const pages = [];
  const frames = [0, 0, 0];
  let token = '',
    workspaceId = '';
  for (const [i, c] of contexts.entries()) {
    const email = (i === 2 ? 'other' : 'owner') + '@example.com',
      password = 'correct horse battery staple';
    const auth =
      i === 1
        ? await post(c, '/auth/login', { email, password })
        : await post(c, '/auth/register', {
            name: 'Test Owner',
            email,
            password,
            confirmPassword: password,
            acceptTerms: true,
          });
    if (i !== 1) {
      const ws = await post(
        c,
        '/workspaces',
        { name: i === 0 ? 'Platform' : 'Operations' },
        auth.accessToken,
      );
      if (i === 0) {
        workspaceId = ws.workspace.id;
        token = auth.accessToken;
      }
    }
    const p = await c.newPage();
    pages.push(p);
    p.on('pageerror', (e) => console.error(e.message));
    p.on('websocket', (ws) =>
      ws.on('framereceived', (f) => {
        if (String(f.payload).includes('monitor:check-completed')) frames[i]++;
      }),
    );
    const refreshed = p.waitForResponse((r) => r.url().endsWith('/auth/refresh') && r.ok());
    await p.goto(web + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 60000 });
    const session = await (await refreshed).json();
    if (i === 0) token = session.accessToken;
    await p
      .getByText('Live', { exact: true })
      .first()
      .waitFor({ timeout: 30000 })
      .catch(async (e) => {
        console.log((await p.locator('body').innerText()).slice(0, 500));
        throw e;
      });
  }
  const created = await post(
    contexts[0],
    '/monitors',
    {
      name: 'Example health',
      workspaceId,
      url: 'https://example.com/',
      method: 'GET',
      intervalSeconds: 30,
      timeoutMs: 5000,
    },
    token,
  );
  const count = async (i: number) =>
    Number(
      await pages[i]
        .locator('dt')
        .filter({ hasText: 'Scheduled checks' })
        .locator('..')
        .locator('dd')
        .innerText(),
    );
  await Promise.all(
    pages.slice(0, 2).map((p) =>
      p
        .getByText(/scheduled check (passed|failed|degraded)/i)
        .first()
        .waitFor({ timeout: 55000 }),
    ),
  );
  assert(frames[0] > 0 && frames[1] > 0 && frames[2] === 0);
  assert((await count(0)) > 0 && (await count(1)) > 0 && (await count(2)) === 0);
  console.log(
    'Scheduled frames and dashboard counts',
    frames,
    await Promise.all([0, 1, 2].map(count)),
  );

  const before = await count(1);
  await contexts[1].setOffline(true);
  await pages[1]
    .getByText(/Data may be stale/)
    .first()
    .waitFor({ timeout: 10000 });
  await pages[0]
    .locator('dt')
    .filter({ hasText: 'Scheduled checks' })
    .locator('..')
    .locator('dd')
    .filter({ hasText: String(before + 1) })
    .waitFor({ timeout: 65000 });
  assert((await count(0)) > before);
  if (!process.env.ANALYTICS_ONLY)
    await pages[0].screenshot({
      path: '.local/screenshots/realtime-dashboard.png',
      fullPage: true,
    });
  await post(contexts[0], '/monitors/' + created.monitor.id + '/pause', {}, token);
  await pages[0].getByText('Monitor paused', { exact: true }).first().waitFor();
  const restored = pages[1].waitForResponse(
    (r) => r.url().includes('/monitoring/summary') && r.ok(),
  );
  await contexts[1].setOffline(false);
  await pages[1].getByText('Live', { exact: true }).first().waitFor();
  await restored;
  await pages[1].getByText('Monitor paused', { exact: true }).first().waitFor();
  console.log('After reconnect', await Promise.all([0, 1, 2].map(count)));
  assert((await count(1)) > before && frames[2] === 0);
  assert.equal(await pages[2].getByText('Example health').count(), 0);
  console.log('Recovered missed pause via REST and verified unrelated workspace isolation');
  const p = pages[0];
  await p.locator('a[href="/analytics"]').first().click();
  await p.getByRole('heading', { name: 'Performance analytics' }).waitFor();
  await p.getByRole('button', { name: /Scheduled 2/i }).waitFor();
  await p.getByLabel('Analytics monitor').selectOption(created.monitor.id);
  await p.getByRole('button', { name: 'Last 1h' }).click();
  await p.getByRole('img', { name: 'Latency over time' }).waitFor();
  await p.getByRole('button', { name: 'Percentiles', exact: true }).click();
  await p.getByRole('img', { name: 'Percentiles over time' }).waitFor();
  await p.locator('.recharts-line-dot').first().waitFor();
  await p.getByRole('button', { name: 'Latency', exact: true }).click();
  await p.getByText(/Individual check times/).waitFor();
  await p.locator('.recharts-line-dot').nth(1).waitFor();
  await p.screenshot({ path: '.local/screenshots/analytics-dashboard.png', fullPage: true });
  await p.getByRole('button', { name: /Manual 0/i }).click();
  await p.getByText('Manual checks excluded', { exact: true }).waitFor();
  await p.setViewportSize({ width: 390, height: 844 });
  await p.getByRole('button', { name: /Scheduled 2/i }).click();
  await p.getByRole('button', { name: 'Availability', exact: true }).click();
  await p.getByRole('img', { name: 'Availability over time' }).waitFor();
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  console.log('Analytics monitor, range, chart modes, source switch and mobile layout verified');
} finally {
  for (const close of cleanup.reverse()) await close();
}
