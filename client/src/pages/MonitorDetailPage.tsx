import { isAxiosError } from 'axios';
import { ActivityFeed } from '../components/dashboard/ActivityFeed';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, ArrowLeft, Clock, Edit3, Pause, Play, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ManualCheckResultCard } from '../components/monitors/ManualCheckResultCard';
import {
  Badge,
  Button,
  Card,
  ChartCard,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  MetricCard,
  PageHeader,
  Skeleton,
  StatusIndicator,
  useToast,
  type DataTableColumn,
} from '../components/ui';
import { AppLayout } from '../layouts/AppLayout';
import { extractApiErrorMessage } from '../services/axiosClient';
import { fetchMonitorMetrics, fetchMonitorSchedule } from '../services/monitoringService';
import {
  deleteMonitorRequest,
  getMonitorRequest,
  listMonitorLogsRequest,
  pauseMonitorRequest,
  resumeMonitorRequest,
  runManualCheckRequest,
} from '../services/monitorService';
import { useAppSelector } from '../store/hooks';
import type { ManualCheckResult, MonitorLogDTO } from '../types/monitor';
import { hasWorkspacePermission } from '../utilities/permissions';

export function MonitorDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const { workspaces, activeWorkspaceId } = useAppSelector((state) => state.auth);
  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeWorkspaceId) ?? workspaces[0] ?? null;

  const canUpdate = hasWorkspacePermission(activeWorkspace, 'monitor:update');
  const canDelete = hasWorkspacePermission(activeWorkspace, 'monitor:delete');

  const [latestManualResult, setLatestManualResult] = useState<ManualCheckResult | null>(null);
  const [windowSize, setWindowSize] = useState(20);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const monitorQuery = useQuery({
    queryKey: ['monitor', activeWorkspaceId, id],
    queryFn: () => getMonitorRequest(id!),
    enabled: Boolean(id),
  });

  const logsQuery = useQuery({
    queryKey: ['monitorLogs', activeWorkspaceId, id],
    queryFn: () => listMonitorLogsRequest(id!, 1, 100),
    enabled: Boolean(id),
  });

  const metricsQuery = useQuery({
    queryKey: ['monitorMetrics', activeWorkspaceId, id],
    queryFn: () => fetchMonitorMetrics(id!, '24h'),
    enabled: Boolean(id),
  });

  const scheduleQuery = useQuery({
    queryKey: ['monitorSchedule', activeWorkspaceId, id],
    queryFn: () => fetchMonitorSchedule(id!),
    enabled: Boolean(id),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['monitor', activeWorkspaceId, id] });
    void queryClient.invalidateQueries({ queryKey: ['monitorLogs', activeWorkspaceId, id] });
    void queryClient.invalidateQueries({ queryKey: ['monitorMetrics', activeWorkspaceId, id] });
    void queryClient.invalidateQueries({ queryKey: ['monitorSchedule', activeWorkspaceId, id] });
    void queryClient.invalidateQueries({ queryKey: ['monitors'] });
    void queryClient.invalidateQueries({ queryKey: ['workspaceSummary'] });
    void queryClient.invalidateQueries({ queryKey: ['monitoringHealth'] });
  };

  const checkMutation = useMutation({
    mutationFn: () => runManualCheckRequest(id!),
    onSuccess: (result) => {
      setLatestManualResult(result);
      invalidate();
      showToast({
        tone: result.success ? (result.degraded ? 'info' : 'success') : 'error',
        title: result.success ? 'Manual check completed' : 'Manual check failed',
        description: `Status ${result.statusCode ?? 'N/A'} · ${result.responseTimeMs} ms`,
      });
    },
    onError: (err) => {
      showToast({
        tone: 'error',
        title: 'Manual check failed',
        description: extractApiErrorMessage(err),
      });
    },
  });

  const pauseMutation = useMutation({
    mutationFn: () => pauseMonitorRequest(id!),
    onSuccess: () => {
      invalidate();
      showToast({ tone: 'info', title: 'Monitor paused' });
    },
    onError: (err) => showToast({ tone: 'error', title: extractApiErrorMessage(err) }),
  });

  const resumeMutation = useMutation({
    mutationFn: () => resumeMonitorRequest(id!),
    onSuccess: () => {
      invalidate();
      showToast({ tone: 'success', title: 'Monitor resumed' });
    },
    onError: (err) => showToast({ tone: 'error', title: extractApiErrorMessage(err) }),
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteMonitorRequest(id!),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['monitors'] });
      void queryClient.invalidateQueries({ queryKey: ['workspaceSummary'] });
      showToast({ tone: 'success', title: 'Monitor deleted' });
      navigate('/monitors', { replace: true });
    },
    onError: (err) => showToast({ tone: 'error', title: extractApiErrorMessage(err) }),
  });

  if (monitorQuery.isLoading) {
    return (
      <AppLayout>
        <div className="space-y-4">
          <Skeleton className="h-8 w-64" />
          <div className="grid gap-4 sm:grid-cols-4">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
          <Skeleton className="h-64 w-full" />
        </div>
      </AppLayout>
    );
  }

  if (
    (isAxiosError(monitorQuery.error) &&
      [403, 404].includes(monitorQuery.error.response?.status ?? 0)) ||
    !monitorQuery.data ||
    monitorQuery.data.workspaceId !== activeWorkspaceId
  ) {
    return (
      <AppLayout>
        <ErrorState
          title="Monitor unavailable"
          message={extractApiErrorMessage(monitorQuery.error, 'Monitor not found.')}
          onRetry={() => void monitorQuery.refetch()}
        />
      </AppLayout>
    );
  }

  const monitor = monitorQuery.data;
  const logs = logsQuery.data?.items ?? [];

  const chartData = [...new Map(logs.map((l) => [l.id, l])).values()]
    .sort((a, b) => Date.parse(a.checkedAt) - Date.parse(b.checkedAt))
    .slice(-windowSize)
    .map((log) => ({
      label:
        log.source +
        ' · ' +
        new Date(log.checkedAt).toLocaleString([], {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
      ms: log.responseTimeMs,
    }));

  const logColumns: DataTableColumn<MonitorLogDTO>[] = [
    {
      key: 'checkedAt',
      header: 'Timestamp',
      render: (row) => (
        <span className="whitespace-nowrap text-xs text-[var(--text-primary)]">
          {new Date(row.checkedAt).toLocaleString()}
        </span>
      ),
    },
    {
      key: 'source',
      header: 'Source',
      render: (row) => (
        <Badge tone={row.source === 'manual' ? 'info' : 'neutral'} className="capitalize">
          {row.source}
        </Badge>
      ),
    },
    {
      key: 'result',
      header: 'Result',
      render: (row) => (
        <Badge tone={!row.success ? 'danger' : row.degraded ? 'warning' : 'success'}>
          {!row.success ? 'Failed' : row.degraded ? 'Slow' : 'Passed'}
        </Badge>
      ),
    },
    {
      key: 'statusCode',
      header: 'HTTP',
      render: (row) => (
        <span className="font-mono text-xs tabular-nums">{row.statusCode ?? '—'}</span>
      ),
    },
    {
      key: 'responseTimeMs',
      header: 'Latency',
      align: 'right',
      render: (row) => <span className="text-xs tabular-nums">{row.responseTimeMs} ms</span>,
    },
    {
      key: 'error',
      header: 'Details',
      render: (row) => (
        <span className="block max-w-[260px] truncate text-xs text-[var(--text-secondary)]">
          {row.errorMessage ?? `${row.assertionResults.length} assertion(s) passed`}
        </span>
      ),
    },
  ];

  return (
    <AppLayout>
      <div>
        <Link
          to="/monitors"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to monitors</span>
        </Link>
      </div>

      <PageHeader
        title={monitor.name}
        description={monitor.url}
        badge={
          <div className="flex items-center gap-2">
            <Badge tone="info" className="font-mono">
              {monitor.method}
            </Badge>
            <StatusIndicator status={monitor.status} />
          </div>
        }
        actions={
          <>
            {canUpdate && (
              <>
                <Button
                  loading={checkMutation.isPending}
                  disabled={monitor.status === 'paused'}
                  title={
                    monitor.status === 'paused'
                      ? 'Resume this monitor before running a manual check'
                      : 'Execute a secure manual health check'
                  }
                  onClick={() => checkMutation.mutate()}
                  leftIcon={<Activity className="h-4 w-4" />}
                >
                  Run Manual Check
                </Button>
                {monitor.status === 'paused' ? (
                  <Button
                    variant="outline"
                    onClick={() => resumeMutation.mutate()}
                    loading={resumeMutation.isPending}
                    leftIcon={<Play className="h-4 w-4" />}
                  >
                    Resume
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    onClick={() => pauseMutation.mutate()}
                    loading={pauseMutation.isPending}
                    leftIcon={<Pause className="h-4 w-4" />}
                  >
                    Pause
                  </Button>
                )}
                <Button
                  variant="outline"
                  onClick={() => navigate(`/monitors/${monitor.id}/edit`)}
                  leftIcon={<Edit3 className="h-4 w-4" />}
                >
                  Edit
                </Button>
              </>
            )}
            {canDelete && (
              <Button
                variant="danger"
                onClick={() => setConfirmDeleteOpen(true)}
                leftIcon={<Trash2 className="h-4 w-4" />}
              >
                Delete
              </Button>
            )}
          </>
        }
      />

      {latestManualResult?.monitorId === monitor.id && (
        <ManualCheckResultCard result={latestManualResult} />
      )}

      {monitor.lastErrorMessage && !latestManualResult && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-600 dark:text-rose-300">
          <strong>Latest failure reason:</strong> {monitor.lastErrorMessage}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label="Latest Response"
          value={monitor.lastResponseTimeMs === null ? null : `${monitor.lastResponseTimeMs} ms`}
          icon={<Clock className="h-4 w-4" />}
          helperText={`Source: ${monitor.lastCheckSource ?? 'none'}`}
          unavailableLabel="Not checked yet"
        />
        <MetricCard
          label="Observed Uptime (24h)"
          value={
            metricsQuery.data?.observedUptimePercent !== null &&
            metricsQuery.data?.observedUptimePercent !== undefined
              ? `${metricsQuery.data.observedUptimePercent.toFixed(2)}%`
              : null
          }
          tone="success"
          icon={<Activity className="h-4 w-4" />}
          helperText={`${metricsQuery.data?.totalScheduledChecks ?? 0} scheduled check(s)`}
          unavailableLabel="No scheduled checks yet"
        />
        <MetricCard
          label="Schedule & Interval"
          value={`${monitor.intervalSeconds}s`}
          icon={<Clock className="h-4 w-4" />}
          helperText={
            scheduleQuery.data?.queueScheduler.registered
              ? 'Active in BullMQ queue'
              : scheduleQuery.data?.scheduleEnabled
                ? 'Enabled (awaiting Redis)'
                : 'Manual checks only'
          }
        />
        <MetricCard
          label="Fail / Recovery Counters"
          value={`${monitor.consecutiveFailures ?? 0} / ${monitor.consecutiveSuccesses ?? 0}`}
          icon={<ShieldCheck className="h-4 w-4" />}
          helperText={`Thresholds: ${monitor.consecutiveFailureThreshold} fail · ${monitor.consecutiveRecoveryThreshold} recover`}
        />
      </div>

      {scheduleQuery.data && (
        <Card padding="md" className="grid gap-3 text-xs sm:grid-cols-3">
          <div>
            <p className="text-[var(--text-secondary)]">Next check (estimated)</p>
            <p className="mt-1 font-medium text-[var(--text-primary)]">
              {scheduleQuery.data.nextEstimatedCheckAt
                ? `${new Date(scheduleQuery.data.nextEstimatedCheckAt).toLocaleString()} (est.)`
                : 'Not scheduled'}
            </p>
          </div>
          <div>
            <p className="text-[var(--text-secondary)]">Monitoring coverage (24h)</p>
            <p className="mt-1 font-medium text-[var(--text-primary)]">
              {metricsQuery.data?.monitoringCoveragePercent !== null &&
              metricsQuery.data?.monitoringCoveragePercent !== undefined
                ? `${metricsQuery.data.monitoringCoveragePercent.toFixed(1)}%`
                : 'Insufficient data'}
            </p>
          </div>
          <div>
            <p className="text-[var(--text-secondary)]">Stored authentication</p>
            <p className="mt-1 font-medium text-[var(--text-primary)]">
              {monitor.auth.type === 'none'
                ? 'None'
                : `${monitor.auth.type.toUpperCase()} · ${monitor.auth.hasSecret ? 'AES-256-GCM encrypted' : 'No secret'}`}
            </p>
          </div>
        </Card>
      )}

      <Card padding="md" className="flex flex-wrap justify-between gap-3 text-xs">
        <span>
          Latest scheduled result ·{' '}
          {metricsQuery.data?.latestScheduledCheck
            ? (metricsQuery.data.latestScheduledCheck.success
                ? metricsQuery.data.latestScheduledCheck.degraded
                  ? 'Degraded'
                  : 'Passed'
                : 'Failed') +
              ' · ' +
              metricsQuery.data.latestScheduledCheck.responseTimeMs +
              ' ms · ' +
              new Date(metricsQuery.data.latestScheduledCheck.checkedAt).toLocaleString()
            : 'No scheduled checks'}
        </span>
        <span>
          Last success ·{' '}
          {metricsQuery.data?.lastSuccessfulCheckAt
            ? new Date(metricsQuery.data.lastSuccessfulCheckAt).toLocaleString()
            : '—'}
        </span>
      </Card>
      <ChartCard
        actions={
          <select
            className="bg-[var(--bg-card)] text-xs"
            aria-label="History length"
            value={windowSize}
            onChange={(e) => setWindowSize(Number(e.target.value))}
          >
            {[20, 50, 100].map((n) => (
              <option key={n} value={n}>
                Last {n} checks
              </option>
            ))}
          </select>
        }
        title="Response Time History"
        subtitle="Measured strictly from recorded checks (manual and scheduled checks)"
        loading={logsQuery.isLoading}
      >
        {chartData.length < 2 ? (
          <EmptyState
            compact
            icon={<Activity className="h-5 w-5" />}
            title="At least 2 checks required to plot history"
            description="Run manual health checks to collect real response time points for this monitor."
          />
        ) : (
          <div className="h-[240px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="label"
                  stroke="var(--chart-axis)"
                  tick={{ fontSize: 11, fill: 'var(--chart-axis)' }}
                />
                <YAxis
                  stroke="var(--chart-axis)"
                  tick={{ fontSize: 11, fill: 'var(--chart-axis)' }}
                  unit="ms"
                  width={54}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-default)',
                    borderRadius: '10px',
                    color: 'var(--text-primary)',
                    fontSize: '12px',
                  }}
                />
                <Line
                  isAnimationActive={false}
                  unit=" ms"
                  type="monotone"
                  dataKey="ms"
                  name="Response time"
                  stroke="#6366F1"
                  strokeWidth={2.25}
                  dot={{ r: 3 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </ChartCard>
      <ActivityFeed key={id} detail rows={metricsQuery.data?.activity} />

      <Card padding="none" className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Recent check logs</h2>
          <span className="text-xs text-[var(--text-secondary)]">{logs.length} recorded</span>
        </div>
        <DataTable
          columns={logColumns}
          rows={logs}
          rowKey={(r) => r.id}
          loading={logsQuery.isLoading}
          caption="Recent monitoring check logs"
          emptyState={
            <EmptyState
              compact
              icon={<Clock className="h-5 w-5" />}
              title="No check logs recorded"
              description="Run a manual check to record the first real health check result."
            />
          }
        />
      </Card>

      <ConfirmDialog
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        onConfirm={() => deleteMutation.mutate()}
        title="Delete monitor?"
        description={`"${monitor.name}" will be soft-deleted and excluded from lists and execution.`}
        confirmLabel="Delete monitor"
        tone="danger"
        loading={deleteMutation.isPending}
      />
    </AppLayout>
  );
}
