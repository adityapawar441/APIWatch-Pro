import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Columns3, List, Plus, SlidersHorizontal } from 'lucide-react';
import {
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  INCIDENT_TYPES,
} from '../../../server/src/types/incidents';
import { Badge, Button, Card, Pagination } from '../components/ui';
import { AppLayout } from '../layouts/AppLayout';
import { useAppSelector } from '../store/hooks';
import { hasWorkspacePermission } from '../utilities/permissions';
import { extractApiErrorMessage } from '../services/axiosClient';
import {
  date,
  elapsed,
  field,
  label,
  muted,
  nameOf,
  postFields,
  useIncidents,
  type Incident,
  type Detail,
  type Options,
} from '../components/incidents/data';
import { Editor, Responses, type Dialog } from '../components/incidents/IncidentActions';
import { Metrics, Chart, Trends, type Stats } from '../components/incidents/IncidentMetrics';

type Context = {
  workspaceId: string;
  manage: boolean;
  options: Options;
  open: (d: Dialog) => void;
};
const tone = { critical: 'danger', high: 'warning', medium: 'info', low: 'neutral' } as const;
function Tags({ item: r }: { item: Incident }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge tone={tone[r.severity]}>{label(r.severity)}</Badge>
      <Badge tone={r.status === 'resolved' ? 'success' : 'neutral'}>{label(r.status)}</Badge>
      {r.isDemo && <Badge>Demo</Badge>}
    </div>
  );
}
const duration = (r: Incident) => elapsed(r.durationMs ?? Date.now() - Date.parse(r.startedAt));
function Queue({ workspaceId, manage, options, open, workspace }: { workspace: string } & Context) {
  const [filters, set] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [board, showBoard] = useState(false);
  const [more, expand] = useState(false);
  const [search, searchFor] = useState('');
  function change(k: string, v: string) {
    const next = { ...filters };
    if (v) next[k] = v;
    else delete next[k];
    setPage(1);
    set(next);
  }
  const query = useIncidents<{
    items: Incident[];
    pagination: { total: number; totalPages: number };
  }>(workspaceId, '', { ...filters, page, limit: 15 });
  const stats = useIncidents<Stats>(workspaceId, '/analytics', filters);
  const select = (key: string, title: string, values: readonly string[] | Options['monitors']) => (
    <select
      aria-label={title}
      className={field}
      value={filters[key] ?? ''}
      onChange={(e) => change(key, e.target.value)}
    >
      <option value="">{title}</option>
      {values.map((v) =>
        typeof v === 'string' ? (
          <option key={v} value={v}>
            {label(v)}
          </option>
        ) : (
          <option key={v.id} value={v.id}>
            {v.name}
          </option>
        ),
      )}
    </select>
  );
  function row(r: Incident) {
    return (
      <article
        key={r.id}
        className={
          'grid items-center gap-3 border-b border-[var(--border-default)] p-4 text-sm last:border-none ' +
          (board
            ? 'rounded-xl bg-[var(--bg-card)]'
            : 'xl:grid-cols-[minmax(0,2fr)_1.5fr_1fr_1fr_8rem]')
        }
      >
        <Link className="min-w-0 break-words hover:text-indigo-400" to={'/incidents/' + r.id}>
          <span className="font-mono text-xs text-indigo-400">{r.incidentNumber}</span>
          <strong className="my-1 block font-medium">{r.title}</strong>
          <span className={muted}>
            {r.monitorName} · {label(r.incidentType)}
          </span>
        </Link>
        <Tags item={r} />
        <span className="truncate">{nameOf(options.responders, r.assignedTo)}</span>
        <div>
          {duration(r)}
          <p className={muted}>{date(r.startedAt)}</p>
        </div>
        <Responses item={r} manage={manage} open={open} />
      </article>
    );
  }
  const result = query.data;
  return (
    <div className="min-w-0 space-y-5">
      <header className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-2xl font-semibold tracking-tight">Incident Management</h1>
          <p className={muted + ' mt-1'}>
            {workspace} · Track, investigate and resolve service disruptions
          </p>
        </div>
        <select
          aria-label="Created within"
          className={field}
          value={filters.from ?? ''}
          onChange={(e) => change('from', e.target.value)}
        >
          <option value="">All time</option>
          {[1, 7, 30, 90].map((n) => (
            <option
              key={n}
              value={new Date(new Date().setHours(0, 0, 0, 0) - (n - 1) * 86400000).toISOString()}
            >
              {n === 1 ? 'Today' : 'Last ' + n + ' days'}
            </option>
          ))}
        </select>
        {manage && (
          <Button leftIcon={<Plus size={16} />} onClick={() => open({ action: 'create' })}>
            Create Incident
          </Button>
        )}
      </header>
      {stats.data ? (
        <Metrics data={stats.data} />
      ) : stats.error ? (
        <p>Metrics unavailable</p>
      ) : (
        <p>Loading metrics…</p>
      )}
      <Card padding="none">
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap gap-1">
            {['', 'active', 'resolved', 'closed'].map((s) => (
              <Button
                key={s}
                size="sm"
                variant={(filters.status ?? '') === s ? 'secondary' : 'ghost'}
                aria-pressed={(filters.status ?? '') === s}
                onClick={() => change('status', s)}
              >
                {s ? label(s) : 'All incidents'}
              </Button>
            ))}
            <div className="ml-auto flex">
              <Button
                size="sm"
                aria-label="Table"
                variant={board ? 'ghost' : 'secondary'}
                onClick={() => showBoard(false)}
              >
                <List size={16} />
              </Button>
              <Button
                size="sm"
                aria-label="Board"
                variant={board ? 'secondary' : 'ghost'}
                onClick={() => showBoard(true)}
              >
                <Columns3 size={16} />
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <form
              className="flex min-w-0 flex-1 basis-56 gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                change('search', search.trim());
              }}
            >
              <input
                aria-label="Incident search"
                maxLength={100}
                className={field + ' flex-1'}
                placeholder="Title or INC-0001"
                type="search"
                value={search}
                onChange={(e) => {
                  searchFor(e.target.value);
                  if (!e.target.value) change('search', '');
                }}
              />
              <Button variant="secondary" type="submit">
                Search
              </Button>
            </form>
            {select('severity', 'All severities', INCIDENT_SEVERITIES)}
            {select('sort', 'Newest first', ['oldest', 'severity', 'updated'])}
            <Button
              variant="outline"
              leftIcon={<SlidersHorizontal size={14} />}
              onClick={() => expand(!more)}
            >
              Filters
            </Button>
            {Object.keys(filters).length > 0 && (
              <Button
                variant="ghost"
                onClick={() => {
                  set({});
                  searchFor('');
                  setPage(1);
                }}
              >
                Reset
              </Button>
            )}
          </div>
          {more && (
            <div className="flex flex-wrap items-end gap-2">
              {select('status', 'All statuses', ['active', ...INCIDENT_STATUSES])}
              {select('monitorId', 'All APIs', options.monitors)}
              {select('assignedTo', 'All responders', options.responders)}
              {select('source', 'All sources', ['automatic', 'manual'])}
              {select('incidentType', 'All categories', INCIDENT_TYPES)}
              {['resolvedFrom', 'resolvedTo', 'to'].map((k, i) => (
                <label key={k} className={muted}>
                  {['Resolved from', 'Resolved before', 'Created before'][i]}
                  <input
                    className={field + ' block'}
                    type="date"
                    value={filters[k]?.slice(0, 10) ?? ''}
                    onChange={(e) => change(k, e.target.value ? e.target.value + 'T00:00:00Z' : '')}
                  />
                </label>
              ))}
            </div>
          )}
        </div>
        {query.error ? (
          <p role="alert" className="p-5">
            {extractApiErrorMessage(query.error)}
          </p>
        ) : !result ? (
          <p className="p-5">Loading incidents…</p>
        ) : !result.items.length ? (
          <div className="p-8 text-center">
            No matching incidents
            {page > 1 && <Button onClick={() => setPage(1)}>First page</Button>}
          </div>
        ) : board ? (
          <div className="flex gap-3 overflow-x-auto p-4">
            {INCIDENT_STATUSES.map((s) => (
              <section
                className="w-60 shrink-0 space-y-3 rounded-lg bg-[var(--bg-elevated)] p-2"
                key={s}
              >
                <h3 className="p-1 text-sm font-semibold">
                  {label(s)} · {result.items.filter((r) => r.status === s).length}
                </h3>
                {result.items.filter((r) => r.status === s).map(row)}
              </section>
            ))}
          </div>
        ) : (
          <div role="table" aria-label="Incidents">
            <div
              className={
                muted +
                ' hidden grid-cols-[minmax(0,2fr)_1.5fr_1fr_1fr_8rem] gap-3 bg-[var(--bg-elevated)] px-4 py-3 xl:grid'
              }
            >
              <span>Incident / API</span>
              <span>Severity / Status</span>
              <span>Assignee</span>
              <span>Elapsed / Start</span>
              <span>Actions</span>
            </div>
            {result.items.map(row)}
          </div>
        )}
        {result && (
          <Pagination
            page={page}
            totalPages={result.pagination.totalPages}
            totalItems={result.pagination.total}
            onPageChange={setPage}
          />
        )}
      </Card>
      {stats.data && <Trends data={stats.data} monitors={options.monitors} />}
    </div>
  );
}
function IncidentDetail({ id, workspaceId, options, manage, open }: { id: string } & Context) {
  const query = useIncidents<{ incident: Detail }>(workspaceId, '/' + id);
  const r = query.data?.incident;
  const [tab, set] = useState('Timeline');
  if (!r) return <p>{query.error ? extractApiErrorMessage(query.error) : 'Loading incident…'}</p>;
  const latest = [...r.timeline]
    .reverse()
    .find((e) => e.evidence?.classification && e.evidence.classification !== 'none');
  const entries = r.timeline.filter((t) => tab !== 'Comments' || t.event === 'comment-added');
  return (
    <div className="space-y-5 break-words">
      <Link className="text-sm text-indigo-400" to="/incidents">
        ← Incidents / {r.incidentNumber}
      </Link>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-2xl font-semibold">{r.title}</h1>
        <Tags item={r} />
        <Responses detail item={r} manage={manage} open={open} />
      </header>
      <Card>
        <h2 className="font-semibold">
          {r.monitorName} · {label(r.incidentType)} · {label(r.source)}
        </h2>
        <p className="my-2 text-sm">{r.description || r.failureReason}</p>
        <dl className="mt-4 grid grid-cols-2 gap-4 text-sm lg:grid-cols-4">
          {Object.entries({
            Responder: nameOf(options.responders, r.assignedTo),
            Duration: duration(r),
            Started: date(r.startedAt),
            Detected: date(r.detectedAt),
            Acknowledged: date(r.acknowledgedAt),
            Investigating: date(r.investigatingAt),
            Recovered: date(r.recoveredAt),
            Resolved: date(r.resolvedAt),
            Closed: date(r.closedAt),
            'Latest error': latest?.evidence?.classification ?? r.failureReason,
            'Failed checks': r.failureCount,
            'Recovery checks': r.recoveryCount,
          }).map(([k, v]) => (
            <div key={k}>
              <dt className={muted}>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        {r.related.map((a) => (
          <Link
            className="mt-3 block text-sm text-indigo-400"
            to={'/incidents/' + a._id}
            key={a._id}
          >
            Overlapping · {a.title} ({a.status})
          </Link>
        ))}
      </Card>
      <nav className="flex flex-wrap gap-1">
        {['Timeline', 'Monitoring evidence', 'Comments', 'Investigation', 'Postmortem'].map((t) => (
          <Button
            key={t}
            size="sm"
            variant={tab === t ? 'primary' : 'ghost'}
            onClick={() => set(t)}
          >
            {t}
          </Button>
        ))}
      </nav>
      {tab === 'Monitoring evidence' ? (
        <>
          <p className={muted}>
            First and last 80 scheduled checks within ten minutes of either side of the incident.
            Availability shows 1 for success and 0 for failure.
          </p>
          <div className="grid gap-3 lg:grid-cols-2">
            <Chart
              title="Response time"
              unit="ms"
              rows={r.logs.map((l) => ({ name: date(l.checkedAt), value: l.responseTimeMs }))}
            />
            <Chart
              title="Availability"
              color="#34d399"
              unit="success"
              rows={r.logs.map((l) => ({ name: date(l.checkedAt), value: Number(l.success) }))}
            />
          </div>
          <Card>
            {r.logs.map((l) => (
              <p className="border-b border-[var(--border-default)] py-2 text-sm" key={l._id}>
                {date(l.checkedAt)} · {l.statusCode ?? 'No HTTP response'} ·{' '}
                {l.success ? 'Passed' : l.errorType} · {l.responseTimeMs} ms
              </p>
            ))}
          </Card>
        </>
      ) : tab === 'Investigation' ? (
        <Card>{r.investigation || 'No investigation notes yet.'}</Card>
      ) : tab === 'Postmortem' ? (
        <Card>
          <p className={muted}>Reported by responders</p>
          {Object.entries(postFields).map(([k, v]) => (
            <div className="mt-4" key={k}>
              <h3 className="text-sm font-semibold">{v}</h3>
              <p className="whitespace-pre-wrap text-sm">
                {r[k as keyof typeof postFields] || 'Not recorded'}
              </p>
            </div>
          ))}
        </Card>
      ) : (
        <Card>
          {!entries.length && 'No entries yet.'}
          {entries
            .slice()
            .reverse()
            .map((t, i) => (
              <div
                key={t._id ?? i}
                className="relative ml-1 border-l border-[var(--border-default)] pb-5 pl-5 text-sm"
              >
                <span className="absolute -left-1 top-1 size-2 rounded-full bg-indigo-400" />
                <strong>{label(t.event || 'Update')}</strong>
                <p className={muted}>
                  {date(t.timestamp)} ·{' '}
                  {t.actorId ? nameOf(options.responders, t.actorId) : 'System'}
                </p>
                <p className="mt-1 whitespace-pre-wrap">{t.message}</p>
                {t.evidence?.responseTimeMs != null && (
                  <p className={muted}>
                    {t.evidence.statusCode ?? t.evidence.classification} ·{' '}
                    {t.evidence.responseTimeMs} ms
                  </p>
                )}
              </div>
            ))}
        </Card>
      )}
    </div>
  );
}
function WorkspaceIncidents({
  workspaceId,
  workspace,
  manage,
  id,
}: {
  workspaceId: string;
  workspace: string;
  manage: boolean;
  id?: string;
}) {
  const [dialog, open] = useState<Dialog>();
  const choices = useIncidents<Options>(workspaceId, '/options');
  const props = {
    manage,
    workspaceId,
    options: choices.data ?? { monitors: [], responders: [] },
    open,
  };
  return (
    <>
      {choices.error && <p>Responder and API options unavailable</p>}
      {id ? <IncidentDetail id={id} {...props} /> : <Queue workspace={workspace} {...props} />}
      {dialog && <Editor dialog={dialog} {...props} close={() => open(undefined)} />}
    </>
  );
}
export function IncidentsPage() {
  const { id } = useParams();
  const { workspaces, activeWorkspaceId } = useAppSelector((s) => s.auth);
  const ws = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0];
  return (
    <AppLayout>
      {ws && (
        <WorkspaceIncidents
          key={ws.id + id}
          id={id}
          workspaceId={ws.id}
          workspace={ws.name}
          manage={hasWorkspacePermission(ws, 'incident:manage')}
        />
      )}
    </AppLayout>
  );
}
