import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { Activity } from 'lucide-react';
import { API_BASE_URL } from '../services/apiClient';
import { date, line } from '../services/availability';
type Day = {
  date: string;
  checks: number;
  uptime: number | null;
  downtime: number | null;
  coverage: number | null;
  incidents: string[];
  maintenance: boolean;
};
export type Snapshot = {
  name: string;
  theme: string;
  logoUrl: string;
  organizationName: string;
  description: string;
  primaryColor: string;
  overallStatus: string;
  updatedAt: string;
  services: { name: string; group: string; status: string; history: Day[] }[];
  maintenance: {
    title: string;
    description: string;
    start: string;
    end: string;
    status: string;
    impact: string;
    services: string[];
  }[];
  incidents: {
    title: string;
    service: string;
    stage: string;
    timeline: { stage: string; description: string; at: string }[];
  }[];
};
function History({ days }: { days: Day[] }) {
  const [focus, set] = useState('');
  if (!days.length) return null;
  const count = days.reduce((n, d) => n + d.checks, 0);
  return (
    <div className="mt-4">
      <p className="mb-2 text-xs opacity-80">
        {count.toLocaleString()} observed checks · {days.length} days
      </p>
      <div className="flex gap-px">
        {days.map((d) => {
          const label = [
            d.date,
            d.uptime === null ? 'No observations' : d.uptime + '% uptime',
            d.checks + ' checks',
            'Estimated downtime ' + (d.downtime === null ? 'unknown' : d.downtime + 's'),
            'Coverage ' + (d.coverage === null ? 'unknown' : d.coverage + '%'),
            ...d.incidents,
            d.maintenance ? 'Maintenance' : '',
          ]
            .filter(Boolean)
            .join(' · ');
          return (
            <button
              type="button"
              aria-label={label}
              key={d.date}
              onFocus={() => set(label)}
              onMouseEnter={() => set(label)}
              onClick={() => set(label)}
              className={
                'min-w-0 flex-1 h-8 rounded-sm hover:opacity-70 ' +
                (d.maintenance
                  ? 'bg-blue-500'
                  : d.uptime === null
                    ? 'bg-slate-400'
                    : d.uptime === 100
                      ? 'bg-emerald-500'
                      : d.uptime === 0
                        ? 'bg-rose-500'
                        : 'bg-amber-500')
              }
            />
          );
        })}
      </div>
      <p className="text-xs mt-2 opacity-80" aria-live="polite">
        {focus || days[0].date + ' — Today · UTC · Select a day for details'}
      </p>
    </div>
  );
}
export function StatusView({ data: p }: { data: Snapshot }) {
  const dark = p.theme === 'dark';
  const panel =
    'rounded-2xl border p-5 ' +
    (dark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white');
  const good = p.overallStatus === 'All systems operational';
  return (
    <div
      className={
        'min-h-screen [overflow-wrap:anywhere] text-sm ' +
        (dark ? 'bg-slate-950 text-slate-100' : 'bg-slate-50 text-slate-900')
      }
      style={{ borderTop: '5px solid ' + p.primaryColor }}
    >
      <div className="mx-auto max-w-4xl space-y-6 px-4 py-10 sm:px-8">
        <div className={line}>
          {p.logoUrl ? (
            <img
              referrerPolicy="no-referrer"
              className="h-10 w-10 object-contain"
              src={p.logoUrl}
              alt=""
            />
          ) : (
            <Activity style={{ color: p.primaryColor }} />
          )}
          <strong>{p.organizationName}</strong>
        </div>
        <h1 className="text-3xl font-bold tracking-tight">{p.name}</h1>
        <p>{p.description}</p>
        <div className={panel + ' flex items-center gap-3 text-lg font-semibold'}>
          <span
            className={
              'h-3 w-3 rounded-full ' +
              (good
                ? 'bg-emerald-500'
                : p.overallStatus.includes('outage')
                  ? 'bg-rose-500'
                  : 'bg-amber-500')
            }
          />
          {p.overallStatus}
        </div>
        {[...new Set(p.services.map((s) => s.group))].map((group) => (
          <section key={group} className={panel}>
            <h2 className="font-semibold text-lg">{group || 'Services'}</h2>
            {p.services
              .filter((s) => s.group === group)
              .map((s) => (
                <article key={s.name} className="mt-5">
                  <div className={line}>
                    <strong className="mr-auto">{s.name}</strong>
                    <span className="capitalize">{s.status}</span>
                  </div>
                  <History days={s.history} />
                </article>
              ))}
          </section>
        ))}
        {[false, true]
          .filter((past) => !past || p.incidents.some((v) => v.stage === 'Resolved'))
          .map((past) => (
            <section className="space-y-3" key={String(past)}>
              <h2 className="font-semibold text-lg">
                {past ? 'Past incidents' : 'Active incidents'}
              </h2>
              {!past && !p.incidents.some((v) => v.stage !== 'Resolved') && (
                <p>No active public announcements.</p>
              )}
              {p.incidents
                .filter((v) => (v.stage === 'Resolved') === past)
                .map((v, i) => (
                  <article key={i} className={panel}>
                    <strong>
                      {v.title} · {v.service}
                    </strong>
                    {v.timeline.map((u) => (
                      <p key={u.at} className="mt-3">
                        {date(u.at)} · {u.stage} — {u.description}
                      </p>
                    ))}
                  </article>
                ))}
            </section>
          ))}
        {p.maintenance.length > 0 && <h2 className="text-lg font-semibold">Maintenance</h2>}
        {p.maintenance.map((w, i) => (
          <article key={i} className={panel}>
            <strong>
              {w.title} · {w.status}
            </strong>
            <p>
              {date(w.start)} — {date(w.end)}
            </p>
            <p>
              {w.services.join(', ')} · {w.impact}
            </p>
            <p>{w.description}</p>
          </article>
        ))}
        <footer className="text-xs opacity-80">
          Updated {date(p.updatedAt)} · Powered by APIWatch Pro
        </footer>
      </div>
    </div>
  );
}
export function PublicStatusPage() {
  const { slug } = useParams();
  const q = useQuery({
    queryKey: ['public', slug],
    queryFn: async () => {
      const res = await fetch(API_BASE_URL + '/public/status/' + encodeURIComponent(slug ?? ''), {
        credentials: 'omit',
        cache: 'no-store',
      });
      if (!res.ok) throw Error('Unavailable');
      return (await res.json()).statusPage as Snapshot;
    },
    refetchInterval: 20000,
    retry: false,
    gcTime: 0,
  });
  return q.data && !q.error ? (
    <StatusView data={q.data} />
  ) : (
    <main className="p-12 text-center">
      {q.isLoading ? 'Loading status…' : 'Status page unavailable'}
    </main>
  );
}
