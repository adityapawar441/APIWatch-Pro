import { createHmac } from 'node:crypto';
import https from 'node:https';
import nodemailer from 'nodemailer';
import { env } from '../configuration/env.js';
import { config, emailConfigured } from '../configuration/notifications.js';
import { titles, type Notice, type Channel } from '../types/alerts.js';
import { normalizeAndValidateUrlSyntax, validateOutboundTarget } from '../utilities/ssrfGuard.js';
import { AppError } from '../utilities/appError.js';
import { NotificationModel } from '../models/Notification.js';
import { publish } from '../sockets/bridge.js';

export type Secrets = { url?: string; token?: string; secret?: string };
export function destination(url: string, slack: boolean) {
  const u = normalizeAndValidateUrlSyntax(url);
  if (
    u.protocol !== 'https:' ||
    u.port ||
    u.hash ||
    (slack &&
      (u.hostname !== 'hooks.slack.com' ||
        u.search ||
        !/^\/services\/[\w-]+\/[\w-]+\/[\w-]+$/.test(u.pathname)))
  )
    throw new AppError('Invalid HTTPS notification destination', 400);
  return u;
}
export function signature(secret: string, time: string, body: string) {
  return (
    'sha256=' +
    createHmac('sha256', secret)
      .update(time + '.' + body)
      .digest('hex')
  );
}
const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
export function render(n: Notice) {
  const link = new URL(
    n.reportId
      ? '/reports?report=' + n.reportId + '&workspace=' + n.workspaceId
      : n.eventType === 'certificate'
        ? '/ssl/' + n.monitorId
        : n.incidentId
          ? '/incidents/' + n.incidentId
          : n.monitorId
            ? '/monitors/' + n.monitorId
            : '/notifications',
    config.origin,
  ).href;
  const title = [titles[n.eventType], n.monitorName].filter(Boolean).join(' · ').slice(0, 160);
  const message = [
    n.incidentNumber,
    n.severity.toUpperCase(),
    n.status,
    n.timestamp,
    n.category,
    n.responseTimeMs != null ? n.responseTimeMs + ' ms' : null,
    n.failures ? n.failures + ' failures' : null,
    n.measuredPercent != null ? n.measuredPercent.toFixed(2) + '%' : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return {
    title,
    message,
    text: ['APIWatch Pro', title, message, link].join('\n'),
    html:
      '<div style="font:16px Arial;padding:24px;color:#182039"><strong style="color:#5146dc">APIWatch Pro</strong><h2>' +
      escape(title) +
      '</h2><p>' +
      escape(message) +
      '</p><a href="' +
      escape(link) +
      '">Open dashboard</a></div>',
    slack: {
      blocks: [
        {
          type: 'header',
          text: { type: 'plain_text', text: 'APIWatch Pro · ' + titles[n.eventType] },
        },
        { type: 'section', text: { type: 'plain_text', text: title + '\n' + message } },
        {
          type: 'actions',
          elements: [
            { type: 'button', text: { type: 'plain_text', text: 'Open dashboard' }, url: link },
          ],
        },
      ],
    },
  };
}
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly transient = false,
    readonly delay = 0,
  ) {
    super(message);
  }
}
export type Context = {
  notice: Notice;
  userId?: string;
  email?: string;
  ruleId?: string;
  secrets: Secrets;
};
export type Provider = (
  input: Context,
) => Promise<{ providerId?: string; notificationId?: string }>;
export const inbox: Provider = async ({ notice: n, userId, ruleId }) => {
  if (!userId) throw new ProviderError('Recipient missing');
  const { title, message } = render(n);
  const key = { workspaceId: n.workspaceId, userId, eventId: n.eventId };
  const item = await NotificationModel.findOneAndUpdate(
    key,
    {
      $setOnInsert: {
        ...key,
        monitorId: n.monitorId,
        incidentId: n.incidentId,
        anomalyId: n.anomalyId,
        alertRuleId: ruleId,
        severity: n.severity,
        title,
        message,
        type: n.eventType === 'report' ? 'system' : n.eventType,
        deliveryStatus: 'delivered',
      },
    },
    { upsert: true, new: true },
  );
  publish({ type: 'notification:created', workspaceId: n.workspaceId, userId });
  return { notificationId: String(item._id) };
};
export async function reportAttachments(notice: Notice, userId?: string) {
  if (!notice.reportId || !userId || notice.eventType !== 'report') return [];
  const { settings } = await import('../reports/settings.js');
  if (!settings.attachmentBytes) return [];
  const { Report } = await import('../models/Report.js');
  const report = await Report.findOne({
    _id: notice.reportId,
    workspaceId: notice.workspaceId,
    recipients: userId,
    generationStatus: 'completed',
    deletedAt: null,
    expiresAt: { $gt: new Date() },
    fileSize: { $gt: 0, $lte: settings.attachmentBytes },
  }).select('+fileStorageKey');
  if (!report?.fileStorageKey) return [];
  const { storage } = await import('../reports/files.js');
  const chunks: Buffer[] = [];
  let bytes = 0;
  try {
    for await (const chunk of storage.read(report.fileStorageKey)) {
      bytes += chunk.length;
      if (bytes > settings.attachmentBytes) return [];
      chunks.push(chunk);
    }
  } catch {
    return [];
  }
  return bytes === report.fileSize
    ? [{ filename: 'APIWatch-report.' + report.fileFormat, content: Buffer.concat(chunks) }]
    : [];
}
const mail: Provider = async ({ notice, email, userId }) => {
  if (!emailConfigured() || !email) throw new ProviderError('SMTP or recipient not configured');
  const transport = nodemailer.createTransport({
    host: env.smtpHost,
    port: env.smtpPort,
    secure: env.smtpSecure,
    requireTLS: true,
    auth: { user: env.smtpUser, pass: env.smtpPass },
    connectionTimeout: config.timeout,
    greetingTimeout: config.timeout,
    socketTimeout: config.timeout,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  const { title, text, html } = render(notice);
  try {
    const info = await transport.sendMail({
      attachments: await reportAttachments(notice, userId),
      from: env.emailFrom,
      to: [{ name: '', address: email }],
      subject: 'APIWatch Pro · ' + title,
      text,
      html,
    });
    if (!info.accepted.length) throw new ProviderError('Recipient rejected');
    return { providerId: info.messageId };
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    const e = error as { responseCode?: number; code?: string };
    throw new ProviderError(
      'SMTP request failed',
      e.responseCode
        ? e.responseCode >= 400 && e.responseCode < 500
        : !['EAUTH', 'EENVELOPE', 'EMESSAGE'].includes(e.code ?? ''),
    );
  } finally {
    transport.close();
  }
};
export function httpResult(code: number, retry?: string) {
  if (code >= 200 && code < 300) return;
  const delay = retry
    ? Number.isFinite(+retry)
      ? +retry * 1000
      : Date.parse(retry) - Date.now()
    : 0;
  throw new ProviderError(
    'HTTP ' + code,
    code === 429 || code === 408 || code >= 500,
    Math.max(0, delay || 0),
  );
}
function httpProvider(slack: boolean): Provider {
  return async ({ notice, secrets }) => {
    const url = destination(secrets.url ?? '', slack);
    const target = await validateOutboundTarget(url.href);
    const body = JSON.stringify(slack ? render(notice).slack : notice);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength(body)),
    };
    if (!slack && secrets.token) headers.Authorization = 'Bearer ' + secrets.token;
    if (!slack && secrets.secret) {
      const time = String(Math.floor(Date.now() / 1000));
      headers['X-APIWatch-Timestamp'] = time;
      headers['X-APIWatch-Signature'] = signature(secrets.secret, time, body);
    }
    return new Promise((resolve, reject) => {
      const req = https.request(
        url,
        {
          agent: false,
          method: 'POST',
          headers,
          signal: AbortSignal.timeout(config.timeout),
          lookup: (_, opts, cb) =>
            opts.all
              ? cb(null, [{ address: target.resolvedAddress, family: target.family }])
              : cb(null, target.resolvedAddress, target.family),
        },
        (res) => {
          let size = 0;
          res.on('error', reject);
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > 16384) res.destroy(new ProviderError('Response size exceeded'));
          });
          res.on('end', () => {
            try {
              httpResult(res.statusCode ?? 500, res.headers['retry-after']);
              resolve({});
            } catch (error) {
              reject(error);
            }
          });
        },
      );
      req.on('error', reject);
      req.end(body);
    });
  };
}
export const providers: Record<Channel, Provider> = {
  email: mail,
  slack: httpProvider(true),
  webhook: httpProvider(false),
  in_app: inbox,
};
