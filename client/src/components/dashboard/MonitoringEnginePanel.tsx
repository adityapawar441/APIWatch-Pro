import { Activity, AlertTriangle, CheckCircle2, Clock, Server, XCircle } from 'lucide-react';
import type { MonitoringHealthResponse } from '../../types/monitoring';
import { Badge, Card, EmptyState, Skeleton } from '../ui';

interface MonitoringEnginePanelProps {
  data?: MonitoringHealthResponse;
  loading?: boolean;
  error?: string | null;
}

export function MonitoringEnginePanel({
  data,
  loading = false,
  error = null,
}: MonitoringEnginePanelProps) {
  if (loading) {
    return (
      <Card padding="md" className="space-y-4">
        <Skeleton className="h-5 w-48" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      </Card>
    );
  }

  if (error || !data) {
    return (
      <Card padding="md">
        <EmptyState
          compact
          icon={<Server className="h-5 w-5" />}
          title="Monitoring engine status unavailable"
          description={error ?? 'Could not fetch background monitoring engine health.'}
        />
      </Card>
    );
  }

  const engineTone =
    data.engine.status === 'operational'
      ? 'success'
      : data.engine.status === 'degraded'
        ? 'warning'
        : 'danger';

  const engineLabel =
    data.engine.status === 'operational'
      ? 'Operational'
      : data.engine.status === 'degraded'
        ? 'Degraded (Redis or worker offline)'
        : 'Unavailable';

  return (
    <Card padding="none" className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-5 py-4">
        <div className="flex items-center gap-2.5">
          <Server className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">Monitoring Engine</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Background scheduler health (distinct from monitored API availability)
            </p>
          </div>
        </div>
        <Badge tone={engineTone}>{engineLabel}</Badge>
      </div>

      <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3">
          <p className="flex items-center gap-1 text-[11px] text-[var(--text-secondary)]">
            <Activity className="h-3 w-3" /> Active monitors
          </p>
          <p className="mt-1 text-lg font-semibold tabular-nums text-[var(--text-primary)]">
            {data.workspace.activeMonitors}
          </p>
        </div>

        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3">
          <p className="flex items-center gap-1 text-[11px] text-[var(--text-secondary)]">
            <Clock className="h-3 w-3" /> Scheduled (24h)
          </p>
          <p className="mt-1 text-lg font-semibold tabular-nums text-[var(--text-primary)]">
            {data.workspace.scheduledChecks24h}
          </p>
        </div>

        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3">
          <p className="flex items-center gap-1 text-[11px] text-[var(--text-secondary)]">
            <CheckCircle2 className="h-3 w-3 text-emerald-500" /> Successful (24h)
          </p>
          <p className="mt-1 text-lg font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
            {data.workspace.successfulChecks24h}
          </p>
        </div>

        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3">
          <p className="flex items-center gap-1 text-[11px] text-[var(--text-secondary)]">
            <XCircle className="h-3 w-3 text-rose-500" /> Failed API (24h)
          </p>
          <p className="mt-1 text-lg font-semibold tabular-nums text-rose-600 dark:text-rose-400">
            {data.workspace.failedChecks24h}
          </p>
        </div>

        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3">
          <p className="flex items-center gap-1 text-[11px] text-[var(--text-secondary)]">
            <AlertTriangle className="h-3 w-3 text-amber-500" /> Coverage (24h)
          </p>
          <p className="mt-1 text-lg font-semibold tabular-nums text-[var(--text-primary)]">
            {data.workspace.monitoringCoveragePercent === null
              ? '—'
              : `${data.workspace.monitoringCoveragePercent.toFixed(1)}%`}
          </p>
        </div>

        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3">
          <p className="text-[11px] text-[var(--text-secondary)]">Active workers / Redis</p>
          <p className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
            {data.engine.activeWorkers} ·{' '}
            <span className="capitalize text-[var(--text-secondary)]">
              {data.engine.redis.status.replace('_', ' ')}
            </span>
          </p>
        </div>
      </div>

      {!data.engine.redis.connected && (
        <div className="border-t border-[var(--border-subtle)] bg-amber-500/8 px-5 py-2.5 text-xs text-amber-700 dark:text-amber-300">
          Redis is currently <strong>{data.engine.redis.status.replace('_', ' ')}</strong>. Start
          Redis and the worker process to execute automated recurring checks. Manual health checks
          remain available.
        </div>
      )}
    </Card>
  );
}
