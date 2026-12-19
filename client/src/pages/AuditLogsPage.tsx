import { useQuery } from '@tanstack/react-query';
import { History } from 'lucide-react';
import { useState } from 'react';
import {
  Badge,
  Card,
  DataTable,
  EmptyState,
  PageHeader,
  Pagination,
  type DataTableColumn,
} from '../components/ui';
import { AppLayout } from '../layouts/AppLayout';
import { axiosClient } from '../services/axiosClient';
import { useAppSelector } from '../store/hooks';

interface AuditLogItem {
  id: string;
  action: string;
  resourceType: string;
  performedBy: { name: string; email: string } | null;
  timestamp: string;
}

export function AuditLogsPage() {
  const [page, setPage] = useState(1);
  const { workspaces, activeWorkspaceId } = useAppSelector((state) => state.auth);
  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeWorkspaceId) ?? workspaces[0] ?? null;

  const query = useQuery({
    queryKey: ['auditLogs', activeWorkspace?.id, page],
    queryFn: async () => {
      const { data } = await axiosClient.get<{
        items: AuditLogItem[];
        pagination: { page: number; totalPages: number; total: number };
      }>(`/workspaces/${activeWorkspace!.id}/audit-logs`, {
        params: { page, limit: 25 },
      });
      return data;
    },
    enabled: Boolean(activeWorkspace?.id),
  });

  const columns: DataTableColumn<AuditLogItem>[] = [
    {
      key: 'timestamp',
      header: 'Timestamp',
      render: (r) => (
        <span className="whitespace-nowrap text-xs">{new Date(r.timestamp).toLocaleString()}</span>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      render: (r) => (
        <Badge tone="info" className="font-mono text-[11px]">
          {r.action}
        </Badge>
      ),
    },
    {
      key: 'resource',
      header: 'Resource',
      render: (r) => <span className="capitalize text-xs">{r.resourceType}</span>,
    },
    {
      key: 'actor',
      header: 'Performed by',
      render: (r) => (
        <span className="text-xs text-[var(--text-secondary)]">
          {r.performedBy ? `${r.performedBy.name} (${r.performedBy.email})` : 'System'}
        </span>
      ),
    },
  ];

  return (
    <AppLayout>
      <PageHeader
        title="Audit Logs"
        description="Sanitized security and configuration change trail (sensitive fields are automatically redacted)."
      />
      <Card padding="none" className="overflow-hidden">
        <DataTable
          columns={columns}
          rows={query.data?.items ?? []}
          rowKey={(r) => r.id}
          loading={query.isLoading}
          caption="Workspace audit logs"
          emptyState={
            <EmptyState
              icon={<History className="h-5 w-5" />}
              title="No audit events yet"
              description="Workspace actions such as monitor updates, checks, and membership changes are recorded automatically."
            />
          }
        />
        {query.data && (
          <Pagination
            page={query.data.pagination.page}
            totalPages={query.data.pagination.totalPages}
            totalItems={query.data.pagination.total}
            onPageChange={setPage}
          />
        )}
      </Card>
    </AppLayout>
  );
}
