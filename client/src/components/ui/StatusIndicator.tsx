import type { MonitorStatus } from '../../types/dashboard';

export interface StatusIndicatorProps {
  status: MonitorStatus;
  showLabel?: boolean;
}

const STATUS_META: Record<MonitorStatus, { label: string; dot: string; text: string }> = {
  operational: {
    label: 'Operational',
    dot: 'bg-emerald-500',
    text: 'text-emerald-600 dark:text-emerald-400',
  },
  degraded: {
    label: 'Degraded',
    dot: 'bg-amber-500',
    text: 'text-amber-600 dark:text-amber-400',
  },
  down: {
    label: 'Down',
    dot: 'bg-rose-500',
    text: 'text-rose-600 dark:text-rose-400',
  },
  pending: {
    label: 'Pending',
    dot: 'bg-indigo-400',
    text: 'text-indigo-600 dark:text-indigo-400',
  },
  paused: {
    label: 'Paused',
    dot: 'bg-slate-400',
    text: 'text-[var(--text-secondary)]',
  },
};

export function StatusIndicator({ status, showLabel = true }: StatusIndicatorProps) {
  const meta = STATUS_META[status];
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span className={`h-2 w-2 rounded-full ${meta.dot}`} aria-hidden="true" />
      {showLabel && <span className={`text-xs font-medium ${meta.text}`}>{meta.label}</span>}
    </span>
  );
}
