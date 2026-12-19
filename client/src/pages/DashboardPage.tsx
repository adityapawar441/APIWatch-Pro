import { IncidentOverview } from '../components/incidents/IncidentMetrics';
import { ActivityFeed } from '../components/dashboard/ActivityFeed';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Percent,
  Plus,
  ShieldAlert,
} from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ResponseTimeChart } from '../components/charts/ResponseTimeChart';
import { StatusCodesChart } from '../components/charts/StatusCodesChart';
import { StatusDistributionChart } from '../components/charts/StatusDistributionChart';
import { UptimeTrendChart } from '../components/charts/UptimeTrendChart';
import { MonitoringEnginePanel } from '../components/dashboard/MonitoringEnginePanel';
import { RecentIncidentsPanel } from '../components/dashboard/RecentIncidentsPanel';
import { useResource, box, line } from '../services/availability';
function Availability({ ws }: { ws: string }) {
  const { data } = useResource<{
    counts: Record<string, number>;
    published: number;
    upcoming: number;
    changes: { id: string; hostname: string; change: { event: string } }[];
  }>(ws, '/ssl/summary');
  return data ? (
    <div className={box + ' text-sm'}>
      <div className={line}>
        <a href="/ssl">
          Certificates · {data.counts['Expiring soon'] ?? 0} expiring soon ·{' '}
          {data.counts.Expired ?? 0} expired
        </a>
        <a href="/status-pages">
          {data.published} published pages · {data.upcoming} upcoming windows
        </a>
      </div>
      {data.changes.map((c) => (
        <a className="mr-4 underline" key={c.id} href={'/ssl/' + c.id}>
          {c.hostname} · {c.change.event}
        </a>
      ))}
    </div>
  ) : null;
}
import { RecentMonitorsTable } from '../components/dashboard/RecentMonitorsTable';
import {
  Badge,
  Button,
  ChartCard,
  DateRangeSelector,
  ErrorState,
  MetricCard,
  PageHeader,
} from '../components/ui';
import { AppLayout } from '../layouts/AppLayout';
import { extractApiErrorMessage } from '../services/axiosClient';
import { fetchWorkspaceSummary } from '../services/dashboardService';
import { fetchMonitoringHealth, fetchMonitoringSummary } from '../services/monitoringService';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { setPreviewMode } from '../store/uiSlice';
import type { DateRangeOption, IncidentRow, MonitorRow } from '../types/dashboard';
import { hasWorkspacePermission } from '../utilities/permissions';
import { getPreviewDashboardDataset } from '../utilities/previewData';

export function DashboardPage() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const [range, setRange] = useState<DateRangeOption>('24h');

  const { workspaces, activeWorkspaceId } = useAppSelector((state) => state.auth);
  const previewMode = useAppSelector((state) => state.ui.previewMode);
  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeWorkspaceId) ?? workspaces[0] ?? null;

  const canCreateMonitor = hasWorkspacePermission(activeWorkspace, 'monitor:create');

  const summaryQuery = useQuery({
    queryKey: ['workspaceSummary', activeWorkspace?.id, range],
    queryFn: () => fetchWorkspaceSummary(activeWorkspace!.id, range),
    enabled: Boolean(activeWorkspace?.id),
  });

  const engineHealthQuery = useQuery({
    queryKey: ['monitoringHealth', activeWorkspace?.id],
    queryFn: () => fetchMonitoringHealth(activeWorkspace!.id),
    enabled: Boolean(activeWorkspace?.id),
  });

  const monitoringSummaryQuery = useQuery({
    queryKey: ['monitoringSummary', activeWorkspace?.id, range],
    queryFn: () => fetchMonitoringSummary(activeWorkspace!.id, range),
    enabled: Boolean(activeWorkspace?.id),
  });

  const scheduled = monitoringSummaryQuery.data?.scheduled;
  const series = monitoringSummaryQuery.data?.series;
  const points =
    series?.points.map((p) => ({
      ...p,
      label: new Date(p.at).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
    })) ?? [];
  const preview = previewMode ? getPreviewDashboardDataset(range) : null;
  const real = summaryQuery.data;

  const metrics = preview
    ? preview.metrics
    : (real?.metrics ?? {
        totalMonitors: 0,
        operationalMonitors: 0,
        overallUptimePercent: null,
        avgResponseTimeMs: null,
        activeIncidents: 0,
        errorRatePercent: null,
      });

  const statusDistribution = preview
    ? preview.statusDistribution
    : (real?.statusDistribution ?? {
        operational: 0,
        degraded: 0,
        down: 0,
        pending: 0,
        paused: 0,
      });

  const monitorRows: MonitorRow[] = preview ? preview.monitors : (real?.recentMonitors ?? []);

  const incidentRows: IncidentRow[] = preview ? preview.incidents : (real?.recentIncidents ?? []);

  const isLoading = !previewMode && summaryQuery.isLoading;
  const errorMessage =
    !previewMode && summaryQuery.isError
      ? extractApiErrorMessage(summaryQuery.error, 'Could not load workspace summary.')
      : null;

  const handleCreateMonitorClick = () => {
    navigate('/monitors/new');
  };

  return (
    <AppLayout>
      <PageHeader
        title="Overview"
        description={`API observability summary for ${activeWorkspace?.name ?? 'your workspace'}.`}
        badge={
          <Badge tone={previewMode ? 'warning' : 'neutral'}>
            {previewMode ? 'Preview sample data' : 'Workspace counts'}
          </Badge>
        }
        actions={
          <>
            <DateRangeSelector value={range} onChange={setRange} />
            <Button
              variant={previewMode ? 'secondary' : 'outline'}
              size="md"
              onClick={() => dispatch(setPreviewMode(!previewMode))}
              leftIcon={previewMode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            >
              {previewMode ? 'Exit preview' : 'Preview sample data'}
            </Button>
            <Button
              variant="primary"
              size="md"
              disabled={!canCreateMonitor}
              onClick={handleCreateMonitorClick}
              leftIcon={<Plus className="h-4 w-4" />}
              title={
                canCreateMonitor
                  ? 'Create an API monitor'
                  : 'Your role does not permit creating monitors'
              }
            >
              Create Monitor
            </Button>
          </>
        }
      />

      {previewMode && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-700 dark:text-amber-300"
        >
          <span>
            <strong>Preview mode active:</strong> Displaying clearly labeled synthetic sample data
            to demonstrate chart layouts. No live monitoring checks are represented.
          </span>
          <button
            type="button"
            onClick={() => dispatch(setPreviewMode(false))}
            className="font-semibold underline underline-offset-2 cursor-pointer"
          >
            Switch back to real data
          </button>
        </div>
      )}

      {errorMessage && (
        <ErrorState
          title="Failed to load workspace summary"
          message={errorMessage}
          onRetry={() => void summaryQuery.refetch()}
        />
      )}

      {/* 6 Monitor Status & Summary Cards */}
      <section
        aria-label="Workspace key metrics"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
      >
        <MetricCard
          label="Total monitors"
          value={isLoading ? null : metrics.totalMonitors}
          loading={isLoading}
          icon={<Activity className="h-4 w-4" />}
          helperText={previewMode ? 'Sample active' : 'Including paused'}
        />
        <MetricCard
          label="Operational"
          value={isLoading ? null : statusDistribution.operational}
          loading={isLoading}
          tone={statusDistribution.operational > 0 ? 'success' : 'default'}
          icon={<CheckCircle2 className="h-4 w-4" />}
          helperText={previewMode ? 'Sample healthy' : 'Currently healthy'}
        />
        <MetricCard
          label="Degraded"
          value={isLoading ? null : statusDistribution.degraded}
          loading={isLoading}
          tone={statusDistribution.degraded > 0 ? 'warning' : 'default'}
          icon={<Clock className="h-4 w-4" />}
          helperText={previewMode ? 'Sample slow' : 'Slow or failing checks'}
        />
        <MetricCard
          label="Down"
          value={isLoading ? null : statusDistribution.down}
          loading={isLoading}
          tone={statusDistribution.down > 0 ? 'danger' : 'default'}
          icon={<AlertTriangle className="h-4 w-4" />}
          helperText={previewMode ? 'Sample failing' : 'Currently unavailable'}
        />
        <MetricCard
          label="Paused"
          value={isLoading ? null : statusDistribution.paused}
          loading={isLoading}
          icon={<Percent className="h-4 w-4" />}
          helperText={previewMode ? 'Sample paused' : 'Checks suspended'}
        />
        <MetricCard
          label="Pending"
          value={isLoading ? null : statusDistribution.pending}
          loading={isLoading}
          icon={<ShieldAlert className="h-4 w-4" />}
          helperText="Awaiting first check"
        />
      </section>

      {!preview && (
        <>
          {monitoringSummaryQuery.isError && (
            <ErrorState
              title="Scheduled metrics unavailable"
              message={extractApiErrorMessage(monitoringSummaryQuery.error)}
              onRetry={() => void monitoringSummaryQuery.refetch()}
            />
          )}
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--border-subtle)] lg:grid-cols-5">
            {[
              [
                'Observed uptime',
                scheduled?.uptimePercent == null ? '—' : scheduled.uptimePercent.toFixed(2) + '%',
              ],
              [
                'Average latency',
                scheduled?.avgResponseTimeMs == null ? '—' : scheduled.avgResponseTimeMs + ' ms',
              ],
              [
                'Error rate',
                scheduled?.errorRatePercent == null
                  ? '—'
                  : scheduled.errorRatePercent.toFixed(2) + '%',
              ],
              ['Scheduled checks · ' + range, scheduled?.totalChecks ?? '—'],
              [
                'Last scheduled · ' + range,
                scheduled?.lastCheckAt ? new Date(scheduled.lastCheckAt).toLocaleString() : '—',
              ],
            ].map(([label, value]) => (
              <div key={label} className="bg-[var(--bg-card)] p-4">
                <dt className="text-xs text-[var(--text-secondary)]">{label}</dt>
                <dd className="mt-2 text-sm font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      <MonitoringEnginePanel
        data={engineHealthQuery.data}
        loading={engineHealthQuery.isLoading}
        error={
          !engineHealthQuery.data && engineHealthQuery.isError
            ? extractApiErrorMessage(engineHealthQuery.error)
            : null
        }
      />

      {/* 4 Dashboard Charts */}
      <section aria-label="Observability charts" className="grid gap-4 lg:grid-cols-2">
        <ChartCard
          title="API Response Time"
          subtitle={`Average and p95 latency trend (${range})`}
          badge={previewMode ? <Badge tone="warning">Preview</Badge> : undefined}
          loading={isLoading}
        >
          <ResponseTimeChart data={preview ? preview.responseTimeSeries : points} />
        </ChartCard>

        <ChartCard
          title={preview ? 'Uptime Trend' : 'Scheduled error rate'}
          subtitle={`Check outcomes (${range})`}
          badge={previewMode ? <Badge tone="warning">Preview</Badge> : undefined}
          loading={isLoading}
        >
          <UptimeTrendChart
            errorRate={!preview}
            data={
              preview
                ? preview.uptimeSeries
                : points.map((p) => ({ label: p.label, uptime: p.error }))
            }
          />
        </ChartCard>

        <ChartCard
          title="Monitor Status Distribution"
          subtitle="Breakdown by current operational status"
          badge={previewMode ? <Badge tone="warning">Preview</Badge> : undefined}
          loading={isLoading}
        >
          <StatusDistributionChart distribution={statusDistribution} />
        </ChartCard>

        <ChartCard
          title="HTTP Response Codes"
          subtitle={`Grouped status codes returned (${range})`}
          badge={previewMode ? <Badge tone="warning">Preview</Badge> : undefined}
          loading={isLoading}
        >
          <StatusCodesChart data={preview ? preview.statusCodes : (series?.codes ?? [])} />
        </ChartCard>
      </section>

      {!preview && (
        <ActivityFeed key={activeWorkspaceId} rows={monitoringSummaryQuery.data?.activity} />
      )}
      <section className="grid gap-4 2xl:grid-cols-12">
        <div className="min-w-0 2xl:col-span-8">
          <RecentMonitorsTable
            rows={monitorRows}
            loading={isLoading}
            error={errorMessage}
            onRetry={() => void summaryQuery.refetch()}
            previewBadge={previewMode}
          />
        </div>
        <div className="min-w-0 2xl:col-span-4">
          <RecentIncidentsPanel
            incidents={incidentRows}
            loading={isLoading}
            previewBadge={previewMode}
          />
        </div>
      </section>
      {!previewMode && activeWorkspace && <Availability ws={activeWorkspace.id} />}
      {!previewMode && activeWorkspace && <IncidentOverview workspaceId={activeWorkspace.id} />}
    </AppLayout>
  );
}
