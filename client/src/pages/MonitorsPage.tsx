import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  CheckCircle2,
  Edit3,
  Eye,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ManualCheckResultCard } from '../components/monitors/ManualCheckResultCard';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  DropdownMenu,
  EmptyState,
  ErrorState,
  MetricCard,
  Modal,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  StatusIndicator,
  useToast,
  type DataTableColumn,
} from '../components/ui';
import { AppLayout } from '../layouts/AppLayout';
import { extractApiErrorMessage } from '../services/axiosClient';
import {
  deleteMonitorRequest,
  listMonitorsRequest,
  pauseMonitorRequest,
  resumeMonitorRequest,
  runManualCheckRequest,
} from '../services/monitorService';
import { useAppSelector } from '../store/hooks';
import type { ManualCheckResult, MonitorDTO } from '../types/monitor';
import { hasWorkspacePermission } from '../utilities/permissions';

function formatRelative(iso: string | null): string {
  if (!iso) return 'Never';
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function MonitorsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const { workspaces, activeWorkspaceId } = useAppSelector((state) => state.auth);
  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeWorkspaceId) ?? workspaces[0] ?? null;

  const canCreate = hasWorkspacePermission(activeWorkspace, 'monitor:create');
  const canUpdate = hasWorkspacePermission(activeWorkspace, 'monitor:update');
  const canDelete = hasWorkspacePermission(activeWorkspace, 'monitor:delete');

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [methodFilter, setMethodFilter] = useState('');
  const [sortBy, setSortBy] = useState<'createdAt' | 'name' | 'responseTime'>('createdAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  const [deleteTarget, setDeleteTarget] = useState<MonitorDTO | null>(null);
  const [checkResult, setCheckResult] = useState<ManualCheckResult | null>(null);

  const monitorsQuery = useQuery({
    queryKey: [
      'monitors',
      activeWorkspace?.id,
      page,
      search,
      statusFilter,
      methodFilter,
      sortBy,
      sortOrder,
    ],
    queryFn: () =>
      listMonitorsRequest({
        workspaceId: activeWorkspace!.id,
        page,
        limit: 10,
        search: search || undefined,
        status: statusFilter || undefined,
        method: methodFilter || undefined,
        sortBy,
        sortOrder,
      }),
    enabled: Boolean(activeWorkspace?.id),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['monitors'] });
    void queryClient.invalidateQueries({ queryKey: ['workspaceSummary'] });
  };

  const pauseMutation = useMutation({
    mutationFn: (id: string) => pauseMonitorRequest(id),
    onSuccess: (m) => {
      invalidate();
      showToast({ tone: 'info', title: 'Monitor paused', description: `${m.name} is now paused.` });
    },
    onError: (err) => {
      showToast({
        tone: 'error',
        title: 'Could not pause monitor',
        description: extractApiErrorMessage(err),
      });
    },
  });

  const resumeMutation = useMutation({
    mutationFn: (id: string) => resumeMonitorRequest(id),
    onSuccess: (m) => {
      invalidate();
      showToast({
        tone: 'success',
        title: 'Monitor resumed',
        description: `${m.name} is active again.`,
      });
    },
    onError: (err) => {
      showToast({
        tone: 'error',
        title: 'Could not resume monitor',
        description: extractApiErrorMessage(err),
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteMonitorRequest(id),
    onSuccess: () => {
      setDeleteTarget(null);
      invalidate();
      showToast({ tone: 'success', title: 'Monitor deleted' });
    },
    onError: (err) => {
      showToast({
        tone: 'error',
        title: 'Could not delete monitor',
        description: extractApiErrorMessage(err),
      });
    },
  });

  const checkMutation = useMutation({
    mutationFn: (id: string) => runManualCheckRequest(id),
    onSuccess: (result) => {
      setCheckResult(result);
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

  const counts = monitorsQuery.data?.counts ?? {
    total: 0,
    operational: 0,
    degraded: 0,
    down: 0,
    pending: 0,
    paused: 0,
  };

  const columns: DataTableColumn<MonitorDTO>[] = [
    {
      key: 'name',
      header: 'Monitor',
      render: (row) => (
        <div className="min-w-[160px]">
          <Link
            to={`/monitors/${row.id}`}
            className="font-medium text-[var(--text-primary)] hover:text-[var(--accent-primary)]"
          >
            {row.name}
          </Link>
          {row.tags.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1">
              {row.tags.slice(0, 3).map((tag) => (
                <span
                  key={tag}
                  className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]"
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'method',
      header: 'Method',
      render: (row) => (
        <Badge tone="info" className="font-mono text-[11px]">
          {row.method}
        </Badge>
      ),
    },
    {
      key: 'url',
      header: 'Endpoint URL',
      render: (row) => (
        <span className="block max-w-[260px] truncate font-mono text-xs text-[var(--text-secondary)]">
          {row.url}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <div className="space-y-1">
          <StatusIndicator status={row.status} />
          <div className="text-[10px] text-[var(--text-secondary)]">
            {row.scheduleEnabled ? `Auto · ${row.intervalSeconds}s` : 'Manual only'}
          </div>
        </div>
      ),
    },
    {
      key: 'latency',
      header: 'Last response',
      align: 'right',
      render: (row) => (
        <span className="tabular-nums text-xs text-[var(--text-primary)]">
          {row.lastResponseTimeMs === null ? '—' : `${row.lastResponseTimeMs} ms`}
        </span>
      ),
    },
    {
      key: 'uptime24h',
      header: 'Uptime · 24h',
      align: 'right',
      render: (row) => (row.uptime24h == null ? '—' : row.uptime24h.toFixed(2) + '%'),
    },
    {
      key: 'lastCheckedAt',
      header: 'Last / Next (est.)',
      align: 'right',
      render: (row) => (
        <div className="whitespace-nowrap text-xs text-[var(--text-secondary)]">
          <div>{formatRelative(row.lastCheckedAt)}</div>
          {row.nextEstimatedCheckAt && row.scheduleEnabled && (
            <div className="text-[10px] text-[var(--text-muted)]">
              Next ~
              {new Date(row.nextEstimatedCheckAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) => (
        <DropdownMenu
          widthClass="w-48"
          ariaLabel={`Actions for ${row.name}`}
          trigger={
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]">
              <MoreHorizontal className="h-4 w-4" />
            </span>
          }
        >
          {(close) => (
            <div className="space-y-0.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  close();
                  navigate(`/monitors/${row.id}`);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <Eye className="h-3.5 w-3.5" /> View details
              </button>

              {canUpdate && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      navigate(`/monitors/${row.id}/edit`);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <Edit3 className="h-3.5 w-3.5" /> Edit monitor
                  </button>

                  <button
                    type="button"
                    disabled={row.status === 'paused' || checkMutation.isPending}
                    onClick={() => {
                      close();
                      checkMutation.mutate(row.id);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
                  >
                    <Activity className="h-3.5 w-3.5" /> Run manual check
                  </button>

                  {row.status === 'paused' ? (
                    <button
                      type="button"
                      onClick={() => {
                        close();
                        resumeMutation.mutate(row.id);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-emerald-600 dark:text-emerald-400 hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5" /> Resume monitor
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        close();
                        pauseMutation.mutate(row.id);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-amber-600 dark:text-amber-400 hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      <Pause className="h-3.5 w-3.5" /> Pause monitor
                    </button>
                  )}
                </>
              )}

              {canDelete && (
                <>
                  <div className="my-1 border-t border-[var(--border-subtle)]" />
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      setDeleteTarget(row);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete monitor
                  </button>
                </>
              )}
            </div>
          )}
        </DropdownMenu>
      ),
    },
  ];

  return (
    <AppLayout>
      <PageHeader
        title="API Monitors"
        description="Manage endpoints, configure encrypted credentials, and run secure manual health checks."
        actions={
          canCreate && (
            <Button
              onClick={() => navigate('/monitors/new')}
              leftIcon={<Plus className="h-4 w-4" />}
            >
              Create Monitor
            </Button>
          )
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label="Total Monitors"
          value={counts.total}
          loading={monitorsQuery.isLoading}
          icon={<Activity className="h-4 w-4" />}
          helperText="Non-deleted endpoints"
        />
        <MetricCard
          label="Operational"
          value={counts.operational}
          loading={monitorsQuery.isLoading}
          tone="success"
          icon={<CheckCircle2 className="h-4 w-4" />}
          helperText="Passing latest check"
        />
        <MetricCard
          label="Down"
          value={counts.down}
          loading={monitorsQuery.isLoading}
          tone={counts.down > 0 ? 'danger' : 'default'}
          icon={<XCircle className="h-4 w-4" />}
          helperText="Failed latest check"
        />
        <MetricCard
          label="Paused"
          value={counts.paused}
          loading={monitorsQuery.isLoading}
          icon={<Pause className="h-4 w-4" />}
          helperText="Checks suspended"
        />
      </div>

      {/* Filters toolbar */}
      <Card padding="sm">
        <div className="grid gap-3 md:grid-cols-12">
          <div className="md:col-span-4">
            <SearchInput
              placeholder="Search by name or URL..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              onClear={() => {
                setSearch('');
                setPage(1);
              }}
            />
          </div>
          <div className="md:col-span-2">
            <Select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              options={[
                { value: '', label: 'All statuses' },
                { value: 'operational', label: 'Operational' },
                { value: 'degraded', label: 'Degraded' },
                { value: 'down', label: 'Down' },
                { value: 'pending', label: 'Pending' },
                { value: 'paused', label: 'Paused' },
              ]}
            />
          </div>
          <div className="md:col-span-2">
            <Select
              aria-label="Filter by HTTP method"
              value={methodFilter}
              onChange={(e) => {
                setMethodFilter(e.target.value);
                setPage(1);
              }}
              options={[
                { value: '', label: 'All methods' },
                { value: 'GET', label: 'GET' },
                { value: 'POST', label: 'POST' },
                { value: 'PUT', label: 'PUT' },
                { value: 'PATCH', label: 'PATCH' },
                { value: 'DELETE', label: 'DELETE' },
                { value: 'HEAD', label: 'HEAD' },
              ]}
            />
          </div>
          <div className="md:col-span-2">
            <Select
              aria-label="Sort field"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'createdAt' | 'name' | 'responseTime')}
              options={[
                { value: 'createdAt', label: 'Newest' },
                { value: 'name', label: 'Name' },
                { value: 'responseTime', label: 'Latency' },
              ]}
            />
          </div>
          <div className="md:col-span-2">
            <Select
              aria-label="Sort order"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as 'asc' | 'desc')}
              options={[
                { value: 'desc', label: 'Descending' },
                { value: 'asc', label: 'Ascending' },
              ]}
            />
          </div>
        </div>
      </Card>

      <Card padding="none" className="overflow-hidden">
        <DataTable
          columns={columns}
          rows={monitorsQuery.data?.items ?? []}
          rowKey={(row) => row.id}
          loading={monitorsQuery.isLoading}
          caption="Workspace API monitors"
          errorState={
            monitorsQuery.isError && !monitorsQuery.data ? (
              <ErrorState
                message={extractApiErrorMessage(monitorsQuery.error)}
                onRetry={() => void monitorsQuery.refetch()}
              />
            ) : undefined
          }
          emptyState={
            <EmptyState
              icon={<Activity className="h-5 w-5" />}
              title="No monitors found"
              description={
                search || statusFilter || methodFilter
                  ? 'No monitors matched your active filters.'
                  : 'Create your first API monitor to configure assertions and run manual health checks.'
              }
              action={
                canCreate && (
                  <Button
                    size="sm"
                    onClick={() => navigate('/monitors/new')}
                    leftIcon={<Plus className="h-3.5 w-3.5" />}
                  >
                    Create Monitor
                  </Button>
                )
              }
            />
          }
        />

        {monitorsQuery.data && (
          <Pagination
            page={monitorsQuery.data.pagination.page}
            totalPages={monitorsQuery.data.pagination.totalPages}
            totalItems={monitorsQuery.data.pagination.total}
            onPageChange={setPage}
          />
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
        }}
        title="Delete monitor?"
        description={`"${deleteTarget?.name ?? ''}" will be soft-deleted and excluded from lists and checks.`}
        confirmLabel="Delete monitor"
        tone="danger"
        loading={deleteMutation.isPending}
      />

      <Modal
        open={Boolean(checkResult)}
        onClose={() => setCheckResult(null)}
        title="Manual Health Check"
        size="lg"
      >
        {checkResult && <ManualCheckResultCard result={checkResult} />}
      </Modal>
    </AppLayout>
  );
}
