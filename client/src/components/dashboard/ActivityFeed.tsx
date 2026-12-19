import { Activity, ArrowUpRight, CheckCircle2, Settings2, TriangleAlert } from 'lucide-react';
import { memo, useState } from 'react';
import type { ActivityRow } from '../../types/monitoring';
import { Card } from '../ui';

export const ActivityFeed = memo(function ActivityFeed({
  rows = [],
  detail = false,
}: {
  rows?: ActivityRow[];
  detail?: boolean;
}) {
  const [filter, setFilter] = useState(detail ? 'Status' : 'All');
  const [monitor, setMonitor] = useState('');
  const names = new Map(rows.map((r) => [r.monitorId, r.name]));
  const visible = rows.filter(
    (r) => (!monitor || r.monitorId === monitor) && (filter === 'All' || r.type === filter),
  );
  let routine = 0;
  const items = visible
    .filter(
      (r) => filter !== 'All' || r.type !== 'Check' || r.status !== 'passed' || ++routine <= 2,
    )
    .slice(0, 12);
  const style =
    'rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] px-2 py-1.5 text-xs';
  return (
    <Card padding="none">
      <div className="flex flex-wrap items-center gap-2 px-5 py-4">
        <h2 className="mr-auto flex items-center gap-2 text-sm font-semibold">
          <Activity className="size-4 text-indigo-400" />
          {detail ? 'Recent transitions' : 'Monitor activity'}
        </h2>
        {!detail && (
          <select
            className={style}
            aria-label="Activity monitor"
            value={monitor}
            onChange={(e) => setMonitor(e.target.value)}
          >
            <option value="">All monitors</option>
            {[...names].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        )}
        <select
          className={style}
          aria-label="Activity type"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          {['All', 'Status', 'Configuration', 'Incident', 'Check'].map((t) => (
            <option key={t} value={t}>
              {t === 'All' ? 'Highlights' : t}
            </option>
          ))}
        </select>
      </div>
      {!items.length && (
        <p className="px-5 pb-5 text-xs text-[var(--text-secondary)]">
          No matching activity in this window.
        </p>
      )}
      <ul>
        {items.map((r) => {
          const bad = r.status.endsWith(' detected') || ['down', 'failed'].includes(r.status);
          const recovered =
            r.status === 'operational' && ['degraded', 'down'].includes(r.previous ?? '');
          const Icon =
            r.type === 'Incident'
              ? TriangleAlert
              : bad || r.status === 'degraded'
                ? TriangleAlert
                : r.type === 'Configuration'
                  ? Settings2
                  : recovered
                    ? ArrowUpRight
                    : CheckCircle2;
          const description =
            r.type === 'Incident'
              ? r.status
              : r.type === 'Configuration'
                ? 'Monitor ' + r.status
                : r.type === 'Check'
                  ? r.source + ' check ' + r.status
                  : recovered
                    ? 'Recovered · operational'
                    : r.status === 'down'
                      ? 'Became unavailable'
                      : 'Became ' + r.status;
          return (
            <li
              key={r.id}
              className="flex flex-wrap items-center gap-3 border-t border-[var(--border-subtle)] px-5 py-3 text-xs"
            >
              <Icon
                className={
                  'size-4 ' +
                  (bad
                    ? 'text-rose-500'
                    : r.status === 'degraded'
                      ? 'text-amber-500'
                      : r.type === 'Configuration'
                        ? 'text-indigo-400'
                        : 'text-emerald-500')
                }
              />
              <strong className="min-w-28 max-w-60 truncate">{r.name}</strong>
              <span className="first-letter:uppercase">
                {description}
                {r.type === 'Status' ? ' · ' + r.source : ''}
              </span>
              <time dateTime={r.at} className="ml-auto font-mono text-[var(--text-secondary)]">
                {new Date(r.at).toLocaleString()}
              </time>
            </li>
          );
        })}
      </ul>
    </Card>
  );
});
