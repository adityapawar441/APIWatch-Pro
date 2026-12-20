import { afterEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { createHmac } from 'node:crypto';
import https from 'node:https';
import nodemailer from 'nodemailer';
import { env } from '../src/configuration/env.js';
import { preferences, type Notice } from '../src/types/alerts.js';
import { evaluate, allowed } from '../src/services/alertEngine.js';
import {
  destination,
  providers,
  render,
  httpResult,
} from '../src/services/notificationProviders.js';
import * as guard from '../src/utilities/ssrfGuard.js';
import { payload } from '../src/services/deliveryService.js';
const notice: Notice = {
  workspaceId: '0123456789abcdef01234567',
  eventId: 'test-fixture',
  eventType: 'outage',
  status: 'down',
  severity: 'high',
  timestamp: new Date().toISOString(),
  monitorName: '<b>Test</b>',
  responseTimeMs: 42,
  category: 'HTTP 503',
};
afterEach(() => vi.restoreAllMocks());
it('requires coverage and consecutive observations for windowed rules', () => {
  const rule = {
    triggerType: 'availability' as const,
    threshold: 99,
    evaluationWindow: 300,
    consecutiveOccurrences: 2,
  };
  // Keep the eleventh sample exactly on the excluded five-minute boundary.
  const latest = Date.parse('2026-01-01T12:00:00Z');
  const rows = Array.from({ length: 12 }, (_, i) => ({
    checkedAt: new Date(latest - 30000 * i),
    responseTimeMs: i === 0 ? 900 : 100,
    success: i !== 3,
  }));
  expect(evaluate(rule, rows.slice(0, 6), 30)).toBeNull();
  expect(evaluate(rule, rows, 30)?.measuredPercent).toBe(90);
  expect(
    evaluate({ ...rule, triggerType: 'error_rate', threshold: 5 }, rows, 30)?.measuredPercent,
  ).toBe(10);
  expect(evaluate({ ...rule, triggerType: 'latency', threshold: 500 }, rows, 30)).toBeNull();
  expect(
    evaluate({ ...rule, triggerType: 'anomaly', consecutiveOccurrences: 1 }, rows, 30),
  ).toBeTruthy();
});
it('respects overnight local quiet hours, minimum severity and explicit critical overrides', () => {
  const pref = preferences.parse({ quiet: true, timezone: 'Asia/Kolkata' });
  const night = new Date('2026-01-01T18:00:00Z');
  expect(allowed(pref, notice, 'email', night)).toBe(false);
  expect(allowed(pref, { ...notice, severity: 'critical' }, 'email', night)).toBe(false);
  expect(
    allowed(
      { ...pref, criticalOverride: true },
      { ...notice, severity: 'critical' },
      'email',
      night,
    ),
  ).toBe(true);
  expect(allowed({ ...pref, quiet: false, minimum: 'critical' }, notice, 'email')).toBe(false);
  expect(allowed({ ...pref, quiet: false, in_app: false }, notice, 'in_app')).toBe(false);
});
it('accepts only identifier jobs and rejects private destinations and lookalike Slack domains', async () => {
  expect(
    payload.safeParse({ deliveryId: notice.workspaceId, generation: 1, url: 'secret' }).success,
  ).toBe(false);
  for (const url of [
    'http://example.com',
    'https://localhost',
    'https://127.0.0.1',
    'https://example.com:8443',
    'https://user:pass@example.com',
  ])
    expect(() => destination(url, false)).toThrow();
  expect(() => destination('https://hooks.slack.com.example.com/services/T/B/key', true)).toThrow();
  await expect(
    guard.validateOutboundTarget('https://example.com', {
      resolver: async () => [{ address: '127.0.0.1', family: 4 }],
    }),
  ).rejects.toThrow();
});
it('escapes HTML, uses SMTP acceptance and rejects unconfigured SMTP', async () => {
  const original = { ...env };
  const sendMail = vi.fn().mockResolvedValue({ accepted: ['user@example.com'], messageId: 'mock' });
  const mock = vi
    .spyOn(nodemailer, 'createTransport')
    .mockReturnValue({ sendMail, close: vi.fn() } as never);
  const ctx = { notice, email: 'user@example.com', secrets: {} };
  try {
    Object.assign(env, {
      smtpHost: '',
      smtpUser: 'fixture',
      smtpPass: 'fixture',
      emailFrom: 'alerts@example.com',
    });
    await expect(providers.email(ctx)).rejects.toThrow(/configured/);
    expect(mock).not.toHaveBeenCalled();
    Object.assign(env, { smtpHost: 'mail.example.com' });
    expect((await providers.email(ctx)).providerId).toBe('mock');
    expect(sendMail.mock.calls[0][0].html).toContain('&lt;b&gt;');
    expect(render(notice).text).toContain('HTTP 503');
  } finally {
    Object.assign(env, original);
  }
});
it('sends plain Slack blocks and signs the exact webhook bytes with a timestamp', async () => {
  vi.spyOn(guard, 'validateOutboundTarget').mockResolvedValue({
    resolvedAddress: '93.184.216.34',
    family: 4,
  } as never);
  const sent: { body: string; headers: Record<string, string> }[] = [];
  vi.spyOn(https, 'request').mockImplementation(((
    _url: URL,
    options: { headers: Record<string, string> },
    callback: (res: EventEmitter) => void,
  ) => {
    const req = new EventEmitter();
    return Object.assign(req, {
      end(body: string) {
        sent.push({ body, headers: options.headers });
        const res = Object.assign(new EventEmitter(), { statusCode: 200, headers: {} });
        callback(res);
        res.emit('end');
      },
    });
  }) as never);
  await providers.slack({ notice, secrets: { url: 'https://hooks.slack.com/services/T/B/test' } });
  expect(JSON.parse(sent[0].body).blocks[1].text.type).toBe('plain_text');
  const secret = 'fixture-only-key-123';
  await providers.webhook({ notice, secrets: { url: 'https://example.com/notify', secret } });
  const { headers, body } = sent[1];
  expect(JSON.parse(body)).toEqual(notice);
  expect(headers['X-APIWatch-Signature']).toBe(
    'sha256=' +
      createHmac('sha256', secret)
        .update(headers['X-APIWatch-Timestamp'] + '.' + body)
        .digest('hex'),
  );
  expect(body).not.toContain(secret);
  expect(() => httpResult(429, '60')).toThrow(/429/);
  expect(() => httpResult(401)).toThrow(/401/);
});
