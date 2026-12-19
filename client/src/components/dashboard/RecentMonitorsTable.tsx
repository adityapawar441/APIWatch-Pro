import { Activity, Eye, MoreHorizontal } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import type { MonitorRow } from '../../types/dashboard';
import { Badge } from '../ui/Badge';
import { Card } from '../ui/Card';
import { DataTable, type DataTableColumn } from '../ui/DataTable';
import { DropdownMenu } from '../ui/DropdownMenu';
import { EmptyState } from '../ui/EmptyState';
import { ErrorState } from '../ui/ErrorState';
import { StatusIndicator } from '../ui/StatusIndicator';
import { useToast } from '../ui/Toast';

interface RecentMonitorsTableProps {
  rows: MonitorRow[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  previewBadge?: boolean;
}

function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Never';
  const diffSeconds = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSeconds < 60) return `${diffSeconds}s ago`;
  if (diffSeconds < 3600) return `${Math.floor(diffSeconds / 60)}m ago`;
  if (diffSeconds < 86400) return `${Math.floor(diffSeconds / 3600)}h ago`;
  return `${Math.floor(diffSeconds / 86400)}d ago`;
}

export function RecentMonitorsTable({
  rows,
  loading = false,
  error = null,
  onRetry,
  previewBadge = false,
}: RecentMonitorsTableProps) {
  const navigate = useNavigate();
  const { showToast } = useToast();

  const columns: DataTableColumn<MonitorRow>[] = [
    {
      key: 'name',
      header: 'Monitor',
      render: (row) => (
        <div className="min-w-[140px]">
          {previewBadge ? (
            <p className="font-medium text-[var(--text-primary)]">{row.name}</p>
          ) : (
            <Link
              to={`/monitors/${row.id}`}
              className="font-medium text-[var(--text-primary)] hover:text-[var(--accent-primary)]"
            >
              {row.name}
            </Link>
          )}
        </div>
      ),
    },
    {
      key: 'url',
      header: 'Endpoint',
      render: (row) => (
        <span className="block max-w-[240px] truncate font-mono text-xs text-[var(--text-secondary)]">
          {row.url}
        </span>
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
      key: 'status',
      header: 'Status',
      render: (row) => <StatusIndicator status={row.status} />,
    },
    {
      key: 'latency',
      header: 'Response',
      align: 'right',
      render: (row) => (
        <span className="tabular-nums text-xs text-[var(--text-primary)]">
          {row.lastResponseTimeMs === null ? '—' : `${row.lastResponseTimeMs} ms`}
        </span>
      ),
    },
    {
      key: 'uptime',
      header: 'Uptime',
      align: 'right',
      render: (row) => (
        <span className="tabular-nums text-xs text-[var(--text-primary)]">
          {row.uptimePercent === null ? '—' : `${row.uptimePercent.toFixed(2)}%`}
        </span>
      ),
    },
    {
      key: 'lastCheckedAt',
      header: 'Last checked',
      align: 'right',
      render: (row) => (
        <span className="text-xs whitespace-nowrap text-[var(--text-secondary)]">
          {formatRelativeTime(row.lastCheckedAt)}
        </span>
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
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]">
              <MoreHorizontal className="h-4 w-4" />
            </span>
          }
        >
          {(close) => (
            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() => {
                  close();
                  if (previewBadge) {
                    showToast({
                      tone: 'info',
                      title: 'Preview monitor',
                      description: 'Create a real monitor in API Monitors to view live details.',
                    });
                    return;
                  }
                  navigate(`/monitors/${row.id}`);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>View details</span>
              </button>
            </div>
          )}
        </DropdownMenu>
      ),
    },
  ];

  return (
    <Card padding="none" className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-5 py-4">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Recent monitors</h2>
          {previewBadge && <Badge tone="warning">Preview data</Badge>}
        </div>
        <span className="text-xs text-[var(--text-secondary)]">
          {loading ? 'Loading...' : `${rows.length} shown`}
        </span>
      </div>

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        loading={loading}
        caption="Recent API monitors"
        errorState={error ? <ErrorState message={error} onRetry={onRetry} /> : undefined}
        emptyState={
          <EmptyState
            compact
            icon={<Activity className="h-5 w-5" />}
            title="No API monitors yet"
            description="Monitor creation and live health checks will be implemented in the next phase. Toggle preview mode above to inspect the intended layout."
          />
        }
      />
    </Card>
  );
}
