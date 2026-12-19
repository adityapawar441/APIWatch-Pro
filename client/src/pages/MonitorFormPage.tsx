import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { MonitorForm } from '../components/monitors/MonitorForm';
import { Card, ErrorState, PageHeader, Skeleton, useToast } from '../components/ui';
import { AppLayout } from '../layouts/AppLayout';
import { extractApiErrorMessage } from '../services/axiosClient';
import {
  createMonitorRequest,
  getMonitorRequest,
  updateMonitorRequest,
} from '../services/monitorService';
import { useAppSelector } from '../store/hooks';
import type { MonitorMutationPayload } from '../types/monitor';

export function MonitorFormPage({ mode }: { mode: 'create' | 'edit' }) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const { workspaces, activeWorkspaceId } = useAppSelector((state) => state.auth);
  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeWorkspaceId) ?? workspaces[0] ?? null;

  const existingQuery = useQuery({
    queryKey: ['monitorEditor', activeWorkspaceId, id],
    staleTime: 0,
    refetchOnReconnect: false,
    queryFn: () => getMonitorRequest(id!),
    enabled: mode === 'edit' && Boolean(id),
  });

  const createMutation = useMutation({
    mutationFn: (payload: MonitorMutationPayload) => createMonitorRequest(payload),
    onSuccess: (monitor) => {
      void queryClient.invalidateQueries({ queryKey: ['monitors'] });
      void queryClient.invalidateQueries({ queryKey: ['workspaceSummary'] });
      showToast({
        tone: 'success',
        title: 'Monitor created',
        description: `${monitor.name} is ready for manual checks.`,
      });
      navigate(`/monitors/${monitor.id}`);
    },
  });

  const updateMutation = useMutation({
    mutationFn: (payload: MonitorMutationPayload) => updateMonitorRequest(id!, payload),
    onSuccess: (monitor) => {
      void queryClient.invalidateQueries({ queryKey: ['monitors'] });
      void queryClient.invalidateQueries({ queryKey: ['monitor', activeWorkspaceId, id] });
      void queryClient.invalidateQueries({ queryKey: ['workspaceSummary'] });
      showToast({
        tone: 'success',
        title: 'Monitor updated',
        description: `Saved changes for ${monitor.name}.`,
      });
      navigate(`/monitors/${monitor.id}`);
    },
  });

  const activeError =
    mode === 'create'
      ? createMutation.isError
        ? extractApiErrorMessage(createMutation.error)
        : null
      : updateMutation.isError
        ? extractApiErrorMessage(updateMutation.error)
        : null;

  return (
    <AppLayout>
      <div className="mb-1">
        <Link
          to={mode === 'edit' && id ? `/monitors/${id}` : '/monitors'}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{mode === 'edit' ? 'Back to monitor' : 'Back to monitors'}</span>
        </Link>
      </div>

      <PageHeader
        title={mode === 'create' ? 'Create API Monitor' : 'Edit API Monitor'}
        description={
          mode === 'create'
            ? 'Configure a public HTTP/HTTPS endpoint with encrypted authentication and declarative assertions.'
            : 'Update endpoint configuration while preserving stored encrypted secrets unless replaced.'
        }
      />

      {mode === 'edit' && existingQuery.isLoading ? (
        <Card padding="lg" className="space-y-4">
          <Skeleton className="h-8 w-1/3" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-24 w-full" />
        </Card>
      ) : mode === 'edit' &&
        ((existingQuery.isError && !existingQuery.data) ||
          existingQuery.data?.workspaceId !== activeWorkspaceId) ? (
        <ErrorState
          message={extractApiErrorMessage(existingQuery.error)}
          onRetry={() => void existingQuery.refetch()}
        />
      ) : (
        <MonitorForm
          mode={mode}
          initialData={existingQuery.data}
          workspaceId={activeWorkspace?.id}
          submitting={createMutation.isPending || updateMutation.isPending}
          serverError={activeError}
          onSubmit={(payload) => {
            if (mode === 'create') {
              createMutation.mutate(payload);
            } else {
              updateMutation.mutate(payload);
            }
          }}
          onCancel={() => navigate(mode === 'edit' && id ? `/monitors/${id}` : '/monitors')}
        />
      )}
    </AppLayout>
  );
}
