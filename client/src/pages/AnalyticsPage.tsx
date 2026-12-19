import { useQuery } from '@tanstack/react-query';
import { Activity, AlertTriangle, CheckCircle2, Gauge } from 'lucide-react';
import { useState } from 'react';
import { ResponseTimeChart } from '../components/charts/ResponseTimeChart';
import { StatusCodesChart } from '../components/charts/StatusCodesChart';
import { UptimeTrendChart } from '../components/charts/UptimeTrendChart';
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
import type {
  DateRangeOption,
  ResponseTimePoint,
  StatusCodeBucket,
  UptimeTrendPoint,
} from '../types/dashboard';

interface AnalyticsPayload {
  range: DateRangeOption;
  summary: {
    totalChecks: number;
    successfulChecks: number;
    failedChecks: number;
    uptimePercent: number | null;
    errorRatePercent: number | null;
    avgResponseTimeMs: number | null;
    p50ResponseTimeMs: number | null;
    p95ResponseTimeMs: number | null;
    p99ResponseTimeMs: number | null;
  };
  responseTimeSeries: ResponseTimePoint[];
  uptimeSeries: UptimeTrendPoint[];
  statusCodes: StatusCodeBucket[];
  anomalies: Array<{
    id: string;
    monitorName: string;
    type: string;
    severity: 'warning' | 'critical';
    message: string;
    detectedAt: string;
  }>;
}

export function AnalyticsPage() {
  const [range, setRange] = useState<DateRangeOption>('24h');
  const { workspaces, activeWorkspaceId } = useAppSelector((state) => state.auth);
  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeWorkspaceId) ?? workspaces[0] ?? null;

  const query = useQuery({
    queryKey: ['analytics', activeWorkspace?.id, range],
    queryFn: async () => {
      const { data } = await axiosClient.get<{ analytics: AnalyticsPayload }>(
        '/analytics/overview',
        { params: { workspaceId: activeWorkspace!.id, range } },
      );
      return data.analytics;
    },
    enabled: Boolean(activeWorkspace?.id),
  });

  const s = query.data?.summary;

  return (
    <AppLayout>
      <PageHeader
        title="Analytics"
        description="Exact latency percentiles (computed from raw samples), uptime trends, and anomaly detection."
        actions={<DateRangeSelector value={range} onChange={setRange} />}
      />

      {query.isError && (
        <ErrorState
          message={extractApiErrorMessage(query.error)}
          onRetry={() => void query.refetch()}
        />
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label="Observed Uptime"
          value={
            s?.uptimePercent !== null && s?.uptimePercent !== undefined
              ? `${s.uptimePercent.toFixed(2)}%`
              : null
          }
          loading={query.isLoading}
          tone="success"
          icon={<CheckCircle2 className="h-4 w-4" />}
          helperText={`${s?.totalChecks ?? 0} valid checks`}
          unavailableLabel="No checks recorded"
        />
        <MetricCard
          label="Avg / p50 Latency"
          value={
            s?.avgResponseTimeMs !== null && s?.avgResponseTimeMs !== undefined
              ? `${s.avgResponseTimeMs} ms`
              : null
          }
          loading={query.isLoading}
          icon={<Gauge className="h-4 w-4" />}
          helperText={
            s?.p50ResponseTimeMs !== null && s?.p50ResponseTimeMs !== undefined
              ? `p50: ${s.p50ResponseTimeMs} ms`
              : 'Exact median'
          }
          unavailableLabel="No checks recorded"
        />
        <MetricCard
          label="p95 Latency"
          value={
            s?.p95ResponseTimeMs !== null && s?.p95ResponseTimeMs !== undefined
              ? `${s.p95ResponseTimeMs} ms`
              : null
          }
          loading={query.isLoading}
          tone="warning"
          icon={<Activity className="h-4 w-4" />}
          helperText="95th percentile (raw samples)"
          unavailableLabel="No checks recorded"
        />
        <MetricCard
          label="p99 Latency"
          value={
            s?.p99ResponseTimeMs !== null && s?.p99ResponseTimeMs !== undefined
              ? `${s.p99ResponseTimeMs} ms`
              : null
          }
          loading={query.isLoading}
          tone="danger"
          icon={<AlertTriangle className="h-4 w-4" />}
          helperText="99th percentile (raw samples)"
          unavailableLabel="No checks recorded"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard
          title="Response Time Trend"
          subtitle={`Avg and p95 latency (${range})`}
          loading={query.isLoading}
        >
          <ResponseTimeChart data={query.data?.responseTimeSeries ?? []} />
        </ChartCard>
        <ChartCard
          title="Uptime Trend"
          subtitle={`Availability over time (${range})`}
          loading={query.isLoading}
        >
          <UptimeTrendChart data={query.data?.uptimeSeries ?? []} />
        </ChartCard>
        <ChartCard
          title="HTTP Status Distribution"
          subtitle={`Grouped codes (${range})`}
          loading={query.isLoading}
        >
          <StatusCodesChart data={query.data?.statusCodes ?? []} />
        </ChartCard>

        <Card padding="none" className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">Detected Anomalies</h2>
            <Badge tone={(query.data?.anomalies.length ?? 0) > 0 ? 'warning' : 'success'}>
              {query.data?.anomalies.length ?? 0} flagged
            </Badge>
          </div>
          <div className="p-5">
            {(query.data?.anomalies ?? []).length === 0 ? (
              <EmptyState
                compact
                icon={<CheckCircle2 className="h-5 w-5" />}
                title="No anomalies detected"
                description="Latency spikes (>2× baseline) and error-rate surges appear here once at least 6 checks exist per monitor."
              />
            ) : (
              <ul className="space-y-3">
                {query.data!.anomalies.map((a) => (
                  <li
                    key={a.id}
                    className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--text-primary)]">
                        {a.monitorName}
                      </span>
                      <Badge
                        tone={a.severity === 'critical' ? 'danger' : 'warning'}
                        className="capitalize"
                      >
                        {a.severity}
                      </Badge>
                    </div>
                    <p className="mt-1 text-[var(--text-secondary)]">{a.message}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      </div>
    </AppLayout>
  );
}
