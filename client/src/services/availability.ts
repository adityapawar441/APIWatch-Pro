import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { axiosClient } from './axiosClient';
export function useResource<T>(workspaceId: string, url: string, enabled = true) {
  return useQuery({
    queryKey: ['availability', workspaceId, url],
    enabled: !!workspaceId && enabled,
    queryFn: async () => (await axiosClient.get<T>(url, { params: { workspaceId } })).data,
    refetchInterval: 30000,
  });
}
export function useSave(workspaceId: string) {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: async ({
      url,
      data = {},
      method = 'post',
    }: {
      url: string;
      data?: unknown;
      method?: string;
    }) => (await axiosClient.request({ url, data, method, params: { workspaceId } })).data,
    onSuccess: () => cache.invalidateQueries({ queryKey: ['availability', workspaceId] }),
  });
}
export const date = (s?: string) => (s ? new Date(s).toLocaleString() : '—');
export const box =
  'rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5 space-y-4 min-w-0';
export const line = 'flex flex-wrap items-center gap-3';
