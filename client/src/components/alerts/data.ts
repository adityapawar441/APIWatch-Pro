import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { axiosClient, extractApiErrorMessage } from '../../services/axiosClient';
import { useToast } from '../ui';
import type { Channel, Trigger, ruleSchema } from '../../../../server/src/types/alerts';
import type { z } from 'zod';
export type Choice = { id: string; name: string };
export type Options = { users: Choice[]; monitors: Choice[]; smtp: boolean; cooldown: number };
export type Destination = Choice & {
  channelType: Channel;
  enabled: boolean;
  eventTypes: Trigger[];
  verificationStatus: string;
  lastTestedAt?: string;
  lastDeliveryStatus?: string;
};
export type Rule = z.output<typeof ruleSchema> & {
  id: string;
  lastTriggeredAt?: string;
  condition: string;
};
export type Setup = Options & {
  channels: Destination[];
  workspaceId: string;
  admin: boolean;
  edit: boolean;
};
export const channelNames = {
  email: 'Email',
  in_app: 'In-app',
  webhook: 'Custom webhook',
  slack: 'Slack',
};
export const field =
  'mt-1 block w-full min-w-0 rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500';
export const muted = 'text-xs text-[var(--text-secondary)]';
export const line = 'border-t border-[var(--border-default)] p-4 text-sm';
export const when = (s?: string) => (s ? new Date(s).toLocaleString() : '—');
export function useData<T>(
  workspaceId: string,
  path: string,
  filters: Record<string, string | number> = {},
) {
  const params = Object.fromEntries(
    Object.entries({ workspaceId, ...filters }).filter(([, v]) => v !== ''),
  );
  return useQuery({
    queryKey: [path === '/notifications' ? 'notifications' : 'alerts', workspaceId, path, params],
    queryFn: async () => (await axiosClient.get<T>(path, { params })).data,
    refetchInterval: 30000,
  });
}
export function useSave(workspaceId: string, close?: () => void) {
  const client = useQueryClient();
  const { showToast } = useToast();
  return useMutation({
    mutationFn: async ({
      url,
      method = 'POST',
      data,
    }: {
      url: string;
      method?: string;
      data?: unknown;
    }) => axiosClient.request({ url, method, data, params: { workspaceId } }),
    onSuccess: (_, v) => {
      for (const key of ['alerts', 'notifications', 'auditLogs'])
        void client.invalidateQueries({ queryKey: [key, workspaceId] });
      close?.();
      if (!v.url.startsWith('/notifications'))
        showToast({
          tone: 'success',
          title: /\/(test|retry)$/.test(v.url) ? 'Delivery requested' : 'Saved',
        });
    },
    onError: (e) => showToast({ tone: 'error', title: extractApiErrorMessage(e) }),
  });
}
export type Page<T> = { items: T[]; pagination: { total: number; totalPages: number } };
