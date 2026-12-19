import tls from 'node:tls';
import { isIP } from 'node:net';
import { createHash } from 'node:crypto';
import { Schema, model, type Types } from 'mongoose';
import { MonitorModel, AlertRuleModel } from '../models/index.js';
import { validateOutboundTarget } from '../utilities/ssrfGuard.js';
import { acquireDistributedLock, acquireConcurrencySlot } from '../utilities/distributedLock.js';
import { publish } from '../sockets/bridge.js';
import { dispatch } from './alertEngine.js';
import { AppError } from '../utilities/appError.js';

export const day = 86400000,
  reminders = [30, 15, 7, 3, 1, 0];
const fields = {
  issuer: String,
  subject: String,
  validFrom: Date,
  validTo: Date,
  fingerprint256: String,
  serialNumber: String,
  hostnameValid: Boolean,
  authorizationStatus: Boolean,
};
const schema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, required: true },
    monitorId: Schema.Types.ObjectId,
    hostname: { type: String, required: true },
    port: { type: Number, required: true },
    ...fields,
    certificateStatus: String,
    lastCheckedAt: Date,
    lastSuccessfulCheckAt: Date,
    nextCheckAt: Date,
    errorCategory: String,
    sanitizedErrorMessage: String,
    thresholds: { type: [Number], default: reminders },
    sent: [Number],
    history: [{ ...fields, at: Date, event: String }],
  },
  { timestamps: true },
);
schema.index({ workspaceId: 1, hostname: 1, port: 1 }, { unique: true });
schema.index({ workspaceId: 1, monitorId: 1 });
schema.index({ workspaceId: 1, certificateStatus: 1, validTo: 1 });
export const Certificate = model('SSLCertificate', schema);
export const secure = { deletedAt: null, isDemo: { $ne: true }, url: /^https:\/\//i };
type Target = { workspaceId: Types.ObjectId; _id: Types.ObjectId; url: string };
export function destination(m: Target) {
  const u = new URL(m.url);
  return {
    workspaceId: m.workspaceId,
    hostname: u.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, ''),
    port: Number(u.port || 443),
  };
}
type Evidence = {
  validFrom?: Date | null;
  validTo?: Date | null;
  hostnameValid?: boolean | null;
  authorizationStatus?: boolean | null;
  errorCategory?: string | null;
};
export function classify(c: Evidence, now = Date.now()) {
  if (c.errorCategory) return 'Check failed';
  if (!c.validFrom || !c.validTo) return 'Unknown';
  if (+c.validFrom > now) return 'Not yet valid';
  if (+c.validTo <= now) return 'Expired';
  if (!c.hostnameValid || !c.authorizationStatus) return 'Invalid';
  return +c.validTo - now <= 30 * day ? 'Expiring soon' : 'Valid';
}
export async function inspect(url: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const target = await Promise.race([
    validateOutboundTarget(url),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('DNS timeout')), 5000);
    }),
  ]).finally(() => clearTimeout(timer));
  if (target.url.protocol !== 'https:' || ![443, 8443].includes(target.port))
    throw new Error('Restricted');
  const host = target.hostname;
  const connect = (diagnostic: boolean) =>
    new Promise<ReturnType<typeof metadata>>((resolve, reject) => {
      // A diagnostic retry can recover metadata but cannot establish trust.
      const socket = tls.connect({
        host: target.resolvedAddress,
        port: target.port,
        servername: isIP(host) ? undefined : host,
        rejectUnauthorized: !diagnostic,
        checkServerIdentity: (_, peer) => tls.checkServerIdentity(host, peer),
      });
      const timer = setTimeout(() => socket.destroy(new Error('Timeout')), 8000);
      socket.once('close', () => {
        clearTimeout(timer);
        reject(new Error('Closed'));
      });
      socket.once('error', reject);
      socket.once('secureConnect', () => {
        try {
          resolve(metadata(socket.getPeerCertificate(), host, !diagnostic && socket.authorized));
        } catch (error) {
          reject(error);
        } finally {
          socket.destroy();
        }
      });
    });
  try {
    return await connect(false);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? '';
    if (
      !/^(CERT_|ERR_TLS_CERT_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT)/.test(
        code,
      )
    )
      throw error;
    return connect(true);
  }
}
export function metadata(peer: tls.PeerCertificate, host: string, authorized: boolean) {
  const validFrom = new Date(peer.valid_from),
    validTo = new Date(peer.valid_to);
  if (!peer.raw || !Number.isFinite(+validTo + +validFrom)) throw new Error('No certificate');
  return {
    validFrom,
    validTo,
    issuer: String(peer.issuer?.O || peer.issuer?.CN || '').slice(0, 200),
    subject: String(peer.subject?.CN || '').slice(0, 200),
    serialNumber: peer.serialNumber,
    fingerprint256: createHash('sha256').update(peer.raw).digest('hex'),
    hostnameValid: !tls.checkServerIdentity(host, peer),
    authorizationStatus: authorized,
  };
}
export async function check(m: Target, manual = false, probe = inspect) {
  const key = destination(m),
    workspaceId = String(m.workspaceId);
  const lock = await acquireDistributedLock(
    ['cert', workspaceId, key.hostname, key.port].join(':'),
    60000,
  );
  if (!lock) throw new AppError('Check already in progress', 409);
  try {
    const c = (await Certificate.findOne(key)) ?? new Certificate(key);
    if (!manual && c.nextCheckAt && +c.nextCheckAt > Date.now()) return;
    if (c.lastCheckedAt && Date.now() - +c.lastCheckedAt < 30000)
      throw new AppError('Please wait 30 seconds', 429);
    const release = await acquireConcurrencySlot('cert:slots:' + workspaceId, 3);
    if (!release) throw new AppError('Too many checks', 429);
    let evidence;
    try {
      evidence = await probe(m.url);
    } catch {
      c.errorCategory = 'connection';
      c.sanitizedErrorMessage = 'Destination validation or TLS handshake failed';
    } finally {
      await release();
    }
    const now = new Date();
    c.monitorId = m._id;
    c.lastCheckedAt = now;
    c.nextCheckAt = new Date(+now + day);
    let renewed = false;
    if (evidence) {
      const changed = c.fingerprint256 !== evidence.fingerprint256;
      renewed = !!(
        changed &&
        c.validTo &&
        evidence.validTo > c.validTo &&
        ['Valid', 'Expiring soon'].includes(classify(evidence))
      );
      if (changed) {
        c.history.push({
          ...evidence,
          at: now,
          event: renewed ? 'Renewed' : c.fingerprint256 ? 'Replaced' : 'First observation',
        });
        if (c.history.length > 100) c.history.shift();
        c.sent = [];
      }
      Object.assign(c, evidence, { errorCategory: null, sanitizedErrorMessage: null });
      if (evidence.authorizationStatus && evidence.hostnameValid) c.lastSuccessfulCheckAt = now;
    }
    c.certificateStatus = classify(c);
    await c.save();
    publish({ type: 'ssl:checked', workspaceId });
    if (renewed) publish({ type: 'ssl:renewed', workspaceId });
    if (!evidence || !['Expiring soon', 'Expired'].includes(c.certificateStatus)) return;
    publish({
      type: c.certificateStatus === 'Expired' ? 'ssl:expired' : 'ssl:expiring',
      workspaceId,
    });
    const passed = c.thresholds.filter((n) => +evidence.validTo - +now <= n * day);
    const threshold = Math.min(...passed);
    if (!passed.length || c.sent.includes(threshold)) return;
    const peers = await MonitorModel.find({ ...secure, workspaceId, isActive: true })
      .select('url')
      .lean();
    const ids = peers
      .filter((p) => {
        const d = destination(p);
        return d.hostname === key.hostname && d.port === key.port;
      })
      .map((p) => p._id);
    if (!ids.length) return;
    const rules = await AlertRuleModel.find({
      workspaceId,
      enabled: true,
      isDemo: { $ne: true },
      triggerType: 'certificate',
      monitorId: { $in: [null, ...ids] },
    }).lean();
    for (const rule of rules)
      await dispatch(rule, {
        workspaceId,
        monitorId: String(rule.monitorId ?? m._id),
        monitorName: key.hostname,
        eventType: 'certificate',
        eventId: String(c._id) + '-' + evidence.fingerprint256 + '-' + threshold,
        severity: threshold <= 1 ? 'critical' : 'high',
        timestamp: now.toISOString(),
        status: 'Expires ' + evidence.validTo.toISOString(),
      });
    if (rules.length)
      await Certificate.updateOne({ _id: c._id }, { $addToSet: { sent: { $each: passed } } });
  } finally {
    await lock.release();
  }
}
