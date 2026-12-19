import { useQuery } from '@tanstack/react-query';
import { axiosClient } from '../../services/axiosClient';
import type { IncidentSeverity, IncidentStatus } from '../../../../server/src/types/incidents';
export type Choice = { id: string; name: string };
export type Options = { monitors: Choice[]; responders: Choice[] };
export type Incident = {
  id: string;
  incidentNumber: string;
  title: string;
  monitorName: string;
  monitorId: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  assignedTo: string | null;
  startedAt: string;
  durationMs: number | null;
  version: number;
  isDemo: boolean;
  source: string;
  incidentType: string;
};
export const postFields = {
  resolutionSummary: 'Resolution summary',
  rootCause: 'Confirmed root cause',
  correctiveActions: 'Corrective actions',
  preventiveActions: 'Preventive actions',
  followUp: 'Follow-up notes',
};
export type Detail = Incident &
  Partial<Record<keyof typeof postFields, string>> & {
    description: string;
    failureReason: string;
    investigation: string;
    detectedAt: string;
    acknowledgedAt: string;
    investigatingAt: string;
    recoveredAt: string;
    resolvedAt: string;
    closedAt: string;
    failureCount: number;
    recoveryCount: number;
    timeline: {
      _id: string;
      event: string;
      actorId: string;
      timestamp: string;
      message: string;
      evidence?: { classification: string; responseTimeMs: number; statusCode: number | null };
    }[];
    logs: {
      _id: string;
      checkedAt: string;
      success: boolean;
      responseTimeMs: number;
      statusCode: number | null;
      errorType: string;
    }[];
    related: { _id: string; title: string; status: string }[];
  };
export function useIncidents<T>(
  workspaceId: string,
  path: string,
  filters: Record<string, string | number> = {},
) {
  return useQuery({
    queryKey: ['incidents', workspaceId, path, filters],
    queryFn: async () =>
      (await axiosClient.get<T>('/incidents' + path, { params: { workspaceId, ...filters } })).data,
    refetchInterval: 30000,
  });
}
export const field =
  'min-w-0 max-w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-500';
export const muted = 'text-xs text-[var(--text-secondary)]';
export const label = (s: string) =>
  s
    .replaceAll('_', ' ')
    .replaceAll('-', ' ')
    .replace(/^(http|api|dns|tls)\b|^./, (c) => c.toUpperCase());
export function elapsed(ms: number | null) {
  if (ms == null) return '—';
  if (ms < 1000) return Math.max(0, Math.round(ms)) + ' ms';
  const s = Math.floor(ms / 1000),
    m = Math.floor(s / 60),
    h = Math.floor(m / 60);
  return h ? h + 'h ' + (m % 60) + 'm' : m ? m + 'm ' + (s % 60) + 's' : s + 's';
}
export const date = (value: string) => (value ? new Date(value).toLocaleString() : '—');
export const nameOf = (choices: Choice[], id: string | null) =>
  id ? (choices.find((c) => c.id === id)?.name ?? 'Former member') : 'Unassigned';
