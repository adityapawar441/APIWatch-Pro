import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, MessageSquarePlus, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Modal,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  useToast,
  type BadgeTone,
} from '../components/ui';
import { AppLayout } from '../layouts/AppLayout';
import { axiosClient, extractApiErrorMessage } from '../services/axiosClient';
import { useAppSelector } from '../store/hooks';
import { hasWorkspacePermission } from '../utilities/permissions';

interface IncidentItem {
  id: string;
  monitorName: string;
  title: string;
  description: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  status: 'open' | 'acknowledged' | 'investigating' | 'monitoring' | 'resolved';
  failureReason: string;
  startedAt: string;
  resolvedAt: string | null;
  durationMs: number | null;
  timeline: Array<{ status: string; message: string; timestamp: string }>;
}

const SEVERITY_TONE: Record<IncidentItem['severity'], BadgeTone> = {
  critical: 'danger',
  high: 'warning',
  medium: 'info',
  low: 'neutral',
};

const STATUS_TONE: Record<IncidentItem['status'], BadgeTone> = {
  open: 'danger',
  acknowledged: 'warning',
  investigating: 'warning',
  monitoring: 'info',
  resolved: 'success',
};

export function IncidentsPage() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { workspaces, activeWorkspaceId } = useAppSelector((state) => state.auth);
  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeWorkspaceId) ?? workspaces[0] ?? null;
  const canManage = hasWorkspacePermission(activeWorkspace, 'incident:manage');

  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [severityFilter, setSeverityFilter] = useState('');
  const [selected, setSelected] = useState<IncidentItem | null>(null);
  const [note, setNote] = useState('');

  const query = useQuery({
    queryKey: ['incidents', activeWorkspace?.id, page, statusFilter, severityFilter],
    queryFn: async () => {
      const { data } = await axiosClient.get<{
        items: IncidentItem[];
        openCount: number;
        pagination: { page: number; totalPages: number; total: number };
      }>('/incidents', {
        params: {
          workspaceId: activeWorkspace!.id,
          page,
          limit: 15,
          status: statusFilter || undefined,
          severity: severityFilter || undefined,
        },
      });
      return data;
    },
    enabled: Boolean(activeWorkspace?.id),
    refetchInterval: 30_000,
  });

  const updateMutation = useMutation({
    mutationFn: async (vars: { id: string; status?: IncidentItem['status']; note?: string }) => {
      const { data } = await axiosClient.patch<{ incident: IncidentItem }>(
        `/incidents/${vars.id}`,
        { status: vars.status, note: vars.note },
      );
      return data.incident;
    },
    onSuccess: (updated) => {
      setSelected(updated);
      setNote('');
      void queryClient.invalidateQueries({ queryKey: ['incidents'] });
      void queryClient.invalidateQueries({ queryKey: ['workspaceSummary'] });
      showToast({ tone: 'success', title: 'Incident updated' });
    },
    onError: (err) => showToast({ tone: 'error', title: extractApiErrorMessage(err) }),
  });

  return (
    <AppLayout>
      <PageHeader
        title="Incidents"
        description="Automated outage tracking, acknowledgement, resolution timelines, and notes."
        badge={
          query.data ? (
            <Badge tone={query.data.openCount > 0 ? 'danger' : 'success'}>
              {query.data.openCount} open
            </Badge>
          ) : undefined
        }
      />

      <Card padding="sm">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            options={[
              { value: '', label: 'All statuses' },
              { value: 'open', label: 'Open' },
              { value: 'acknowledged', label: 'Acknowledged' },
              { value: 'investigating', label: 'Investigating' },
              { value: 'monitoring', label: 'Monitoring' },
              { value: 'resolved', label: 'Resolved' },
            ]}
          />
          <Select
            aria-label="Filter by severity"
            value={severityFilter}
            onChange={(e) => {
              setSeverityFilter(e.target.value);
              setPage(1);
            }}
            options={[
              { value: '', label: 'All severities' },
              { value: 'critical', label: 'Critical' },
              { value: 'high', label: 'High' },
              { value: 'medium', label: 'Medium' },
              { value: 'low', label: 'Low' },
            ]}
          />
        </div>
      </Card>

      <Card padding="none" className="overflow-hidden">
        {query.isLoading ? (
          <div className="space-y-3 p-5">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : query.isError ? (
          <div className="p-5">
            <ErrorState
              message={extractApiErrorMessage(query.error)}
              onRetry={() => void query.refetch()}
            />
          </div>
        ) : (query.data?.items ?? []).length === 0 ? (
          <EmptyState
            icon={<TriangleAlert className="h-5 w-5" />}
            title="No incidents recorded"
            description="Incidents are created automatically when a scheduled monitor reaches its consecutive failure threshold."
          />
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {query.data!.items.map((inc) => (
              <li
                key={inc.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 hover:bg-[var(--bg-hover)]/50"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelected(inc)}
                      className="text-left text-sm font-semibold text-[var(--text-primary)] hover:text-[var(--accent-primary)] cursor-pointer"
                    >
                      {inc.title}
                    </button>
                    <Badge tone={SEVERITY_TONE[inc.severity]} className="capitalize">
                      {inc.severity}
                    </Badge>
                    <Badge tone={STATUS_TONE[inc.status]} className="capitalize">
                      {inc.status}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    {inc.monitorName} · {inc.failureReason}
                  </p>
                  <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                    <Clock className="h-3 w-3" /> Started {new Date(inc.startedAt).toLocaleString()}
                    {inc.durationMs !== null
                      ? ` · Duration ${Math.max(1, Math.round(inc.durationMs / 60_000))}m`
                      : ''}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => setSelected(inc)}>
                    Timeline
                  </Button>
                  {canManage && inc.status !== 'resolved' && (
                    <Button
                      size="sm"
                      leftIcon={<CheckCircle2 className="h-3.5 w-3.5" />}
                      loading={updateMutation.isPending}
                      onClick={() => updateMutation.mutate({ id: inc.id, status: 'resolved' })}
                    >
                      Resolve
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {query.data && (
          <Pagination
            page={query.data.pagination.page}
            totalPages={query.data.pagination.totalPages}
            totalItems={query.data.pagination.total}
            onPageChange={setPage}
          />
        )}
      </Card>

      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.title ?? 'Incident'}
        description={selected?.failureReason}
        size="lg"
      >
        {selected && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <Badge tone={SEVERITY_TONE[selected.severity]} className="capitalize">
                {selected.severity}
              </Badge>
              <Badge tone={STATUS_TONE[selected.status]} className="capitalize">
                {selected.status}
              </Badge>
            </div>

            <div className="max-h-60 space-y-2.5 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3.5">
              {selected.timeline.map((entry, idx) => (
                <div key={idx} className="border-l-2 border-[var(--accent-primary)] pl-3 text-xs">
                  <p className="font-medium text-[var(--text-primary)]">{entry.message}</p>
                  <p className="mt-0.5 text-[11px] capitalize text-[var(--text-secondary)]">
                    {entry.status} · {new Date(entry.timestamp).toLocaleString()}
                  </p>
                </div>
              ))}
            </div>

            {canManage && (
              <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
                <textarea
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Add investigation note or post-mortem summary..."
                  className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-main)] px-3 py-2 text-xs text-[var(--text-primary)]"
                />
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!note.trim()}
                    loading={updateMutation.isPending}
                    leftIcon={<MessageSquarePlus className="h-3.5 w-3.5" />}
                    onClick={() => updateMutation.mutate({ id: selected.id, note })}
                  >
                    Add note
                  </Button>
                  {selected.status === 'open' && (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={updateMutation.isPending}
                      onClick={() =>
                        updateMutation.mutate({ id: selected.id, status: 'acknowledged' })
                      }
                    >
                      Acknowledge
                    </Button>
                  )}
                  {selected.status !== 'resolved' && (
                    <Button
                      size="sm"
                      loading={updateMutation.isPending}
                      onClick={() =>
                        updateMutation.mutate({ id: selected.id, status: 'resolved', note })
                      }
                    >
                      Mark resolved
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </AppLayout>
  );
}
