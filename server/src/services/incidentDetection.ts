import { Types } from 'mongoose';
import {
  IncidentModel,
  MonitorModel,
  MonitoringLogModel,
  type IMonitoringLog,
  type IMonitor,
} from '../models/index.js';
import type { IncidentSeverity, IncidentType } from '../types/incidents.js';
import { append, duplicate, persist, serialize, type IncidentDoc } from './incidentService.js';
import { latencyBaseline } from './anomalyDetector.js';
import { AppError } from '../utilities/appError.js';

type Log = IMonitoringLog & { _id: Types.ObjectId };
type Context = { workspaceId: Types.ObjectId; monitorId: Types.ObjectId; monitorName: string };
const categories: Record<string, IncidentType> = {
  http_error: 'http_failure',
  timeout: 'timeout',
  dns_error: 'dns_failure',
  tls_error: 'tls_failure',
  assertion_failed: 'assertion_failure',
};
export function classifySeverity(
  importance: IMonitor['importance'],
  type: IncidentType,
  count: number,
  impact: number,
): IncidentSeverity {
  const score =
    ({ low: 0, normal: 1, high: 2, critical: 3 }[importance] ?? 1) +
    Number(count >= 5) +
    Number(['dns_failure', 'tls_failure'].includes(type) || impact >= 3) -
    Number(type === 'sustained_degradation');
  return (['low', 'medium', 'high', 'critical'] as const)[Math.min(3, Math.max(0, score))];
}
function evidence(doc: IncidentDoc, log: Log) {
  doc.lastEvidenceAt = log.checkedAt;
  doc.lastEvidenceId = log._id;
  const item = doc.timeline.at(-1)!;
  item.logId = log._id;
  item.timestamp = log.checkedAt;
  item.evidence = {
    responseTimeMs: log.responseTimeMs,
    statusCode: log.statusCode,
    classification: log.errorType,
  };
}
function key(ctx: Context, performance = false) {
  return String(ctx.monitorId) + (performance ? ':performance' : ':availability');
}
async function open(
  ctx: Context,
  type: IncidentType,
  reason: string,
  count: number,
  importance: IMonitor['importance'],
  log?: Log,
  first?: Date,
  threshold?: number,
) {
  const performance = type === 'sustained_degradation';
  const correlationKey = key(ctx, performance);
  const detectedAt = log?.checkedAt ?? new Date();
  const incident = new IncidentModel({
    workspaceId: ctx.workspaceId,
    monitorId: ctx.monitorId,
    source: 'automatic',
    incidentType: type,
    correlationKey,
    title: ctx.monitorName + (performance ? ' · Sustained degradation' : ' is down'),
    failureReason: reason,
    status: 'open',
    failureCount: count,
    startedAt: first ?? detectedAt,
    detectedAt,
    severity: classifySeverity(
      importance,
      type,
      count,
      threshold && log
        ? log.responseTimeMs / threshold
        : log?.statusCode && log.statusCode >= 500
          ? 3
          : 0,
    ),
    triggeringMonitoringLogId: log?._id,
    triggeringAnomalyId: performance && log ? 'latency-' + log._id : undefined,
    latencyThresholdMs: threshold,
  });
  append(incident, 'detected', reason, null);
  if (log) evidence(incident, log);
  try {
    await persist(incident, null, ['detected'], ['incident:created']);
  } catch (error) {
    if (duplicate(error)) return null;
    throw error;
  }

  return serialize(incident);
}
async function resolve(doc: IncidentDoc, log?: Log) {
  const previous = doc.status,
    now = log?.checkedAt ?? new Date();
  doc.recoveredAt = now;
  doc.resolvedAt = now;
  doc.status = 'resolved';
  doc.correlationKey = undefined;
  if (log && doc.triggeringMonitoringLogId && doc.incidentType !== 'sustained_degradation')
    doc.estimatedDowntimeMs = Math.max(0, now.getTime() - doc.startedAt.getTime());
  append(doc, 'recovered', 'Scheduled recovery threshold met', null, previous);
  if (log) evidence(doc, log);
  append(doc, 'resolved', 'Automatically resolved after confirmed recovery', null);
  await persist(doc, null, ['recovered', 'resolved'], ['incident:recovered', 'incident:resolved']);
}
// Internal compatibility entry points for existing trusted transition callers.
export function handleMonitorOutageTransition(ctx: Context & { failureReason: string }) {
  const code = ctx.failureReason.match(/^HTTP [1-5]\d{2}$/)?.[0];
  return open(
    ctx,
    code ? 'http_failure' : 'api_outage',
    code ?? 'Confirmed availability failure',
    1,
    'normal',
  );
}
export async function handleMonitorRecoveryTransition(ctx: Context) {
  const doc = await IncidentModel.findOne({
    workspaceId: ctx.workspaceId,
    correlationKey: key(ctx),
    source: 'automatic',
  });
  if (doc) await resolve(doc);
}

export async function evaluateScheduledIncident(logId: string) {
  const log = await MonitoringLogModel.findOne({
    _id: logId,
    source: 'scheduled',
    isInfrastructureFailure: false,
    isDemo: { $ne: true },
  })
    .select('-assertionResults -errorMessage')
    .lean();
  if (!log) return;
  const guard = {
    _id: log.monitorId,
    workspaceId: log.workspaceId,
    deletedAt: null,
    isActive: true,
    status: { $ne: 'paused' },
    isDemo: { $ne: true },
    configVersion: log.configVersion,
    lastScheduledLogId: log._id,
  };
  const monitor = await MonitorModel.findOne(guard).lean();
  if (!monitor) return;
  await MonitoringLogModel.updateOne({ _id: log._id }, { $set: { applied: true } });
  const ctx = { workspaceId: log.workspaceId, monitorId: log.monitorId, monitorName: monitor.name };
  const history = async (limit: number) =>
    MonitoringLogModel.find({
      workspaceId: log.workspaceId,
      monitorId: log.monitorId,
      source: 'scheduled',
      configVersion: log.configVersion,
      isInfrastructureFailure: false,
      isDemo: { $ne: true },
      applied: true,
      checkedAt: { $lte: log.checkedAt },
    })
      .sort({ checkedAt: -1, _id: -1 })
      .select('checkedAt success responseTimeMs intervalSeconds')
      .limit(limit)
      .lean();
  for (const performance of [false, true]) {
    const correlationKey = key(ctx, performance);
    for (let attempt = 0; attempt < 3; attempt++) {
      const doc = await IncidentModel.findOne({
        workspaceId: log.workspaceId,
        correlationKey,
        source: 'automatic',
      });
      if (doc) {
        if (
          String(doc.lastEvidenceId) === logId ||
          (doc.lastEvidenceAt && doc.lastEvidenceAt > log.checkedAt)
        )
          break;
        const passed =
          log.success &&
          (!performance ||
            log.responseTimeMs <= (doc.latencyThresholdMs ?? monitor.responseTimeThresholdMs));
        doc.recoveryCount = passed ? doc.recoveryCount + 1 : 0;
        if (!passed && (!performance || log.success)) doc.failureCount++;
        if (!(await MonitorModel.exists(guard))) return;
        try {
          if (
            passed &&
            doc.recoveryCount >= monitor.consecutiveRecoveryThreshold &&
            monitor.consecutiveSuccesses >= monitor.consecutiveRecoveryThreshold
          ) {
            await resolve(doc, log);
          } else {
            append(
              doc,
              passed ? 'recovery-check' : 'failure',
              passed
                ? 'Recovery check passed'
                : performance && !log.success
                  ? 'Availability failure interrupted performance recovery'
                  : performance
                    ? 'Latency remains elevated'
                    : 'Additional failed check',
              null,
            );
            evidence(doc, log);
            await persist(doc, null, [], ['incident:updated']);
          }
          break;
        } catch (error) {
          if (error instanceof AppError && error.statusCode === 409 && attempt < 2) continue;
          throw error;
        }
      }
      if (performance) {
        if (!monitor.performanceIncidents || !log.success) break;
        const n = monitor.anomalyThreshold ?? 4;
        const rows = await history(24 + n);
        const gap = rows.findIndex(
          (r, i) =>
            i > 0 &&
            rows[i - 1].checkedAt.getTime() - r.checkedAt.getTime() >
              3000 * (r.intervalSeconds ?? monitor.intervalSeconds),
        );
        const contiguous = gap < 0 ? rows : rows.slice(0, gap);
        const prior = latencyBaseline(
          contiguous
            .slice(n)
            .filter((r) => r.success)
            .map((r) => r.responseTimeMs),
        );
        if (
          !prior ||
          !contiguous.slice(0, n).every((r) => r.success && r.responseTimeMs > prior.threshold)
        )
          break;
        const first = contiguous[n - 1].checkedAt;
        if (
          await IncidentModel.exists({
            workspaceId: ctx.workspaceId,
            monitorId: ctx.monitorId,
            incidentType: 'sustained_degradation',
            resolvedAt: { $gte: first },
          })
        )
          break;
        if (await MonitorModel.exists(guard))
          await open(
            ctx,
            'sustained_degradation',
            n + ' consecutive checks above ' + prior.threshold + ' ms',
            n,
            monitor.importance,
            log,
            first,
            prior.threshold,
          );
      } else if (
        !log.success &&
        monitor.scheduledStatus === 'down' &&
        monitor.consecutiveFailures >= monitor.consecutiveFailureThreshold
      ) {
        const count = monitor.consecutiveFailureThreshold;
        const rows = await history(count);
        if (rows.length < count || rows.some((r) => r.success)) break;
        const first = rows.at(-1)!.checkedAt;
        if (
          await IncidentModel.exists({
            workspaceId: ctx.workspaceId,
            monitorId: ctx.monitorId,
            source: 'automatic',
            incidentType: { $ne: 'sustained_degradation' },
            resolvedAt: { $gte: first },
          })
        )
          break;
        const reason =
          log.errorType === 'http_error'
            ? 'HTTP ' + log.statusCode
            : log.errorType.replaceAll('_', ' ');
        if (await MonitorModel.exists(guard))
          await open(
            ctx,
            categories[log.errorType] ?? 'api_outage',
            count + ' consecutive failures · ' + reason,
            count,
            monitor.importance,
            log,
            first,
          );
      }
      break;
    }
  }
}
