import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Gauge,
  Timer,
  TrendingUp,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PerformanceChart } from '../components/charts/PerformanceChart';
import { StatusCodesChart } from '../components/charts/StatusCodesChart';
import {
  Badge,
  Card,
  ChartCard,
  DateRangeSelector,
  EmptyState,
  ErrorState,
  MetricCard,
  PageHeader,
} from '../components/ui';
import { AppLayout } from '../layouts/AppLayout';
import { axiosClient, extractApiErrorMessage } from '../services/axiosClient';
import { useAppSelector } from '../store/hooks';
import type { DateRangeOption } from '../types/dashboard';
import type { Analytics } from '../types/analytics';

const labels = {
  latency_spike: 'Latency spike',
  sustained_degradation: 'Sustained degradation',
  error_rate_surge: 'Error rate surge',
};
const ms = (value?: number | null) => (value == null ? null : value + ' ms');
const pct = (value?: number | null) => (value == null ? null : value.toFixed(2) + '%');
const delta = (value: number | null | undefined, unit: string) =>
  value == null
    ? 'No earlier comparison'
    : (value > 0 ? '+' : '') + value + unit + ' vs first half';
const duration = (seconds?: number | null) =>
  seconds == null
    ? '—'
    : seconds >= 3600
      ? (seconds / 3600).toFixed(2) + ' h'
      : seconds >= 60
        ? (seconds / 60).toFixed(1) + ' min'
        : seconds + ' s';

function RecentAnomalies({ data, manual }: { data?: Analytics; manual: boolean }) {
  const [severity, setSeverity] = useState('');
  const rows = data?.anomalies.filter((a) => !severity || severity === a.severity) ?? [];
  const ready = data?.summary.readyMonitors;
  return (
    <Card padding="none" className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle px-5 py-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <AlertTriangle className="size-4 text-amber-500" />
          Recent anomalies
        </h2>
        <select
          aria-label="Anomaly severity"
          disabled={manual}
          className="rounded-lg border border-line bg-card px-2 py-1.5 text-xs"
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
        >
          <option value="">All severities</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
      </div>
      {rows.length ? (
        <ul className="max-h-[365px] divide-y divide-line-subtle overflow-auto">
          {rows.map((a) => {
            const unit = a.type === 'error_rate_surge' ? '%' : ' ms';
            return (
              <li key={a.id} className="px-5 py-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <Link
                    to={'/monitors/' + a.monitorId}
                    className="truncate text-sm font-semibold hover:underline"
                  >
                    {a.monitorName}
                  </Link>
                  <Badge
                    tone={
                      a.severity === 'high'
                        ? 'danger'
                        : a.severity === 'medium'
                          ? 'warning'
                          : 'info'
                    }
                    className="capitalize"
                  >
                    {a.severity}
                  </Badge>
                </div>
                <p className="mt-1 font-medium">
                  {labels[a.type]} · {a.observedValue}
                  {unit}
                </p>
                <p className="mt-1 text-fg-secondary">
                  Baseline {a.baselineValue}
                  {unit} · Threshold {a.threshold}
                  {unit}
                </p>
                <p className="my-2 text-fg-secondary">{a.message}</p>
                <time className="font-mono text-fg-muted">{new Date(a.at).toLocaleString()}</time>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState
          compact
          icon={<Activity className="size-5" />}
          title={
            manual
              ? 'Manual checks excluded'
              : !data
                ? 'Waiting for analytics'
                : !ready
                  ? 'Building a baseline'
                  : severity
                    ? 'No matching anomalies'
                    : 'No anomalies detected'
          }
          description={
            manual
              ? 'Switch to scheduled checks to inspect anomalies.'
              : !ready
                ? 'Latency needs six earlier successes on the same configuration. Error rate needs eleven checks.'
                : 'Detection compares each API with its own recent checks.'
          }
        />
      )}
      {data && data.summary.anomalyCount > 50 && (
        <p className="px-5 pb-3 text-xs text-fg-secondary">Filtered from the latest 50 episodes.</p>
      )}
    </Card>
  );
}

export function AnalyticsPage() {
  const workspaceId = useAppSelector((s) => s.auth.activeWorkspaceId);
  return (
    <AppLayout>
      {workspaceId && <WorkspaceAnalytics key={workspaceId} workspaceId={workspaceId} />}
    </AppLayout>
  );
}

function WorkspaceAnalytics({ workspaceId }: { workspaceId: string }) {
  const [range, setRange] = useState<DateRangeOption>('24h');
  const [monitorId, setMonitor] = useState('');
  const [source, setSource] = useState<'manual' | 'scheduled'>('scheduled');
  const manual = source === 'manual';
  const query = useQuery({
    queryKey: ['analytics', workspaceId, range, source, monitorId],
    queryFn: async ({ signal }) => {
      const { data } = await axiosClient.get<{ analytics: Analytics }>('/analytics/overview', {
        signal,
        params: { workspaceId, range, source, monitorId: monitorId || undefined },
      });
      return data.analytics;
    },
  });
  const { data, isLoading } = query;
  const s = data?.summary;
  const stats = [
    ['Successful', s?.successfulChecks],
    ['Failed', s?.failedChecks],
    ['Timeout rate', pct(s?.timeoutRatePercent)],
    ['Minimum', ms(s?.minResponseTimeMs)],
    ['Median', ms(s?.medianResponseTimeMs)],
    ['Maximum', ms(s?.maxResponseTimeMs)],
    ['Std. deviation', ms(s?.standardDeviationMs)],
    ['P50', ms(s?.p50ResponseTimeMs)],
    ...(manual
      ? []
      : [
          ['Coverage · est.', pct(s?.monitoringCoveragePercent)],
          ['Downtime · est.', duration(s?.estimatedDowntimeSeconds)],
        ]),
  ];
  return (
    <>
      <PageHeader
        title="Performance analytics"
        description="Explore response times and reliability across your APIs."
        actions={<DateRangeSelector value={range} onChange={setRange} />}
      />
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label="Analytics monitor"
          value={monitorId}
          onChange={(e) => setMonitor(e.target.value)}
          className="max-w-full rounded-lg border border-line bg-card px-3 py-2 text-xs font-medium"
        >
          <option value="">All monitors</option>
          {!data && monitorId && <option value={monitorId}>Selected monitor</option>}
          {data?.monitors.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <div className="flex rounded-lg border border-line bg-card p-1">
          {(['scheduled', 'manual'] as const).map((key) => (
            <button
              key={key}
              aria-pressed={key === source}
              onClick={() => setSource(key)}
              className="cursor-pointer rounded-md px-3 py-1 text-xs font-medium capitalize aria-pressed:bg-accent aria-pressed:text-white"
            >
              {key}{' '}
              {s && (key === 'manual' ? s.manualChecks : s.totalScheduledChecks).toLocaleString()}
            </button>
          ))}
        </div>
        {s && (
          <span className="ml-auto text-xs text-fg-secondary">
            {s.infrastructureFailures} infrastructure failures excluded ·{' '}
            {new Date(data!.end).toLocaleTimeString()}
          </span>
        )}
      </div>
      {query.isError && (
        <ErrorState
          message={extractApiErrorMessage(query.error)}
          onRetry={() => void query.refetch()}
        />
      )}
      <section
        aria-label="Performance metrics"
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6"
      >
        <MetricCard
          label={manual ? 'Manual success' : 'Observed uptime'}
          loading={isLoading}
          icon={<CheckCircle2 className="size-4" />}
          value={pct(s?.uptimePercent)}
          tone={s?.failedChecks ? 'default' : 'success'}
          helperText={delta(s?.uptimeChangePoints, ' pp')}
        />
        <MetricCard
          label="Average latency"
          loading={isLoading}
          icon={<Gauge className="size-4" />}
          value={ms(s?.avgResponseTimeMs)}
          helperText={delta(s?.latencyChangePercent, '%')}
        />
        <MetricCard
          label="P95 latency"
          loading={isLoading}
          icon={<Timer className="size-4" />}
          value={ms(s?.p95ResponseTimeMs)}
          helperText="95th percentile"
        />
        <MetricCard
          label="P99 latency"
          loading={isLoading}
          icon={<Clock className="size-4" />}
          value={ms(s?.p99ResponseTimeMs)}
          helperText="99th percentile"
        />
        <MetricCard
          label="Error rate"
          loading={isLoading}
          icon={<TrendingUp className="size-4" />}
          value={pct(s?.errorRatePercent)}
          tone={s?.failedChecks ? 'danger' : 'default'}
          helperText={s?.failedChecks + ' of ' + s?.totalChecks + ' checks'}
        />
        <MetricCard
          label="Detected anomalies"
          loading={isLoading}
          icon={<AlertTriangle className="size-4" />}
          value={!manual && s && (s.readyMonitors || s.anomalyCount) ? s.anomalyCount : null}
          tone={s?.anomalyCount ? 'warning' : 'default'}
          helperText={
            s?.readyMonitors === 1 ? '1 monitor assessed' : s?.readyMonitors + ' monitors assessed'
          }
          unavailableLabel={manual ? 'Scheduled checks only' : 'Insufficient history'}
        />
      </section>
      <PerformanceChart data={data} manual={manual} loading={isLoading} />
      <Card padding="none">
        <dl className="grid grid-cols-2 gap-4 p-5 text-xs sm:grid-cols-4 lg:grid-cols-5">
          {stats.map(([name, value]) => (
            <div key={name}>
              <dt className="text-fg-secondary">{name}</dt>
              <dd className="mt-1 text-base font-semibold tabular-nums">{value ?? '—'}</dd>
            </div>
          ))}
        </dl>
        {!manual && (
          <p className="border-t border-line-subtle px-5 py-3 text-xs text-fg-secondary">
            Coverage uses current schedules. Downtime sums failed intervals across monitors.
            Unobserved gaps are excluded.
          </p>
        )}
      </Card>
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <RecentAnomalies data={data} manual={manual} />
        <ChartCard
          title="HTTP responses"
          subtitle="Checks with a recorded status code"
          loading={isLoading}
        >
          <StatusCodesChart data={data?.statusCodes ?? []} />
        </ChartCard>
      </div>
    </>
  );
}
