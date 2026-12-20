import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type { Page } from 'playwright-core';
import { MonitoringLogModel, MonitorModel } from '../src/models/index.js';
import { Report, ReportSchedule } from '../src/models/Report.js';
import { Delivery } from '../src/models/Delivery.js';
import { processDelivery } from '../src/services/deliveryService.js';
import { providers } from '../src/services/notificationProviders.js';
import { startReports } from '../src/workers/reportWorker.js';
import { runDue } from '../src/reports/service.js';
import { DateTime } from 'luxon';
export async function inspectPdf() {
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdf.getDocument({
    data: new Uint8Array(await readFile('report-samples/performance.pdf')),
  });
  const file = await task.promise;
  for (let i = 1; i <= file.numPages; i++) {
    const page = await file.getPage(i);
    const viewport = page.getViewport({ scale: 1.15 });
    const surface = file.canvasFactory.create(
      Math.ceil(viewport.width),
      Math.ceil(viewport.height),
    );
    await page.render({ canvas: surface.canvas, canvasContext: surface.context, viewport }).promise;
    await writeFile('report-samples/page-' + i + '.png', surface.canvas.toBuffer('image/png'));
    file.canvasFactory.destroy(surface);
  }
  console.log('Rendered pages', file.numPages);
  await task.destroy();
}
export async function reportBrowser(
  p: Page,
  web: string,
  workspaceId: string,
  monitorId: string,
  redis: string,
  frames: Set<string>,
) {
  const stop = await startReports(redis);
  try {
    await mkdir('report-samples', { recursive: true });
    const end = DateTime.utc().startOf('day'),
      start = end.minus({ days: 3 });
    await MonitorModel.collection.updateOne(
      { _id: (await MonitorModel.findById(monitorId).orFail())._id },
      {
        $set: {
          createdAt: start.minus({ days: 5 }).toJSDate(),
          scheduleEnabled: true,
          intervalSeconds: 300,
        },
      },
    );
    const values = [100, 200, 300, 900, 110, 130, 150, 170, 200, 210, 220, 230];
    await MonitoringLogModel.insertMany(
      values.map((responseTimeMs, i) => ({
        workspaceId,
        monitorId,
        source: 'scheduled',
        responseTimeMs,
        checkedAt: start.plus({ hours: i * 6 }).toJSDate(),
        executionId: 'report-fixture-' + i,
        success: i !== 3,
        statusCode: i === 3 ? 503 : 200,
        errorType: i === 3 ? 'http_error' : 'none',
      })),
    );
    await p.goto(web + '/reports', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await p.getByText('Live', { exact: true }).first().waitFor();
    const click = async (name: string) =>
      p.getByRole('button', { name, exact: true }).first().click();
    const shot = async (name: string) => {
      await p.waitForTimeout(650);
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      await p.screenshot({ path: '.local/screenshots/reports-' + name + '.png', fullPage: true });
    };
    await p.getByRole('button', { name: /API Performance/ }).waitFor();
    await shot('dashboard');
    for (const format of ['pdf', 'csv']) {
      if (format === 'csv') await click('Generate Report');
      await p.getByRole('button', { name: /API Performance/ }).click();
      await click('Continue');
      await p.locator('[name=reportName]').fill('Demo · Checkout performance');
      await p.locator('[name=timezone]').fill('UTC');
      await p.locator('[name=selectedMonitorIds]').selectOption(monitorId);
      await p.locator('[name=range]').selectOption('custom');
      await p.locator('[name=startDate]').fill(start.toFormat("yyyy-MM-dd'T'HH:mm"));
      await p.locator('[name=endDate]').fill(end.toFormat("yyyy-MM-dd'T'HH:mm"));
      await click('Continue');
      if (format === 'csv') await click('CSV spreadsheet');
      await click('Preview');
      const expected = Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(2));
      await p.getByText(String(expected), { exact: true }).first().waitFor();
      if (format === 'pdf') await shot('preview');
      await click(format === 'pdf' ? 'Generate PDF' : 'Export CSV');
      const article = p.locator('article').filter({ hasText: format.toUpperCase() }).first();
      const download = p.waitForEvent('download');
      await article.getByRole('button', { name: 'Download' }).click();
      const name = 'report-samples/performance.' + format;
      await (await download).saveAs(name);
      if (format === 'pdf') await inspectPdf();
      else assert((await readFile(name, 'utf8')).includes(String(expected)));
    }
    await shot('history');
    await p.setViewportSize({ width: 390, height: 844 });
    await shot('mobile');
    await p.setViewportSize({ width: 1440, height: 1050 });
    await click('Scheduled Reports');
    await click('Create schedule');
    await p.getByRole('button', { name: /API Performance/ }).click();
    await click('Continue');
    await p.locator('[name=recipients]').selectOption({ label: 'Test Responder' });
    await click('Continue');
    await click('CSV spreadsheet');
    const saved = p.waitForResponse(
      (r) => r.url().includes('/report-schedules') && r.request().method() === 'POST',
    );
    await click('Save schedule');
    const response = await saved;
    assert.equal(response.status(), 201, await response.text());
    await p
      .getByText(/Previous week/)
      .first()
      .waitFor();
    const sched = await ReportSchedule.findOneAndUpdate(
      { workspaceId },
      { $set: { nextScheduledAt: new Date(Date.now() - 1000) } },
    ).orFail();
    await runDue();
    const report = await Report.findOne({ scheduleId: sched._id }).orFail();
    for (
      let i = 0;
      i < 100 && !(await Delivery.exists({ 'notice.reportId': String(report._id) }));
      i++
    )
      await p.waitForTimeout(200);
    const d = await Delivery.findOneAndUpdate(
      { 'notice.reportId': String(report._id) },
      { $set: { generation: 1, deliveryStatus: 'queued' } },
    ).orFail();
    let accepted = false;
    await processDelivery(
      { deliveryId: String(d._id), generation: 1 },
      {
        ...providers,
        email: async (input) => {
          assert.equal(input.notice.reportId, String(report._id));
          accepted = true;
          return { providerId: 'local-mock' };
        },
      },
    );
    assert(accepted);
    assert(frames.has('report:progress') && frames.has('report:completed'));
    await click('Report History');
    p.once('dialog', (dialog) => void dialog.accept());
    await p
      .locator('article')
      .filter({ hasText: 'Demo' })
      .first()
      .locator('select')
      .selectOption('delete');
    await p.waitForTimeout(1400);
    assert.equal(await Report.countDocuments({ workspaceId, deletedAt: null }), 2);
    console.log(
      'Verified custom report, files, schedule, mock mail, history, deletion and events',
      Array.from(frames),
    );
  } finally {
    await stop();
  }
}
