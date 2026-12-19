import type { ReactNode } from 'react';
import { Card } from './Card';
import { Skeleton } from './Skeleton';

export interface ChartCardProps {
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  actions?: ReactNode;
  loading?: boolean;
  children: ReactNode;
  className?: string;
}

export function ChartCard({
  title,
  subtitle,
  badge,
  actions,
  loading = false,
  children,
  className = '',
}: ChartCardProps) {
  return (
    <Card padding="none" className={`flex flex-col overflow-hidden ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border-subtle)] px-5 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h2>
            {badge}
          </div>
          {subtitle && <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{subtitle}</p>}
        </div>
        {actions}
      </div>
      <div className="min-h-[260px] flex-1 p-5">
        {loading ? (
          <div className="flex h-[220px] flex-col justify-end gap-3">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-[180px] w-full" />
          </div>
        ) : (
          children
        )}
      </div>
    </Card>
  );
}
