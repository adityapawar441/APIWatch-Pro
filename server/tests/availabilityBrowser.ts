import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { MonitoringLogModel, MonitorModel } from '../src/models/index.js';
import { check, day } from '../src/services/certificates.js';
export async function availabilityBrowser(
  p: Page,
  web: string,
  api: string,
  workspaceId: string,
  token: string,
  monitor: InstanceType<typeof MonitorModel>,
) {
  p.setDefaultTimeout(30000);
  const headers = {
    Authorization: 'Bearer ' + token,
    'X-Requested-With': 'APIWatchPro',
    'x-workspace-id': workspaceId,
  };
  p.on('request', (r) => {
    if (r.url().startsWith(api) && r.headers().authorization)
      headers.Authorization = r.headers().authorization;
  });
  const post = async (path: string, data: object) => {
    const r = await p.request.post(api + path, { headers, data });
    assert(r.ok(), path + ' ' + (await r.text()));
    return r.json();
  };
  const id = String(monitor._id);
  await MonitorModel.updateOne(
    { _id: id },
    {
      url: 'https://fixture.example.org',
      scheduleEnabled: true,
      lastScheduledAt: new Date(),
      scheduledStatus: 'operational',
      intervalSeconds: 900,
    },
  );
  const m = await MonitorModel.findById(id).orFail();
  await check(m, false, async () => ({
    subject: 'fixture.example.org',
    issuer: 'Test fixture CA',
    serialNumber: '001',
    fingerprint256: 'abcd'.repeat(16),
    validFrom: new Date(Date.now() - 60 * day),
    validTo: new Date(Date.now() + 14 * day),
    hostnameValid: true,
    authorizationStatus: true,
  }));
  await MonitoringLogModel.insertMany(
    Array.from({ length: 60 }, (_, i) => ({
      monitorId: id,
      workspaceId,
      executionId: 'sample-' + i,
      intervalSeconds: 900,
      source: 'scheduled',
      success: i !== 8,
      checkedAt: new Date(Date.now() - (i * day) / 2),
      responseTimeMs: 180,
      errorType: i === 8 ? 'http_error' : 'none',
    })),
  );
  const click = (name: string) => p.getByRole('button', { name, exact: true }).first().click();
  async function shots(page: Page, name: string) {
    for (const width of [1440, 820, 390]) {
      await page.setViewportSize({ width, height: 960 });
      await page.waitForTimeout(450);
      assert(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        name + ' overflow ' + width,
      );
      await page.screenshot({
        path: '.local/screenshots/' + name + '-' + width + '.png',
        fullPage: true,
      });
    }
    await page.setViewportSize({ width: 1440, height: 960 });
  }
  await p.goto(web + '/ssl');
  await p.getByText('Details & history').waitFor();
  await shots(p, 'ssl');
  await p.getByText('Details & history').click();
  await p.getByText('Certificate history').waitFor();
  await click('Save reminders');
  await p.getByText('Reminder settings saved.').waitFor();
  await shots(p, 'certificate');
  await p.goto(web + '/status-pages');
  await click('Create Status Page');
  for (const [name, value] of Object.entries({
    name: 'System status',
    organizationName: 'Demo Lab',
    slug: 'demo-lab',
    description: 'Demonstration services and maintenance updates.',
  }))
    await p.locator('[name=' + name + ']').fill(value);
  await click('Continue');
  await p.getByLabel('Add service').selectOption(id);
  await p.getByPlaceholder('Public service name').fill('Checkout');
  await shots(p, 'editor');
  await click('Continue');
  await click('Continue');
  await click('Save & preview');
  await p.getByText('All systems operational').waitFor();
  p.on('dialog', (d) => void d.accept());
  await click('Publish');
  await p.getByRole('button', { name: 'Unpublish' }).waitFor();
  const path = '/public/status/demo-lab';
  const visitor = await p.context().browser()!.newPage();
  try {
    const privateRequests: string[] = [];
    visitor.on('request', (request) => {
      if (request.url().startsWith(api) && !request.url().startsWith(api + '/public/'))
        privateRequests.push(request.url());
    });
    await visitor.goto(web + '/status/demo-lab');
    await visitor.getByText('All systems operational').waitFor();
    const inc = await post('/incidents', {
      monitorId: id,
      title: 'Confidential incident',
      severity: 'medium',
    });
    const pages = await (await p.request.get(api + '/status-pages', { headers })).json();
    const pageId = pages.items[0].id;
    await post('/status-pages/' + pageId + '/incidents', {
      incidentId: inc.incident.id,
      title: 'Delayed confirmations',
      description: 'We are investigating intermittent delays.',
      stage: 'Investigating',
    });
    await post('/maintenance', {
      pageId,
      title: 'Database upgrade',
      publicDescription: 'Short interruptions possible.',
      expectedImpact: 'Limited availability',
      affectedMonitorIds: [id],
      timezone: 'UTC',
      startTime: new Date(Date.now() + day).toISOString(),
      endTime: new Date(Date.now() + day + 3600000).toISOString(),
      isPublic: true,
    });
    await visitor.reload();
    await visitor.getByText(/Delayed confirmations/).waitFor();
    const data = await visitor.request.get(api + path);
    assert(!/Confidential|fixture.example|workspaceId|monitorId/.test(await data.text()));
    assert.equal((await data.json()).statusPage.services[0].history.length, 30);
    await visitor.getByText('Degraded performance').waitFor();
    await visitor.getByText(/Database upgrade/).waitFor();
    await shots(visitor, 'public');
    await p
      .getByText(/Delayed confirmations/)
      .first()
      .waitFor();
    await shots(p, 'status-admin');
    await click('Unpublish');
    await p.getByRole('button', { name: 'Publish', exact: true }).waitFor();
    assert.equal((await visitor.request.get(api + path)).status(), 404);
    await visitor.reload();
    await visitor.getByText('Status page unavailable').waitFor();
    assert.deepEqual(privateRequests, []);
    console.log(
      'Verified certificate fixture, publication, anonymous data, cache invalidation and unpublication',
    );
  } finally {
    await visitor.close();
  }
}
