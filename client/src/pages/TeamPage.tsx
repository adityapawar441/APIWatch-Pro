import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2, UserPlus, Users } from 'lucide-react';
import { useState, type FormEvent } from 'react';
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
import { listWorkspaceMembersRequest } from '../services/workspaceService';
import { useAppSelector } from '../store/hooks';
import type { WorkspaceRole } from '../types/auth';
import { hasWorkspacePermission } from '../utilities/permissions';

export function TeamPage() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { workspaces, activeWorkspaceId } = useAppSelector((state) => state.auth);
  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeWorkspaceId) ?? workspaces[0] ?? null;
  const canManage = hasWorkspacePermission(activeWorkspace, 'member:manage');

  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Exclude<WorkspaceRole, 'owner'>>('developer');

  const query = useQuery({
    queryKey: ['workspaceMembers', activeWorkspace?.id],
    queryFn: () => listWorkspaceMembersRequest(activeWorkspace!.id),
    enabled: Boolean(activeWorkspace?.id),
  });

  const addMutation = useMutation({
    mutationFn: async () => {
      await axiosClient.post(`/workspaces/${activeWorkspace!.id}/members`, {
        email: email.trim(),
        role,
      });
    },
    onSuccess: () => {
      setOpen(false);
      setEmail('');
      void queryClient.invalidateQueries({ queryKey: ['workspaceMembers'] });
      showToast({ tone: 'success', title: 'Team member added' });
    },
    onError: (err) => showToast({ tone: 'error', title: extractApiErrorMessage(err) }),
  });

  const removeMutation = useMutation({
    mutationFn: async (memberId: string) => {
      await axiosClient.delete(`/workspaces/${activeWorkspace!.id}/members/${memberId}`);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['workspaceMembers'] });
      showToast({ tone: 'success', title: 'Member removed' });
    },
    onError: (err) => showToast({ tone: 'error', title: extractApiErrorMessage(err) }),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    addMutation.mutate();
  };

  return (
    <AppLayout>
      <PageHeader
        title="Team Members"
        description="Manage workspace access and role-based permissions with anti-escalation checks."
        actions={
          canManage && (
            <Button onClick={() => setOpen(true)} leftIcon={<UserPlus className="h-4 w-4" />}>
              Add Member
            </Button>
          )
        }
      />

      <Card padding="none" className="overflow-hidden">
        {(query.data ?? []).length === 0 ? (
          <EmptyState
            icon={<Users className="h-5 w-5" />}
            title="No team members loaded"
            description="Members authorized for this workspace appear here."
          />
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {query.data!.map((m) => (
              <li
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
              >
                <div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">{m.name}</p>
                  <p className="text-xs text-[var(--text-secondary)]">{m.email}</p>
                </div>
                <div className="flex items-center gap-3">
                  <Badge tone={m.role === 'owner' ? 'success' : 'info'} className="capitalize">
                    {m.role}
                  </Badge>
                  {canManage && m.role !== 'owner' && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${m.name}`}
                      onClick={() => removeMutation.mutate(m.id)}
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

      <Modal open={open} onClose={() => setOpen(false)} title="Add Workspace Member">
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            label="Registered user email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="teammate@company.com"
            required
          />
          <Select
            label="Role"
            value={role}
            onChange={(e) => setRole(e.target.value as Exclude<WorkspaceRole, 'owner'>)}
            options={[
              ...(activeWorkspace?.role === 'owner' ? [{ value: 'admin', label: 'Admin' }] : []),
              { value: 'developer', label: 'Developer' },
              { value: 'viewer', label: 'Viewer' },
            ]}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={addMutation.isPending}>
              Add Member
            </Button>
          </div>
        </form>
      </Modal>
    </AppLayout>
  );
}
