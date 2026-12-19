import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Globe, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  PageHeader,
  Select,
  useToast,
} from '../components/ui';
import { AppLayout } from '../layouts/AppLayout';
import { axiosClient, extractApiErrorMessage } from '../services/axiosClient';
import { listMonitorsRequest } from '../services/monitorService';
import { useAppSelector } from '../store/hooks';
import { hasWorkspacePermission, slugifyWorkspaceName } from '../utilities/permissions';

interface StatusPageItem {
  id: string;
  name: string;
  slug: string;
  description: string;
  monitorIds: string[];
  publicationStatus: 'draft' | 'published' | 'archived';
}

export function StatusPagesPage() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { workspaces, activeWorkspaceId } = useAppSelector((state) => state.auth);
  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeWorkspaceId) ?? workspaces[0] ?? null;
  const canManage = hasWorkspacePermission(activeWorkspace, 'status_page:manage');

  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [pubStatus, setPubStatus] = useState<'draft' | 'published'>('published');
  const [selectedMonitorIds, setSelectedMonitorIds] = useState<string[]>([]);

  const pagesQuery = useQuery({
    queryKey: ['statusPages', activeWorkspace?.id],
    queryFn: async () => {
      const { data } = await axiosClient.get<{ items: StatusPageItem[] }>('/status-pages', {
        params: { workspaceId: activeWorkspace!.id },
      });
      return data.items;
    },
    enabled: Boolean(activeWorkspace?.id),
  });

  const monitorsQuery = useQuery({
    queryKey: ['monitorsForStatusPage', activeWorkspace?.id],
    queryFn: () => listMonitorsRequest({ workspaceId: activeWorkspace!.id, limit: 50 }),
    enabled: Boolean(activeWorkspace?.id) && open,
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      await axiosClient.post('/status-pages', {
        workspaceId: activeWorkspace!.id,
        name: name.trim(),
        slug: slugifyWorkspaceName(slug || name),
        description: description.trim(),
        monitorIds: selectedMonitorIds,
        publicationStatus: pubStatus,
      });
    },
    onSuccess: () => {
      setOpen(false);
      setName('');
      setSlug('');
      setDescription('');
      setSelectedMonitorIds([]);
      void queryClient.invalidateQueries({ queryKey: ['statusPages'] });
      showToast({ tone: 'success', title: 'Status page created' });
    },
    onError: (err) => showToast({ tone: 'error', title: extractApiErrorMessage(err) }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await axiosClient.delete(`/status-pages/${id}`);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['statusPages'] });
      showToast({ tone: 'success', title: 'Status page deleted' });
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    createMutation.mutate();
  };

  return (
    <AppLayout>
      <PageHeader
        title="Status Pages"
        description="Publish read-only customer-facing status pages backed by your workspace monitors."
        actions={
          canManage && (
            <Button onClick={() => setOpen(true)} leftIcon={<Plus className="h-4 w-4" />}>
              New Status Page
            </Button>
          )
        }
      />

      <Card padding="none" className="overflow-hidden">
        {(pagesQuery.data ?? []).length === 0 ? (
          <EmptyState
            icon={<Globe className="h-5 w-5" />}
            title="No status pages yet"
            description="Create a public status page to share service availability transparently with customers."
          />
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {pagesQuery.data!.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-[var(--text-primary)]">
                      {p.name}
                    </span>
                    <Badge
                      tone={p.publicationStatus === 'published' ? 'success' : 'neutral'}
                      className="capitalize"
                    >
                      {p.publicationStatus}
                    </Badge>
                  </div>
                  <p className="mt-1 font-mono text-xs text-[var(--text-secondary)]">
                    /s/{p.slug} · {p.monitorIds.length} monitor(s)
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {p.publicationStatus === 'published' && (
                    <Link
                      to={`/s/${p.slug}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-default)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> View public page
                    </Link>
                  )}
                  {canManage && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Delete status page"
                      onClick={() => deleteMutation.mutate(p.id)}
                    >
                      <Trash2 className="h-4 w-4 text-rose-500" />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Create Status Page">
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            label="Page name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (!slug) setSlug(slugifyWorkspaceName(e.target.value));
            }}
            placeholder="Acme Platform Status"
            required
          />
          <Input
            label="Public slug"
            value={slug}
            onChange={(e) => setSlug(slugifyWorkspaceName(e.target.value))}
            hint={`Public URL: /s/${slug || 'your-slug'}`}
            required
          />
          <Input
            label="Description (optional)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Live availability of our core customer APIs."
          />
          <Select
            label="Visibility"
            value={pubStatus}
            onChange={(e) => setPubStatus(e.target.value as 'draft' | 'published')}
            options={[
              { value: 'published', label: 'Published (publicly readable)' },
              { value: 'draft', label: 'Draft (hidden)' },
            ]}
          />
          <div>
            <p className="mb-1.5 text-xs font-medium text-[var(--text-primary)]">
              Include monitors
            </p>
            <div className="max-h-36 space-y-1.5 overflow-y-auto rounded-lg border border-[var(--border-default)] p-2.5 text-xs">
              {(monitorsQuery.data?.items ?? []).length === 0 ? (
                <p className="text-[var(--text-secondary)]">No monitors available yet.</p>
              ) : (
                monitorsQuery.data!.items.map((m) => (
                  <label key={m.id} className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selectedMonitorIds.includes(m.id)}
                      onChange={(e) => {
                        setSelectedMonitorIds((prev) =>
                          e.target.checked ? [...prev, m.id] : prev.filter((id) => id !== m.id),
                        );
                      }}
                    />
                    <span>{m.name}</span>
                  </label>
                ))
              )}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createMutation.isPending}>
              Create Page
            </Button>
          </div>
        </form>
      </Modal>
    </AppLayout>
  );
}
