import { Certificate, classify, destination, day as dayMs } from '../services/certificates.js';
import { Maintenance } from '../models/Maintenance.js';
import { Types } from 'mongoose';
import { DateTime } from 'luxon';
import { env } from '../configuration/env.js';
import {
  MonitorModel,
  MonitoringLogModel,
  IncidentModel,
  WorkspaceModel,
  AuditLogModel,
  UserModel,
  AlertRuleModel,
  WorkspaceMemberModel,
} from '../models/index.js';
import { Delivery } from '../models/Delivery.js';
import { type DataSpec, type Spec } from '../types/reports.js';
import { AnomalyDetector, type Finding } from '../services/anomalyDetector.js';
import {
  PerformanceStats,
  comparePeriods,
  percent,
  expectedChecks,
  failedDuration,
  rounded,
} from '../services/performanceStats.js';
import { AppError } from '../utilities/appError.js';
import { settings } from './settings.js';
export type Value = string | number | null;
export type Row = Record<string, Value>;
export type Chart = { title: string; unit: string; values: { name: string; value: number }[] };
export function clean(value: string) {
  return (
    value
      // eslint-disable-next-line no-control-regex -- strip non-printing control characters from exports
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
      .replace(
        /https?:\/\/\S+|\b(?:bearer|basic)\s+\S+|(?:password|token|authorization|api[_-]?key|secret)\s*[:=]\s*\S+/gi,
        '[redacted]',
      )
  );
}
export function endpoint(url: string) {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}
const tooMany = () =>
  new AppError('Too many records. Select fewer monitors or a shorter period.', 422);
export async function monitorsFor(workspaceId: string, s: Spec) {
  const list = await MonitorModel.find({
    workspaceId,
    deletedAt: null,
    isDemo: { $ne: true },
    ...(s.selectedMonitorIds.length && { _id: { $in: s.selectedMonitorIds } }),
  })
    .select('name method url status createdAt intervalSeconds scheduleEnabled isActive')
    .sort({ _id: 1 })
    .limit(501)
    .lean();
  if (list.length > 500) throw tooMany();
  if (s.selectedMonitorIds.length && s.selectedMonitorIds.length !== list.length)
    throw new AppError('Invalid monitor selection', 400);
  return list.filter((m) => !s.filters.monitorStatus || m.status === s.filters.monitorStatus);
}
export function logQuery(s: DataSpec, ids: Types.ObjectId[]) {
  return {
    workspaceId: new Types.ObjectId(s.workspaceId),
    monitorId: { $in: ids },
    isDemo: { $ne: true },
    checkedAt: { $gte: s.startDate, $lt: s.endDate },
  };
}
export const time = (s: DataSpec, d?: Date | null) =>
  d ? DateTime.fromJSDate(d, { zone: s.timezone }).toISO() : null;
function chart(title: string, unit: string, entries: Record<string, number>): Chart {
  return { title, unit, values: Object.entries(entries).map(([name, value]) => ({ name, value })) };
}
const mean = (a: number[]) => (a.length ? rounded(a.reduce((x, y) => x + y, 0) / a.length) : null);
export async function reportData(s: DataSpec, preview = false, signal?: AbortSignal) {
  const start = +s.startDate,
    end = +s.endDate,
    t = s.reportType,
    f = s.filters;
  const workspace = await WorkspaceModel.findById(s.workspaceId).select('name').orFail();
  const monitors = await monitorsFor(s.workspaceId, s);
  const ids = monitors.map((m) => m._id);
  const byId = new Map(monitors.map((m) => [String(m._id), clean(m.name)]));
  const q = logQuery(s, ids);
  const createdAt = { $gte: s.startDate, $lt: s.endDate };
  const rows: Row[] = [],
    charts: Chart[] = [];
  const notes = [
    'Scheduled checks only for performance. Missing measurements are unavailable. Times use ' +
      s.timezone +
      '.',
  ];
  const metrics: Row = {};
  let records = 0;
  function add(row: Row) {
    records++;
    if (preview && records > 6) return;
    if (records > 5000) throw tooMany();
    rows.push(row);
  }
  const counts = await MonitoringLogModel.aggregate<{ _id: string; n: number }>([
    { $match: q },
    {
      $group: {
        _id: { $cond: ['$isInfrastructureFailure', 'internal', '$source'] },
        n: { $sum: 1 },
      },
    },
  ]).option({ maxTimeMS: 15000 });
  const count = (k: string) => counts.find((x) => x._id === k)?.n ?? 0;
  const scheduled = count('scheduled');
  const checks = {
    Scheduled: scheduled,
    Manual: count('manual'),
    Infrastructure: count('internal'),
  };
  const monitorNames = [...byId.values()];
  const result = () => ({
    workspace: clean(workspace.name),
    monitors: monitorNames,
    checks,
    metrics,
    records,
    rows,
    charts,
    notes,
  });
  if (t === 'maintenance') {
    for (const w of await Maintenance.find({
      workspaceId: s.workspaceId,
      affectedMonitorIds: { $in: ids },
      startTime: { $lt: s.endDate },
      endTime: { $gt: s.startDate },
    })
      .limit(5001)
      .lean()) {
      add({
        Window: clean(w.title),
        Start: time(s, w.startTime),
        End: time(s, w.endTime),
        State: w.status ?? null,
        Services: w.affectedMonitorIds
          .map((id) => byId.get(String(id)))
          .filter(Boolean)
          .join(', '),
      });
    }
    metrics.Windows = records;
    return result();
  }
  if (['certificates', 'renewals', 'expirations'].includes(t)) {
    notes.unshift(
      t === 'renewals'
        ? 'Historical renewal observations in the selected period.'
        : 'Current snapshot at generation. The selected period only applies to check counts.',
    );
    const hosts = monitors
      .filter((m) => /^https:/i.test(m.url))
      .map((m) => destination({ ...m, workspaceId: workspace._id }));
    const recordsByHost = hosts.length
      ? await Certificate.find({ workspaceId: s.workspaceId, $or: hosts }).lean()
      : [];
    for (const key of new Map(hosts.map((h) => [h.hostname + ':' + h.port, h])).values()) {
      const c = recordsByHost.find((row) => row.hostname === key.hostname && row.port === key.port);
      if (t === 'renewals') {
        for (const h of c?.history ?? [])
          if (h.at && +h.at >= start && +h.at < end && h.event === 'Renewed')
            add({
              Host: key.hostname + ':' + key.port,
              Observed: time(s, h.at),
              Expires: time(s, h.validTo),
              Issuer: clean(h.issuer ?? ''),
            });
      } else {
        if (
          t === 'expirations' &&
          (!c?.validTo ||
            c.errorCategory ||
            +c.validTo < Date.now() ||
            +c.validTo > Date.now() + 30 * dayMs)
        )
          continue;
        add({
          Host: key.hostname + ':' + key.port,
          Snapshot: time(s, new Date()),
          Status: classify(c ?? {}),
          Checked: time(s, c?.lastCheckedAt),
          Expires: time(s, c?.errorCategory ? null : c?.validTo),
          Issuer: clean(c?.issuer ?? ''),
        });
      }
    }
    metrics.Records = records;
    return result();
  }
  if (t === 'logs') {
    Object.assign(metrics, checks);
    records = counts.reduce((n, x) => n + x.n, 0);
    if (preview) for await (const row of logRows(s, signal, 6)) rows.push(row);
    return result();
  }
  if (t === 'notifications') {
    const match = {
      workspaceId: workspace._id,
      createdAt,
      ...((s.selectedMonitorIds.length || f.monitorStatus) && {
        'notice.monitorId': { $in: ids.map(String) },
      }),
      ...(f.channel && { channelType: f.channel }),
    };
    const groups = await Delivery.aggregate([
      { $match: match },
      {
        $group: {
          _id: { channel: '$channelType', name: '$channelName', rule: '$alertRuleId' },
          total: { $sum: 1 },
          attempts: { $sum: '$attemptCount' },
          retries: { $sum: { $max: [0, { $subtract: ['$attemptCount', 1] }] } },
          ...Object.fromEntries(
            ['sent', 'failed', 'suppressed'].map((k) => [
              k,
              { $sum: { $cond: [{ $eq: ['$deliveryStatus', k] }, 1, 0] } },
            ]),
          ),
          duration: {
            $sum: {
              $cond: [
                { $eq: ['$deliveryStatus', 'sent'] },
                { $subtract: ['$deliveredAt', '$lastAttemptAt'] },
                0,
              ],
            },
          },
        },
      },
      { $limit: 5001 },
    ]).option({ maxTimeMS: 20000 });
    if (groups.length > 5000) throw tooMany();
    const rules = await AlertRuleModel.find({
      workspaceId: s.workspaceId,
      _id: { $in: groups.map((g) => g._id.rule).filter(Boolean) },
    })
      .select('name')
      .lean();
    const distribution: Record<string, number> = {};
    let sent = 0,
      failed = 0,
      duration = 0,
      suppressed = 0,
      attempts = 0,
      retries = 0;
    for (const g of groups) {
      sent += g.sent;
      failed += g.failed;
      duration += g.duration;
      suppressed += g.suppressed;
      attempts += g.attempts;
      retries += g.retries;
      distribution[g._id.channel] = (distribution[g._id.channel] ?? 0) + g.total;
      add({
        Channel: clean(g._id.name ?? g._id.channel),
        Type: g._id.channel,
        Rule: clean(rules.find((x) => String(x._id) === String(g._id.rule))?.name ?? 'Unavailable'),
        Deliveries: g.total,
        Attempts: g.attempts,
        Accepted: g.sent,
        Failed: g.failed,
        Suppressed: g.suppressed,
        Retries: g.retries,
        'Acceptance %': percent(g.sent, g.sent + g.failed),
        'Mean ms': g.sent ? rounded(g.duration / g.sent) : null,
      });
    }
    Object.assign(metrics, {
      Attempts: attempts,
      Accepted: sent,
      Failed: failed,
      Suppressed: suppressed,
      Retries: retries,
      'Acceptance %': percent(sent, sent + failed),
      'Mean ms': sent ? rounded(duration / sent) : null,
    });
    charts.push(chart('Notification channels', 'deliveries', distribution));
    notes.splice(
      0,
      1,
      'Acceptance measures provider acceptance or inbox writes. Includes test deliveries. Open and read rates are unavailable.',
    );
    return result();
  }
  if (t === 'incidents' || t === 'executive') {
    const incidents = await IncidentModel.find({
      workspaceId: s.workspaceId,
      monitorId: { $in: ids },
      createdAt,
      isDemo: { $ne: true },
      ...(f.severity && { severity: f.severity }),
      ...(f.incidentStatus && { status: f.incidentStatus }),
    })
      .select(
        'incidentNumber title monitorId severity status detectedAt acknowledgedAt recoveredAt resolvedAt startedAt assignedTo incidentType rootCause resolutionSummary',
      )
      .sort({ createdAt: 1 })
      .limit(5001)
      .lean();
    if (incidents.length > 5000) throw tooMany();
    const members = await WorkspaceMemberModel.find({
      workspaceId: s.workspaceId,
      userId: { $in: incidents.map((i) => i.assignedTo).filter(Boolean) },
    }).lean();
    const users = await UserModel.find({ _id: { $in: members.map((m) => m.userId) } })
      .select('name')
      .lean();
    const severity: Record<string, number> = {},
      ack: number[] = [],
      recovery: number[] = [];
    let active = 0,
      resolved = 0,
      critical = 0;
    for (const i of incidents) {
      severity[i.severity] = (severity[i.severity] ?? 0) + 1;
      if (i.status === 'resolved') resolved++;
      if (!['resolved', 'closed'].includes(i.status)) {
        active++;
        if (i.severity === 'critical') critical++;
      }
      if (i.acknowledgedAt && i.detectedAt && i.acknowledgedAt >= i.detectedAt)
        ack.push(+i.acknowledgedAt - +i.detectedAt);
      if (
        i.recoveredAt &&
        i.recoveredAt >= i.startedAt &&
        ['resolved', 'closed'].includes(i.status)
      )
        recovery.push(+i.recoveredAt - +i.startedAt);
      if (t === 'incidents')
        add({
          Incident: i.incidentNumber ?? String(i._id),
          Title: clean(i.title),
          API: byId.get(String(i.monitorId))!,
          Severity: i.severity,
          Status: i.status,
          Detected: time(s, i.detectedAt),
          Acknowledged: time(s, i.acknowledgedAt),
          Recovered: time(s, i.recoveredAt),
          Resolved: time(s, i.resolvedAt),
          'Duration ms': i.resolvedAt ? +i.resolvedAt - +i.startedAt : null,
          Assigned: clean(users.find((u) => String(u._id) === String(i.assignedTo))?.name ?? ''),
          Category: i.incidentType ?? null,
          'Confirmed cause': clean(i.rootCause ?? ''),
          Resolution: clean(i.resolutionSummary ?? ''),
        });
    }
    Object.assign(metrics, {
      Incidents: incidents.length,
      Active: active,
      Resolved: resolved,
      'Active critical': critical,
      'MTTA ms': mean(ack),
      'MTTR ms': mean(recovery),
      'Incidents per day': rounded((incidents.length * 86400000) / (end - start)),
    });
    notes.push(
      'Incident cohort by creation time. Current states at generation. MTTA samples ' +
        ack.length +
        ', recovery samples ' +
        recovery.length +
        '.',
    );
    charts.push(chart('Incident severity', 'incidents', severity));
    if (t === 'incidents') return result();
  }
  if (scheduled > (preview ? 75000 : 1000000)) throw tooMany();
  const states = new Map(
    monitors.map((m) => {
      const interval = 1000 * Math.max(env.monitorMinIntervalSeconds, m.intervalSeconds);
      return [
        String(m._id),
        {
          m,
          interval,
          stats: new PerformanceStats(),
          prior: new PerformanceStats(),
          analyzer: new AnomalyDetector(interval),
          failure: null as null | { at: number; interval: number },
          downtime: 0,
          events: [] as Finding[],
          gaps: 0,
          last: 0,
        },
      ];
    }),
  );
  const overall = new PerformanceStats();
  const codes: Record<string, number> = {},
    comparison: Record<string, number> = {},
    budgets: Record<string, number> = {};
  const daily = new Map<string, PerformanceStats>();
  const lower = t === 'performance' ? start - (end - start) : start;
  const samples = MonitoringLogModel.find({
    ...q,
    source: 'scheduled',
    isInfrastructureFailure: false,
    checkedAt: { $gte: new Date(lower), $lt: s.endDate },
  })
    .select(
      'checkedAt monitorId success responseTimeMs statusCode configVersion intervalSeconds errorType',
    )
    .sort({ checkedAt: 1, _id: 1 })
    .maxTimeMS(preview ? 15000 : settings.timeout)
    .lean()
    .cursor({ batchSize: 1000 });
  let seen = 0,
    anomalyCount = 0;
  const days = new Map<number, string>();
  const day = (at: number) => {
    const hour = Math.floor(at / 60000);
    let label = days.get(hour);
    if (!label) {
      label = DateTime.fromMillis(at, { zone: s.timezone }).toFormat('yyyy-MM-dd');
      days.set(hour, label);
    }
    return label;
  };
  for await (const l of samples) {
    signal?.throwIfAborted();
    if (++seen > (preview ? 150000 : 2000000)) throw tooMany();
    const state = states.get(String(l.monitorId))!,
      at = +l.checkedAt,
      ms = l.responseTimeMs;
    if (at < start) {
      state.prior.add(ms, l.success);
      continue;
    }
    state.stats.add(ms, l.success);
    overall.add(ms, l.success);
    const date = day(at),
      bucket = daily.get(date) ?? new PerformanceStats();
    bucket.add(ms, l.success);
    daily.set(date, bucket);
    if (l.statusCode) {
      const code = Math.floor(l.statusCode / 100) + 'xx';
      codes[code] = (codes[code] ?? 0) + 1;
    }
    if (state.failure)
      state.downtime += failedDuration(state.failure.at, at, state.failure.interval);
    const interval = l.intervalSeconds ? l.intervalSeconds * 1000 : state.interval;
    state.failure = l.success ? null : { at, interval };
    if (state.last && at - state.last > interval * 1.5) state.gaps++;
    state.last = at;
    const detection = state.analyzer.observe(at, l.configVersion, ms, l.success, interval);
    anomalyCount += detection.findings.length;
    if (t === 'anomalies') {
      if (anomalyCount > 5000) throw tooMany();
      state.events.push(...detection.findings);
    }
  }
  const trend: Record<string, number> = {},
    uptime: Record<string, number> = {},
    freq: Record<string, number> = {};
  for (const [name, stats] of daily) {
    const snap = stats.snapshot();
    trend[name] = snap.avgResponseTimeMs!;
    uptime[name] = snap.uptimePercent!;
  }
  const pauses = await AuditLogModel.find({
    workspaceId: s.workspaceId,
    resourceType: 'monitor',
    resourceId: { $in: ids },
    action: { $in: ['monitor.paused', 'monitor.resumed'] },
    timestamp: { $gte: s.startDate, $lt: s.endDate },
  })
    .sort({ timestamp: 1 })
    .select('timestamp action resourceId')
    .limit(5001)
    .lean();
  if (pauses.length > 5000) throw tooMany();
  let expected = 0,
    covered = 0,
    downtime = 0;
  for (const [id, state] of states) {
    const { m, stats, interval } = state,
      name = byId.get(id)!,
      snap = stats.snapshot();
    if (state.failure)
      state.downtime += failedDuration(state.failure.at, end, state.failure.interval);
    downtime += state.downtime;
    const scheduledNow = m.isActive && m.scheduleEnabled && m.status !== 'paused';
    const planned = scheduledNow ? expectedChecks(start, end, +m.createdAt, interval) : 0;
    expected += planned;
    covered += Math.min(planned, stats.count);
    const coverage = percent(Math.min(planned, stats.count), planned);
    const audit = pauses.filter((a) => String(a.resourceId) === id);
    const pauseText = audit.map((a) => a.action.slice(8) + ' ' + time(s, a.timestamp)).join('; ');
    const base = {
      API: name,
      Checks: stats.count,
      Successful: stats.successes,
      Failed: stats.count - stats.successes,
      'Uptime %': snap.uptimePercent,
    };
    if (stats.count) comparison[name + ' · ' + id.slice(-5)] = snap.avgResponseTimeMs!;
    if (t === 'anomalies') {
      for (const a of state.events) {
        if (f.anomalyType && a.type !== f.anomalyType) continue;
        const date = day(a.at);
        freq[date] = (freq[date] ?? 0) + 1;
        add({
          API: name,
          Finding: a.type,
          Detected: time(s, new Date(a.at)),
          Unit: a.type === 'error_rate_surge' ? '%' : 'ms',
          Observed: a.observedValue,
          Baseline: a.baselineValue,
          'Std dev ms': a.deviation ?? null,
          'Z score': a.zScore ?? null,
          Threshold: a.threshold,
          Severity: a.severity,
          Evidence:
            a.type === 'error_rate_surge'
              ? 'Recent five-check failure rate crossed the prior-window threshold.'
              : 'Latency exceeded the median and MAD threshold.',
        });
      }
    } else if (t === 'performance')
      add({
        ...base,
        Method: m.method,
        Endpoint: endpoint(m.url),
        'Average ms': snap.avgResponseTimeMs,
        'Minimum ms': snap.minResponseTimeMs,
        'Maximum ms': snap.maxResponseTimeMs,
        'P50 ms': snap.p50ResponseTimeMs,
        'P95 ms': snap.p95ResponseTimeMs,
        'P99 ms': snap.p99ResponseTimeMs,
        'Std dev ms': snap.standardDeviationMs,
        'Error %': snap.errorRatePercent,
        'Prior mean ms': state.prior.snapshot().avgResponseTimeMs,
        'Change %': comparePeriods(state.prior.snapshot(), snap).latencyChangePercent,
      });
    else if (t === 'sla') {
      const allowed = ((end - start) * (100 - f.target!)) / 100;
      const actual = stats.count ? state.downtime : null;
      const consumption = actual != null && allowed ? rounded((actual * 100) / allowed) : null;
      const sufficient =
        coverage === 100 &&
        !audit.length &&
        !state.gaps &&
        stats.count > 0 &&
        +m.createdAt <= start;
      if (consumption !== null) budgets[name + ' · ' + id.slice(-5)] = consumption;
      add({
        API: name,
        'Target %': f.target!,
        'Observed %': snap.uptimePercent,
        'Duration s': (end - start) / 1000,
        'Allowed s': rounded(allowed / 1000),
        'Estimated s': actual == null ? null : rounded(actual / 1000),
        'Remaining s': actual == null ? null : rounded((allowed - actual) / 1000),
        'Consumed %': consumption,
        'Coverage %': coverage,
        Assessment: !sufficient
          ? 'Insufficient evidence'
          : (stats.successes * 100) / stats.count >= f.target!
            ? 'Observed target met'
            : 'Below target',
      });
    } else
      add({
        ...base,
        'Mean ms': snap.avgResponseTimeMs,
        'Coverage %': coverage,
        'Estimated downtime s': stats.count ? rounded(state.downtime / 1000) : null,
        'Missing checks': planned ? Math.max(0, planned - stats.count) : null,
        'Gap count': state.gaps,
        'Pause history': pauseText || null,
        'Current status': m.status,
      });
  }
  const snap = overall.snapshot();
  const kpis: Row = {
    APIs: states.size,
    Checks: overall.count,
    Successful: overall.successes,
    Failed: snap.failedChecks,
    'Uptime %': snap.uptimePercent,
    'Mean ms': snap.avgResponseTimeMs,
    'Coverage %': percent(covered, expected),
    'Estimated downtime s': overall.count ? rounded(downtime / 1000) : null,
    Anomalies: t === 'anomalies' ? records : anomalyCount,
  };
  if (f.target) kpis['Target %'] = f.target;
  if (t === 'anomalies') kpis['Findings per day'] = rounded((records * 86400000) / (end - start));
  const old = { ...metrics };
  Object.assign(metrics, kpis, old);
  if (t === 'anomalies') charts.push(chart('Anomaly frequency', 'events', freq));
  else if (t === 'sla') charts.push(chart('Estimated budget consumed', '%', budgets));
  else {
    if (t !== 'uptime')
      charts.push(
        chart('Daily mean response', 'ms', trend),
        chart('Monitor comparison', 'ms', comparison),
        chart('HTTP status families', 'checks', codes),
      );
    if (t !== 'performance') charts.push(chart('Daily observed uptime', '%', uptime));
  }
  notes.push(
    'Coverage uses current active schedules since creation. Pause transitions and gaps are available only where recorded. Failed time is capped at one interval per failure.',
  );
  if (t === 'sla' || t === 'executive')
    notes.push(
      'Availability is sampled. Budget estimates are indicative only. Contractual compliance cannot be established from these probes.',
    );
  if (!overall.count) notes.push('No eligible scheduled checks in this period.');
  else
    notes.push(
      snap.failedChecks +
        ' failed checks. P95 response time was ' +
        snap.p95ResponseTimeMs +
        ' ms across ' +
        overall.count +
        ' checks.',
    );
  return result();
}
export type Data = Awaited<ReturnType<typeof reportData>>;
export async function* logRows(s: DataSpec, signal?: AbortSignal, limit = 0) {
  const monitors = await monitorsFor(s.workspaceId, s);
  const map = new Map(monitors.map((m) => [String(m._id), m]));
  const cursor = MonitoringLogModel.find(
    logQuery(
      s,
      monitors.map((m) => m._id),
    ),
  )
    .sort({ checkedAt: 1, _id: 1 })
    .select(
      'monitorId checkedAt source success isInfrastructureFailure responseTimeMs statusCode errorType',
    )
    .limit(limit)
    .maxTimeMS(settings.timeout)
    .lean()
    .cursor({ batchSize: 500 });
  for await (const l of cursor) {
    signal?.throwIfAborted();
    const m = map.get(String(l.monitorId))!;
    yield {
      Timestamp: time(s, l.checkedAt),
      API: clean(m.name),
      Method: m.method,
      Endpoint: endpoint(m.url),
      Source: l.source,
      Infrastructure: String(l.isInfrastructureFailure),
      Success: l.isInfrastructureFailure ? null : String(l.success),
      HTTP: l.statusCode,
      'Latency ms': l.responseTimeMs,
      Category: l.errorType,
    };
  }
}
