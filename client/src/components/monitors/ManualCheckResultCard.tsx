import { CheckCircle2, Clock, HardDrive, ShieldAlert, XCircle } from 'lucide-react';
import type { ManualCheckResult } from '../../types/monitor';
import { Badge, Card } from '../ui';

interface ManualCheckResultCardProps {
  result: ManualCheckResult;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function ManualCheckResultCard({ result }: ManualCheckResultCardProps) {
  const tone = !result.success ? 'danger' : result.degraded ? 'warning' : 'success';
  const label = !result.success ? 'Check failed' : result.degraded ? 'Slow response' : 'Healthy';

  return (
    <Card
      padding="md"
      className="border-l-4"
      style={{
        borderLeftColor:
          tone === 'success' ? '#22C55E' : tone === 'warning' ? '#F59E0B' : '#EF4444',
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {result.success && !result.degraded ? (
            <CheckCircle2 className="h-5 w-5 text-emerald-500" aria-hidden="true" />
          ) : result.degraded ? (
            <ShieldAlert className="h-5 w-5 text-amber-500" aria-hidden="true" />
          ) : (
            <XCircle className="h-5 w-5 text-rose-500" aria-hidden="true" />
          )}
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Manual Check Result
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              {new Date(result.checkedAt).toLocaleString()}
            </p>
          </div>
        </div>
        <Badge tone={tone}>{label}</Badge>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 py-2">
          <p className="text-[11px] text-[var(--text-secondary)]">HTTP Status</p>
          <p className="mt-0.5 text-sm font-semibold tabular-nums text-[var(--text-primary)]">
            {result.statusCode ?? 'No response'}
          </p>
        </div>
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 py-2">
          <p className="flex items-center gap-1 text-[11px] text-[var(--text-secondary)]">
            <Clock className="h-3 w-3" /> Response Time
          </p>
          <p className="mt-0.5 text-sm font-semibold tabular-nums text-[var(--text-primary)]">
            {result.responseTimeMs} ms
          </p>
        </div>
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 py-2">
          <p className="flex items-center gap-1 text-[11px] text-[var(--text-secondary)]">
            <HardDrive className="h-3 w-3" /> Response Size
          </p>
          <p className="mt-0.5 text-sm font-semibold tabular-nums text-[var(--text-primary)]">
            {formatBytes(result.responseSizeBytes)}
          </p>
        </div>
      </div>

      {result.errorMessage && (
        <div className="mt-3 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
          <strong className="uppercase">{result.errorType}:</strong> {result.errorMessage}
        </div>
      )}

      {result.assertionResults.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-xs font-medium text-[var(--text-secondary)]">Assertion Results</p>
          <ul className="space-y-1.5">
            {result.assertionResults.map((ar, idx) => (
              <li
                key={`${ar.type}-${idx}`}
                className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 py-1.5 text-xs"
              >
                {ar.passed ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                )}
                <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                  {ar.type}
                </span>
                <span className="text-[var(--text-primary)]">{ar.message}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
