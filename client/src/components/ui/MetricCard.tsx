import type { ReactNode } from 'react';
import { Card } from './Card';
import { Skeleton } from './Skeleton';

export interface MetricCardProps {
  label: string;
  value: string | number | null;
  icon?: ReactNode;
  helperText?: string;
  tone?: 'default' | 'success' | 'warning' | 'danger';
  loading?: boolean;
  unavailableLabel?: string;
}

const VALUE_TONE_CLASSES = {
  default: 'text-[var(--text-primary)]',
  success: 'text-emerald-600 dark:text-emerald-400',
  warning: 'text-amber-600 dark:text-amber-400',
  danger: 'text-rose-600 dark:text-rose-400',
} as const;

export function MetricCard({
  label,
  value,
  icon,
  helperText,
  tone = 'default',
  loading = false,
  unavailableLabel = 'No data yet',
}: MetricCardProps) {
  return (
    <Card padding="md" className="flex flex-col justify-between gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--text-secondary)]">{label}</span>
        {icon && (
          <span
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
            aria-hidden="true"
          >
            {icon}
          </span>
        )}
      </div>

      {loading ? (
        <div className="space-y-2 py-0.5">
          <Skeleton className="h-7 w-20" />
          <Skeleton className="h-3 w-28" />
        </div>
      ) : (
        <div>
          <p
            className={`text-2xl font-semibold tracking-tight tabular-nums ${
              value === null ? 'text-[var(--text-muted)]' : VALUE_TONE_CLASSES[tone]
            }`}
          >
            {value === null ? '—' : value}
          </p>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            {value === null ? unavailableLabel : helperText}
          </p>
        </div>
      )}
    </Card>
  );
}
