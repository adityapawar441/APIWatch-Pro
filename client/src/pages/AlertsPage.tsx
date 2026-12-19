import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Plus, Trash2 } from 'lucide-react';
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
import { useAppSelector } from '../store/hooks';
import { hasWorkspacePermission } from '../utilities/permissions';

interface AlertRuleItem {
  id: string;
  name: string;
  condition: string;
  threshold: number;
  cooldownSeconds: number;
  enabled: boolean;
  channels: Array<{ type: string; target: string; enabled: boolean }>;
}

export function AlertsPage() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { workspaces, activeWorkspaceId } = useAppSelector((state) => state.auth);
  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeWorkspaceId) ?? workspaces[0] ?? null;
  const canManage = hasWorkspacePermission(activeWorkspace, 'monitor:create');

  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [condition, setCondition] = useState('status_down');
  const [threshold, setThreshold] = useState(1);
  const [target, setTarget] = useState('');
  const [channelType, setChannelType] = useState('email');

  const query = useQuery({
    queryKey: ['alertRules', activeWorkspace?.id],
    queryFn: async () => {
      const { data } = await axiosClient.get<{ items: AlertRuleItem[] }>('/alert-rules', {
        params: { workspaceId: activeWorkspace!.id },
      });
      return data.items;
    },
    enabled: Boolean(activeWorkspace?.id),
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      await axiosClient.post('/alert-rules', {
        workspaceId: activeWorkspace!.id,
        name: name.trim(),
        condition,
        threshold: Number(threshold),
        cooldownSeconds: 300,
        channels: target.trim()
          ? [{ type: channelType, target: target.trim(), enabled: true }]
          : [],
        enabled: true,
      });
    },
    onSuccess: () => {
      setOpen(false);
      setName('');
      setTarget('');
      void queryClient.invalidateQueries({ queryKey: ['alertRules'] });
      showToast({ tone: 'success', title: 'Alert rule created' });
    },
    onError: (err) => showToast({ tone: 'error', title: extractApiErrorMessage(err) }),
  });

  const toggleMutation = useMutation({
    mutationFn: async (rule: AlertRuleItem) => {
      await axiosClient.patch(`/alert-rules/${rule.id}`, { enabled: !rule.enabled });
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['alertRules'] }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await axiosClient.delete(`/alert-rules/${id}`);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['alertRules'] });
      showToast({ tone: 'success', title: 'Alert rule deleted' });
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) return;
    createMutation.mutate();
  };

  return (
    <AppLayout>
      <PageHeader
        title="Alert Rules"
        description="Configure alert conditions, cooldowns, and notification targets."
        actions={
          canManage && (
            <Button onClick={() => setOpen(true)} leftIcon={<Plus className="h-4 w-4" />}>
              New Alert Rule
            </Button>
          )
        }
      />

      <Card padding="none" className="overflow-hidden">
        {(query.data ?? []).length === 0 ? (
          <EmptyState
            icon={<BellRing className="h-5 w-5" />}
            title="No alert rules configured"
            description="Create a rule to notify your team when APIs go down or exceed latency thresholds."
          />
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {query.data!.map((rule) => (
              <li
                key={rule.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-[var(--text-primary)]">
                      {rule.name}
                    </span>
                    <Badge tone={rule.enabled ? 'success' : 'neutral'}>
                      {rule.enabled ? 'Enabled' : 'Disabled'}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    Condition: <span className="font-mono">{rule.condition}</span> · Threshold:{' '}
                    {rule.threshold} · Cooldown: {rule.cooldownSeconds}s
                  </p>
                </div>

                {canManage && (
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => toggleMutation.mutate(rule)}>
                      {rule.enabled ? 'Disable' : 'Enable'}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Delete rule"
                      onClick={() => deleteMutation.mutate(rule.id)}
                    >
                      <Trash2 className="h-4 w-4 text-rose-500" />
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Create Alert Rule">
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            label="Rule name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Production Downtime Alert"
            required
          />
          <Select
            label="Condition"
            value={condition}
            onChange={(e) => setCondition(e.target.value)}
            options={[
              { value: 'status_down', label: 'Monitor status is down' },
              { value: 'status_degraded', label: 'Monitor status is degraded' },
              { value: 'response_time_gt', label: 'Response time > threshold (ms)' },
              { value: 'consecutive_failures_gte', label: 'Consecutive failures >= threshold' },
              { value: 'error_rate_gt', label: 'Error rate > threshold (%)' },
            ]}
          />
          <Input
            label="Threshold"
            type="number"
            min={0}
            value={threshold}
            onChange={(e) => setThreshold(Number(e.target.value))}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Channel"
              value={channelType}
              onChange={(e) => setChannelType(e.target.value)}
              options={[
                { value: 'email', label: 'Email' },
                { value: 'slack', label: 'Slack' },
                { value: 'webhook', label: 'Webhook' },
              ]}
            />
            <Input
              label="Target (optional)"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              placeholder="oncall@company.com"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createMutation.isPending}>
              Create Rule
            </Button>
          </div>
        </form>
      </Modal>
    </AppLayout>
  );
}
