import { Link } from 'react-router-dom';
import { BarChart, Bar, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Activity, AlarmClock, CheckCircle2, Clock3, Siren, TriangleAlert } from 'lucide-react';
import { Card } from '../ui';
import { elapsed, label, muted, useIncidents, type Choice } from './data';
type Group = { _id: string; count: number };
export type Stats = {
  total: number;
  active: number;
  critical: number;
  closed: number;
  resolved: number;
  recurrence: number;
  ack: number | null;
  recovery: number | null;
  duration: number | null;
  detection: number | null;
  downtime: number | null;
  ackSamples: number;
  recoverySamples: number;
  durationSamples: number;
  detectionSamples: number;
  downtimeSamples: number;
  severity: Group[];
  activeSeverity: Group[];
  types: Group[];
  frequency: Group[];
  monitors: Group[];
  trend: (Group & { mttr: number })[];
  recoveries: { incidentNumber: string; recovery: number }[];
  recent: { _id: string; incidentNumber: string; title: string }[];
};
export function Metrics({ data: d }: { data: Stats }) {
  const cards = [
    {
      name: 'Active incidents',
      value: d.active,
      icon: Siren,
      color: 'text-amber-500',
      hint: d.total + ' total',
    },
    {
      name: 'Critical incidents',
      value: d.critical,
      icon: TriangleAlert,
      color: 'text-rose-500',
      hint: 'Active only',
    },
    {
      name: 'Resolved incidents',
      value: d.resolved,
      icon: CheckCircle2,
      color: 'text-emerald-500',
      hint: d.closed + ' closed separately',
    },
    {
      name: 'Mean time to recover',
      value: elapsed(d.recovery),
      icon: Activity,
      color: 'text-indigo-400',
      n: d.recoverySamples,
    },
    {
      name: 'Estimated downtime',
      value: elapsed(d.downtime),
      icon: Clock3,
      color: 'text-sky-500',
      n: d.downtimeSamples,
    },
    {
      name: 'Mean time to acknowledge',
      value: elapsed(d.ack),
      icon: AlarmClock,
      color: 'text-violet-400',
      n: d.ackSamples,
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
      {cards.map(({ name, value, icon: Icon, color, hint, n }) => (
        <Card key={name} padding="none">
          <div className="p-4">
            <div className={muted + ' flex items-start justify-between gap-1'}>
              {name}
              <Icon className={'size-4 shrink-0 ' + color} />
            </div>
            <div className={'my-2 text-2xl font-semibold tabular-nums ' + color}>{value}</div>
            <p className={muted}>
              {hint ?? (n ? n + (n === 1 ? ' sample' : ' samples') : 'No samples')}
            </p>
          </div>
        </Card>
      ))}
    </div>
  );
}
export function IncidentOverview({ workspaceId }: { workspaceId: string }) {
  const { data: d, error } = useIncidents<Stats>(workspaceId, '/summary');
  if (!d) return error ? <p>Incident summary unavailable</p> : null;
  return (
    <section className="mt-5 space-y-3">
      <Link className="font-semibold" to="/incidents">
        Incident response · All time ↗
      </Link>
      <Metrics data={d} />
      <Card>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <h3>Active by severity</h3>
            <p className={muted}>
              {d.activeSeverity.map((r) => label(r._id) + ' ' + r.count).join(' · ') ||
                'No active incidents'}
            </p>
          </div>
          <div>
            <h3>Recently resolved</h3>
            {d.recent.map((r) => (
              <Link
                key={r._id}
                className="block truncate text-sm text-indigo-400"
                to={'/incidents/' + r._id}
              >
                {r.incidentNumber} · {r.title}
              </Link>
            ))}
            {!d.recent.length && <p className={muted}>No resolutions recorded</p>}
          </div>
        </div>
      </Card>
    </section>
  );
}
export function Chart({
  title,
  rows,
  color = '#818cf8',
  unit = 'incidents',
}: {
  title: string;
  rows: { name: string; value: number }[];
  color?: string;
  unit?: string;
}) {
  return (
    <Card padding="none">
      <div className="min-w-0 p-4">
        <h3 className="mb-4 text-sm font-semibold">{title}</h3>
        {rows.length ? (
          <ResponsiveContainer width="100%" height={180}>
            <BarChart data={rows}>
              <CartesianGrid
                vertical={false}
                stroke="var(--border-default)"
                strokeDasharray="4 4"
              />
              <XAxis
                dataKey="name"
                tick={{ fontSize: 10, fill: 'var(--text-secondary)' }}
                tickFormatter={(s) => String(s).slice(0, 16)}
                minTickGap={20}
              />
              <YAxis
                domain={unit === 'success' ? [0, 1] : [0, 'auto']}
                ticks={unit === 'success' ? [0, 1] : undefined}
                tickFormatter={unit === 'success' ? (v) => (v ? 'Up' : 'Down') : undefined}
                width={42}
                tick={{ fontSize: 10, fill: 'var(--text-secondary)' }}
                allowDecimals={false}
              />
              <Tooltip
                cursor={{ fill: 'var(--bg-hover)' }}
                contentStyle={{
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-default)',
                  borderRadius: 10,
                  fontSize: 12,
                }}
              />
              <Bar name={unit} dataKey="value" fill={color} radius={[4, 4, 0, 0]} maxBarSize={44} />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <div className={muted + ' grid h-28 place-items-center'}>No matching samples</div>
        )}
      </div>
    </Card>
  );
}
export function Trends({ data: d, monitors }: { data: Stats; monitors: Choice[] }) {
  const series = (groups: Group[]) =>
    groups.map((g) => ({
      name: /^\d{4}-/.test(g._id) ? g._id : label(g._id ?? 'Unknown'),
      value: g.count,
    }));
  return (
    <section className="space-y-3">
      <h2 className="font-semibold">Incident analytics</h2>
      <p className={muted}>
        Mean detection {elapsed(d.detection)} (n={d.detectionSamples}) · Average duration{' '}
        {elapsed(d.duration)} (n={d.durationSamples}) · Repeat incidents {d.recurrence} · Dates in
        UTC
      </p>
      <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
        <Chart title="Incidents by day" rows={series(d.frequency)} />
        <Chart title="Severity distribution" color="#fb7185" rows={series(d.severity)} />
        <Chart
          title="Incidents by API"
          color="#38bdf8"
          rows={d.monitors.map((r) => ({
            name: monitors.find((m) => m.id === r._id)?.name ?? 'Removed API',
            value: r.count,
          }))}
        />
        <Chart
          title="Recovery duration · Latest 60"
          unit="ms"
          color="#34d399"
          rows={d.recoveries.map((r) => ({ name: r.incidentNumber, value: r.recovery }))}
        />
        <Chart title="Failure categories" color="#f59e0b" rows={series(d.types)} />
        <Chart
          title="Daily MTTR"
          unit="ms"
          rows={d.trend.map((r) => ({
            name: r._id + ' · n=' + r.count,
            value: Math.round(r.mttr),
          }))}
        />
      </div>
    </section>
  );
}
