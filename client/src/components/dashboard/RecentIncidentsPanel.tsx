import { Link } from 'react-router-dom';
import { Clock, TriangleAlert } from 'lucide-react';
import type { IncidentRow, IncidentSeverity } from '../../types/dashboard';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Card } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { Skeleton } from '../ui/Skeleton';

interface RecentIncidentsPanelProps {
  incidents: IncidentRow[];
  loading?: boolean;
  previewBadge?: boolean;
}

const SEVERITY_TONE: Record<IncidentSeverity, BadgeTone> = {
  critical: 'danger',
  high: 'warning',
  medium: 'info',
  low: 'neutral',
};

function formatTime(iso: string): string {
  const diffMin = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffMin < 1440) return `${Math.floor(diffMin / 60)}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function RecentIncidentsPanel({
  incidents,
  loading = false,
  previewBadge = false,
}: RecentIncidentsPanelProps) {
  return (
    <Card padding="none" className="flex flex-col overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-5 py-4">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Recent incidents</h2>
          {previewBadge && <Badge tone="warning">Preview data</Badge>}
        </div>
        <span className="text-xs text-[var(--text-secondary)]">
          {loading ? 'Loading...' : `${incidents.length} items`}
        </span>
      </div>

      <div className="flex-1 p-5">
        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div
                key={`inc-skel-${idx}`}
                className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-3.5"
              >
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            ))}
          </div>
        ) : incidents.length === 0 ? (
          <EmptyState
            compact
            icon={<TriangleAlert className="h-5 w-5" />}
            title="No incidents reported"
            description="Recent incidents for this workspace will appear here."
          />
        ) : (
          <ul className="space-y-3">
            {incidents.map((incident) => (
              <li
                key={incident.id}
                className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-main)]/50 p-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="text-sm font-medium text-[var(--text-primary)]">
                    {previewBadge ? (
                      incident.title
                    ) : (
                      <Link className="hover:underline" to={'/incidents/' + incident.id}>
                        {incident.title}
                      </Link>
                    )}
                  </p>
                  <Badge tone={SEVERITY_TONE[incident.severity]} className="capitalize">
                    {incident.severity}
                  </Badge>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
                  <span>{incident.monitorName}</span>
                  <span className="capitalize">Status: {incident.status}</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    {formatTime(incident.startedAt)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
