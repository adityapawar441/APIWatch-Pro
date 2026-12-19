import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { io } from 'socket.io-client';

// Only run against a disposable, loopback stack.
export async function smoke(port) {
  const base = 'http://127.0.0.1:' + Number(port);
  const url = base + '/api/v1';
  const origin = 'http://localhost:8080';
  const headers = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'APIWatchPro',
    Origin: origin,
  };
  async function call(path, data, extra = {}) {
    const r = await fetch(url + path, {
      method: data ? 'POST' : 'GET',
      headers: { ...headers, ...extra },
      body: data ? JSON.stringify(data) : undefined,
      signal: AbortSignal.timeout(12000),
    });
    assert(r.ok, path + ' returned ' + r.status);
    return r;
  }
  async function waitFor(fn) {
    for (let i = 0; i < 80; i++) {
      if (await fn()) return;
      await delay(500);
    }
    throw Error('Timed out waiting for ' + fn.name);
  }
  await waitFor(async function readiness() {
    return (await fetch(url + '/health/ready').catch(() => null))?.ok;
  });
  assert.equal(
    (await fetch(url + '/health', { headers: { Origin: 'https://untrusted.invalid' } })).status,
    403,
  );
  const password = randomUUID() + '-A1';
  const r = await call('/auth/register', {
    name: 'Release QA',
    email: randomUUID() + '@example.com',
    password,
    confirmPassword: password,
    acceptTerms: true,
  });
  const cookie = r.headers.get('set-cookie');
  for (const flag of ['Secure', 'HttpOnly', 'SameSite=Strict']) assert(cookie?.includes(flag));
  const refreshed = await call('/auth/refresh', {}, { Cookie: cookie.split(';')[0] });
  assert(refreshed.headers.get('set-cookie')?.split(';')[0] !== cookie.split(';')[0]);
  const { accessToken } = await refreshed.json();
  headers.Authorization = 'Bearer ' + accessToken;
  const { workspace } = await (await call('/workspaces', { name: 'Release verification' })).json();
  headers['X-Workspace-Id'] = workspace.id;
  const socket = io(base, {
    transports: ['websocket'],
    auth: { token: accessToken },
    extraHeaders: { Origin: origin },
    reconnection: false,
  });
  try {
    await once(socket, 'connect', { signal: AbortSignal.timeout(8000) });
    assert(await socket.timeout(5000).emitWithAck('workspace:join', workspace.id));
    const { monitor } = await (
      await call('/monitors', {
        name: 'QA reserved domain',
        workspaceId: workspace.id,
        url: 'http://release.invalid',
        intervalSeconds: 30,
      })
    ).json();
    await waitFor(async function scheduled() {
      const { schedule } = await (await call('/monitors/' + monitor.id + '/schedule')).json();
      return schedule.queueScheduler.registered && schedule.lastScheduledAt;
    });
    await call('/monitors/' + monitor.id + '/pause', {});
    const report = await (
      await call('/reports/generate', {
        reportName: 'Release verification',
        reportType: 'performance',
        fileFormat: 'pdf',
        timezone: 'UTC',
        range: '24h',
      })
    ).json();
    await waitFor(async function generated() {
      return (await (await call('/reports/' + report.id)).json()).generationStatus === 'completed';
    });
    const download = '/reports/' + report.id + '/download';
    assert.equal((await fetch(url + download)).status, 401);
    assert.equal(
      Buffer.from(await (await call(download)).arrayBuffer())
        .subarray(0, 5)
        .toString(),
      '%PDF-',
    );
    console.log(
      'PASS production readiness, origin rejection, refresh rotation, private socket, scheduled evidence, authenticated PDF',
    );
  } finally {
    socket.disconnect();
  }
}
if (process.argv.includes('--compose')) await smoke(8080);
