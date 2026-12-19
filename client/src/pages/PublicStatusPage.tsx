import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, ShieldAlert, TriangleAlert } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';
import { Badge, Card, Skeleton, StatusIndicator } from '../components/ui';
import { apiRequest } from '../services/apiClient';
import type { MonitorStatus } from '../types/dashboard';

interface PublicStatusResponse {
  statusPage: {
    name: string;
    slug: string;
    description: string;
    overallStatus: 'operational' | 'degraded_performance' | 'major_outage';
    services: Array<{
      name: string;
      status: MonitorStatus;
      lastCheckedAt: string | null;
      lastResponseTimeMs: number | null;
    }>;
    activeIncidents: Array<{
      title: string;
      severity: string;
      status: string;
      startedAt: string;
    }>;
  };
}

export function PublicStatusPage() {
  const { slug } = useParams<{ slug: string }>();

  const query = useQuery({
    queryKey: ['publicStatus', slug],
    queryFn: () => apiRequest<PublicStatusResponse>(`/public/status/${slug}`),
    enabled: Boolean(slug),
    refetchInterval: 30_000,
  });

  const page = query.data?.statusPage;

  return (
    <div className="min-h-screen bg-[var(--bg-main)] px-5 py-10 text-[var(--text-primary)]">
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="flex items-center gap-3">
          <BrandMark variant="solid" size="sm" />
          <span className="text-base font-semibold">APIWatch Pro</span>
        </header>

        {query.isLoading ? (
          <Card padding="lg" className="space-y-4">
            <Skeleton className="h-8 w-1/2" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </Card>
        ) : query.isError || !page ? (
          <Card padding="lg" className="text-center">
            <h1 className="text-lg font-semibold">Status page not found</h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              This status page may be unpublished or does not exist.
            </p>
          </Card>
        ) : (
          <>
            <div>
              <h1 className="text-3xl font-bold tracking-tight">{page.name}</h1>
              {page.description && (
                <p className="mt-1 text-sm text-[var(--text-secondary)]">{page.description}</p>
              )}
            </div>

            <div
              className={`flex items-center gap-3 rounded-xl border px-5 py-4 text-sm font-medium ${
                page.overallStatus === 'operational'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
                  : page.overallStatus === 'degraded_performance'
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-500'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-500'
              }`}
            >
              {page.overallStatus === 'operational' ? (
                <CheckCircle2 className="h-5 w-5" />
              ) : page.overallStatus === 'degraded_performance' ? (
                <TriangleAlert className="h-5 w-5" />
              ) : (
                <ShieldAlert className="h-5 w-5" />
              )}
              <span>
                {page.overallStatus === 'operational'
                  ? 'All systems operational'
                  : page.overallStatus === 'degraded_performance'
                    ? 'Partial degraded performance'
                    : 'Active service disruption'}
              </span>
            </div>

            <Card padding="none" className="overflow-hidden">
              <div className="border-b border-[var(--border-subtle)] px-5 py-3 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Services
              </div>
              <ul className="divide-y divide-[var(--border-subtle)]">
                {page.services.map((svc, idx) => (
                  <li key={idx} className="flex items-center justify-between px-5 py-4 text-sm">
                    <span className="font-medium">{svc.name}</span>
                    <div className="flex items-center gap-4">
                      {svc.lastResponseTimeMs !== null && (
                        <span className="text-xs tabular-nums text-[var(--text-secondary)]">
                          {svc.lastResponseTimeMs} ms
                        </span>
                      )}
                      <StatusIndicator status={svc.status} />
                    </div>
                  </li>
                ))}
              </ul>
            </Card>

            {page.activeIncidents.length > 0 && (
              <Card padding="md" className="space-y-3">
                <h2 className="text-sm font-semibold">Active Incidents</h2>
                {page.activeIncidents.map((inc, idx) => (
                  <div
                    key={idx}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/25 bg-rose-500/5 px-3.5 py-2.5 text-xs"
                  >
                    <span className="font-medium">{inc.title}</span>
                    <Badge tone="danger" className="capitalize">
                      {inc.status}
                    </Badge>
                  </div>
                ))}
              </Card>
            )}
          </>
        )}
      </div>
    </div>
  );
}
