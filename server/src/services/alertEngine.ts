import { type HydratedDocument, type Types } from 'mongoose';
import {
  AlertRuleModel,
  MonitorModel,
  MonitoringLogModel,
  WorkspaceMemberModel,
  type IIncident,
  type IAlertRule,
} from '../models/index.js';
import { ChannelModel, Delivery, Gate, Preference } from '../models/Delivery.js';
import {
  preferences,
  type Preferences,
  type Notice,
  type Trigger,
  type Channel,
} from '../types/alerts.js';
import { INCIDENT_SEVERITIES, type IncidentEvent } from '../types/incidents.js';
import { inbox, render } from './notificationProviders.js';
import { latencyBaseline } from './anomalyDetector.js';
import { publish } from '../sockets/bridge.js';
type Rule = IAlertRule & { _id: Types.ObjectId };
type Destination = { _id: Types.ObjectId; name: string; channelType: Channel; version: number };
export function allowed(p: Preferences, n: Notice, c: Channel, now = new Date()) {
  if (n.eventType === 'test' || c === 'slack' || c === 'webhook') return true;
  if (n.reportId && !p.email) return false;
  if (!p[c] || INCIDENT_SEVERITIES.indexOf(n.severity) > INCIDENT_SEVERITIES.indexOf(p.minimum))
    return false;
  if (p.monitorIds.length && !p.monitorIds.includes(n.monitorId ?? '')) return false;
  if ((n.eventType === 'recovery' || n.eventType === 'incident_resolved') && !p.recovery)
    return false;
  if (
    (n.incidentId && !p.incidents) ||
    (['anomaly', 'degradation'].includes(n.eventType) && !p.anomalies)
  )
    return false;
  if (!p.quiet || (n.severity === 'critical' && p.criticalOverride)) return true;
  const t = new Intl.DateTimeFormat('en-GB', {
    timeZone: p.timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  return !(p.start < p.end ? t >= p.start && t < p.end : t >= p.start || t < p.end);
}
export async function permits(userId: string, n: Notice, c: Channel) {
  const pref = await Preference.findOne({ workspaceId: n.workspaceId, userId }).lean();
  return allowed(preferences.parse(pref?.settings ?? {}), n, c);
}
export async function recordDelivery(
  n: Notice,
  c: Destination,
  userId?: string,
  rule?: Rule,
  reason?: string,
) {
  const key = [n.workspaceId, n.eventId, c._id, userId ?? 'shared'].join('/');
  const row = await Delivery.findOneAndUpdate(
    { deduplicationKey: key },
    {
      $setOnInsert: {
        workspaceId: n.workspaceId,
        userId,
        notice: n,
        notificationChannelId: c._id,
        channelType: c.channelType,
        channelName: c.name,
        channelVersion: c.version,
        alertRuleId: rule?._id,
        ruleVersion: rule?.configurationVersion,
        title: render(n).title,
        deliveryStatus: reason ? 'suppressed' : 'pending',
        lastError: reason,
      },
    },
    { new: true, upsert: true },
  );
  publish({
    workspaceId: n.workspaceId,
    type: row.deliveryStatus === 'suppressed' ? 'alert:suppressed' : 'alert:triggered',
  });
  return row;
}
export async function dispatch(rule: Rule, n: Notice, covered = new Set<string>()) {
  const recovery = n.eventType === 'recovery' || n.eventType === 'incident_resolved';
  if (
    n.incidentId &&
    INCIDENT_SEVERITIES.indexOf(n.severity) > INCIDENT_SEVERITIES.indexOf(rule.severity)
  )
    return;
  const channels = await ChannelModel.find({
    workspaceId: n.workspaceId,
    _id: { $in: rule.notificationChannelIds },
    enabled: true,
  }).lean();
  const destinations = channels.filter(
    (c) => !c.eventTypes.length || c.eventTypes.includes(n.eventType as Trigger),
  );
  if (!destinations.length) return;
  let cooling = false;
  if (!recovery && n.eventType !== 'certificate') {
    const now = new Date();
    try {
      await Gate.findOneAndUpdate(
        {
          _id: rule._id + '/' + n.monitorId,
          $or: [{ until: { $lte: now } }, { eventId: n.eventId }],
        },
        { $set: { eventId: n.eventId, until: new Date(+now + rule.cooldownSeconds * 1000) } },
        { upsert: true },
      );
    } catch (e) {
      if (!(e instanceof Error && 'code' in e && e.code === 11000)) throw e;
      cooling = true;
    }
  }
  const members = await WorkspaceMemberModel.find({
    workspaceId: n.workspaceId,
    userId: { $in: rule.recipientUserIds },
  }).lean();
  let triggered = false;
  for (const c of destinations) {
    const personal = c.channelType === 'in_app' || c.channelType === 'email';
    for (const userId of personal ? members.map((m) => String(m.userId)) : [undefined]) {
      if (c.channelType === 'in_app' && userId) covered.add(userId);
      const reason = cooling
        ? 'Cooldown'
        : userId && !(await permits(userId, n, c.channelType))
          ? 'Personal preferences'
          : undefined;
      await recordDelivery(n, c, userId, rule, reason);
      if (!reason) triggered = true;
    }
  }
  if (triggered)
    await AlertRuleModel.updateOne(
      { _id: rule._id, configurationVersion: rule.configurationVersion },
      { $max: { lastTriggeredAt: new Date(n.timestamp) } },
    );
}
export async function onIncident(doc: HydratedDocument<IIncident>, actions: IncidentEvent[]) {
  if (doc.isDemo) return;
  const { workspaceId, monitorId } = doc;
  const monitor = await MonitorModel.findOne({
    _id: monitorId,
    workspaceId,
    isDemo: { $ne: true },
    deletedAt: null,
  }).lean();
  if (!monitor) return;
  const automatic = doc.source === 'automatic';
  const opening = actions.includes('incident:created'),
    resolved = actions.includes('incident:resolved'),
    recovered = actions.includes('incident:recovered');
  const triggers: Trigger[] = [];
  const origin = doc.incidentType === 'sustained_degradation' ? 'degradation' : 'outage';
  if (opening) {
    if (automatic) triggers.push(origin);
    triggers.push('incident_created');
  }
  if (recovered) triggers.push('recovery');
  if (resolved) triggers.push('incident_resolved');
  if (actions.includes('incident:assigned') && doc.assignedTo) triggers.push('assigned');
  if (actions.includes('incident:severity-changed')) {
    const old = doc.timeline
      .slice()
      .reverse()
      .find((t) => t.event === 'severity-changed')
      ?.message.split(' ')[0];
    if (INCIDENT_SEVERITIES.findIndex((s) => s === old) > INCIDENT_SEVERITIES.indexOf(doc.severity))
      triggers.push('escalated');
  }
  if (!triggers.length) return;
  const log = doc.lastEvidenceId
    ? await MonitoringLogModel.findOne({ _id: doc.lastEvidenceId, workspaceId, monitorId })
        .select('responseTimeMs errorType statusCode')
        .lean()
    : null;
  const n: Notice = {
    workspaceId: String(workspaceId),
    monitorId: String(monitorId),
    monitorName: monitor.name,
    incidentId: String(doc._id),
    incidentNumber: doc.incidentNumber,
    eventId: String(doc._id) + '-' + doc.__v,
    eventType: triggers[0],
    severity: doc.severity,
    status: recovered ? 'Recovered' : doc.status,
    timestamp: doc.updatedAt.toISOString(),
    responseTimeMs: log?.responseTimeMs,
    category:
      log?.errorType === 'http_error'
        ? 'HTTP ' + log.statusCode
        : log?.errorType === 'none'
          ? undefined
          : log?.errorType,
    failures: doc.failureCount,
    anomalyId: doc.triggeringAnomalyId,
  };
  const covered = new Set<string>();
  const rules = await AlertRuleModel.find({
    workspaceId,
    enabled: true,
    isDemo: { $ne: true },
    monitorId: { $in: [null, monitorId] },
    triggerType: { $exists: true },
  })
    .sort({ _id: 1 })
    .lean();
  for (const r of rules) {
    const eventType = triggers.includes(r.triggerType!)
      ? r.triggerType
      : recovered && r.notifyOnRecovery && [origin, 'incident_created'].includes(r.triggerType!)
        ? 'recovery'
        : undefined;
    if (eventType) await dispatch(r, { ...n, eventType }, covered);
    // An explicit inbox route controls the legacy automatic notification for its recipients too.
    if (
      automatic &&
      (opening || recovered) &&
      [origin, 'incident_created'].includes(r.triggerType!) &&
      (await ChannelModel.exists({
        workspaceId,
        _id: { $in: r.notificationChannelIds },
        channelType: 'in_app',
      }))
    ) {
      for (const recipient of r.recipientUserIds) covered.add(String(recipient));
    }
  }
  if (automatic && (opening || recovered)) {
    const members = await WorkspaceMemberModel.find({ workspaceId }).lean();
    for (const m of members) {
      const userId = String(m.userId);
      if (!covered.has(userId) && (await permits(userId, n, 'in_app')))
        await inbox({ notice: n, userId, secrets: {} });
    }
  }
}
type Sample = { checkedAt: Date; success: boolean; responseTimeMs: number };
export function evaluate(
  rule: Pick<Rule, 'triggerType' | 'threshold' | 'evaluationWindow' | 'consecutiveOccurrences'>,
  rows: Sample[],
  interval: number,
) {
  const count = rule.consecutiveOccurrences;
  if (rows.length < count) return null;
  let percent: number | undefined;
  for (let i = count - 1; i >= 0; i--) {
    const row = rows[i];
    if (rule.triggerType === 'latency') {
      if (!row.success || row.responseTimeMs <= rule.threshold) return null;
    } else if (rule.triggerType === 'anomaly') {
      const prior = latencyBaseline(
        rows
          .slice(i + 1, i + 25)
          .filter((x) => x.success)
          .map((x) => x.responseTimeMs),
      );
      if (!prior || !row.success || row.responseTimeMs <= prior.threshold) return null;
    } else {
      const window = rows
        .slice(i)
        .filter((x) => +row.checkedAt - +x.checkedAt < rule.evaluationWindow * 1000);
      if (window.length < Math.max(5, Math.ceil((0.8 * rule.evaluationWindow) / interval)))
        return null;
      const uptime = (100 * window.filter((x) => x.success).length) / window.length;
      percent = rule.triggerType === 'availability' ? uptime : 100 - uptime;
      if (
        rule.triggerType === 'availability' ? percent >= rule.threshold : percent <= rule.threshold
      )
        return null;
    }
  }
  return { measuredPercent: percent };
}
export async function onCheck(id: string) {
  const log = await MonitoringLogModel.findOne({
    _id: id,
    applied: true,
    source: 'scheduled',
    isInfrastructureFailure: false,
    isDemo: false,
  }).lean();
  if (!log) return;
  const { workspaceId, monitorId, configVersion } = log;
  const rules = await AlertRuleModel.find({
    workspaceId,
    monitorId: { $in: [null, monitorId] },
    enabled: true,
    isDemo: false,
    triggerType: { $in: ['anomaly', 'latency', 'error_rate', 'availability'] },
  }).lean();
  if (!rules.length) return;
  const monitor = await MonitorModel.findOne({
    _id: monitorId,
    workspaceId,
    lastScheduledLogId: id,
    isActive: true,
    configVersion,
    deletedAt: null,
    isDemo: false,
  }).lean();
  if (!monitor) return;
  const limit = Math.max(
    36,
    ...rules.map((r) => Math.ceil(r.evaluationWindow / monitor.intervalSeconds) + 12),
  );
  const rows = await MonitoringLogModel.find({
    workspaceId,
    monitorId,
    configVersion,
    applied: true,
    isInfrastructureFailure: false,
    isDemo: false,
    source: 'scheduled',
    checkedAt: { $lte: log.checkedAt },
  })
    .sort({ checkedAt: -1, _id: -1 })
    .limit(limit)
    .select('checkedAt success responseTimeMs')
    .lean();
  const gap = rows.findIndex(
    (r, i) => i > 0 && +rows[i - 1].checkedAt - +r.checkedAt > 3000 * monitor.intervalSeconds,
  );
  for (const rule of rules) {
    const match = evaluate(rule, gap < 0 ? rows : rows.slice(0, gap), monitor.intervalSeconds);
    if (!match) continue;
    await dispatch(rule, {
      workspaceId: String(workspaceId),
      monitorId: String(monitorId),
      monitorName: monitor.name,
      eventId: id + '-' + rule.triggerType,
      eventType: rule.triggerType!,
      anomalyId: rule.triggerType === 'anomaly' ? 'latency-' + id : undefined,
      timestamp: log.checkedAt.toISOString(),
      severity: rule.severity,
      status: monitor.scheduledStatus ?? monitor.status,
      responseTimeMs: log.responseTimeMs,
      category: log.errorType,
      ...match,
    });
  }
}
export async function isolate(work: () => Promise<void>) {
  try {
    await work();
  } catch {
    console.warn({ event: 'notification_evaluation_failed' });
  }
}
