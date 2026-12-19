import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Bell, Mail, Hash, Webhook, Plus, AlertTriangle, CheckCheck } from 'lucide-react';
import {
  channels,
  events,
  states,
  titles,
  type Channel,
  type Preferences,
} from '../../../server/src/types/alerts';
import { INCIDENT_SEVERITIES } from '../../../server/src/types/incidents';
import { AppLayout } from '../layouts/AppLayout';
import { Card, Badge, Button, Pagination, Modal, Skeleton } from '../components/ui';
import { Chart } from '../components/incidents/IncidentMetrics';
import { useAppSelector } from '../store/hooks';
import { hasWorkspacePermission } from '../utilities/permissions';
import {
  channelNames,
  field,
  muted,
  line,
  useData,
  useSave,
  when,
  type Setup,
  type Destination,
  type Options,
  type Page,
  type Rule,
} from '../components/alerts/data';
import { RuleForm, ChannelForm, Settings } from '../components/alerts/AlertForms';
type Group = { _id: string; count: number };
type Stats = {
  active: number;
  triggered: number;
  sent: number;
  failed: number;
  suppressed: number;
  eligible: number;
  rate: number | null;
  average: number | null;
  volume: Group[];
  channels: Group[];
  status: Group[];
  severity: Group[];
};
type Delivery = {
  id: string;
  title: string;
  channelName: string;
  deliveryStatus: string;
  attemptCount: number;
  lastError?: string;
  lastAttemptAt?: string;
  deliveredAt?: string;
  nextRetryAt?: string;
  retryable: boolean;
  attempts: { at: string; result: string }[];
};
type Note = {
  id: string;
  title: string;
  message: string;
  type: string;
  readAt?: string;
  createdAt: string;
  severity: string;
  incidentId?: string;
  monitorId?: string;
};
const tabs = [
  'Alert Rules',
  'Notification Channels',
  'Delivery History',
  'Notification Preferences',
];
function Loading({ error }: { error: unknown }) {
  return error ? (
    <p role="alert">Unable to load this section. Check your workspace access.</p>
  ) : (
    <Skeleton className="h-32 w-full" />
  );
}
function Metrics({ d }: { d: Stats }) {
  return (
    <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      {[d.active, d.triggered, d.sent, d.failed, d.suppressed].map((n, i) => (
        <Card key={i} padding="none">
          <div className="p-4">
            <p className={muted}>
              {
                [
                  'Active alert rules',
                  'Triggered alerts',
                  'Provider accepted',
                  'Failed deliveries',
                  'Suppressed',
                ][i]
              }
            </p>
            <strong
              className={
                'mt-2 block text-2xl tabular-nums ' +
                ['text-indigo-400', '', 'text-emerald-500', 'text-rose-500', 'text-amber-500'][i]
              }
            >
              {n}
            </strong>
          </div>
        </Card>
      ))}
    </section>
  );
}
function Breakdown({ d }: { d: Stats }) {
  const rows = (g: Group[]) => g.map((x) => ({ name: x._id.replace('_', ' '), value: x.count }));
  return (
    <section className="space-y-3">
      <h2 className="font-semibold">Delivery analytics · All time</h2>
      <p className={muted}>
        {d.eligible} eligible deliveries · Acceptance{' '}
        {d.rate == null ? '—' : d.rate.toFixed(1) + '%'} · Average provider time{' '}
        {d.average == null ? '—' : Math.round(d.average) + ' ms'} · Includes explicit tests and
        inbox writes
      </p>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <Chart title="Volume by day · UTC" unit="deliveries" rows={rows(d.volume).reverse()} />
        <Chart title="Delivery status" unit="deliveries" color="#34bda2" rows={rows(d.status)} />
        <Chart
          title="Channel comparison"
          unit="deliveries"
          color="#38bdf8"
          rows={rows(d.channels)}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {d.severity.map((g) => (
          <Badge key={g._id}>
            {g._id} · {g.count}
          </Badge>
        ))}
      </div>
    </section>
  );
}
function Integrations({ s }: { s: Setup }) {
  const [dialog, set] = useState<{ kind: Channel; item?: Destination }>();
  const save = useSave(s.workspaceId);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {channels.map((kind) => {
        const Icon = { in_app: Bell, email: Mail, webhook: Webhook, slack: Hash }[kind];
        const list = s.channels.filter((c) => c.channelType === kind);
        return (
          <Card key={kind}>
            <div className="mb-4 flex items-center gap-2">
              <Icon className="size-5 text-indigo-400" />
              <h3 className="mr-auto font-semibold">{channelNames[kind]}</h3>
              {s.admin && (
                <Button size="sm" variant="secondary" onClick={() => set({ kind })}>
                  Add {channelNames[kind]}
                </Button>
              )}
            </div>
            {kind === 'email' && (
              <p className={muted}>{s.smtp ? 'SMTP configured' : 'SMTP not configured'}</p>
            )}
            {!list.length && <p className={muted}>No channels configured</p>}
            {list.map((c) => {
              const url = '/notification-channels/' + c.id;
              return (
                <div key={c.id} className={line + ' space-y-2 px-0'}>
                  <h4>
                    {c.name}{' '}
                    <Badge tone={c.enabled ? 'success' : 'neutral'}>
                      {c.enabled ? 'Enabled' : 'Disabled'}
                    </Badge>
                  </h4>
                  <p className={muted}>
                    Test {c.verificationStatus} · {when(c.lastTestedAt)} · Last delivery{' '}
                    {c.lastDeliveryStatus ?? '—'}
                  </p>
                  {s.admin && (
                    <div className="flex flex-wrap gap-1">
                      <Button size="sm" variant="secondary" onClick={() => set({ item: c, kind })}>
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        disabled={!c.enabled || save.isPending}
                        onClick={() => save.mutate({ url: url + '/test' })}
                      >
                        Send test
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          save.mutate({ url, method: 'PATCH', data: { enabled: !c.enabled } })
                        }
                      >
                        {c.enabled ? 'Disable' : 'Enable'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          if (confirm('Delete this channel and disable its rules?'))
                            save.mutate({ url, method: 'DELETE' });
                        }}
                      >
                        Delete
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </Card>
        );
      })}
      {dialog && <ChannelForm setup={s} {...dialog} close={() => set(undefined)} />}
    </div>
  );
}
function Listing({ s, mode }: { s: Setup; mode: 'rules' | 'history' | 'inbox' }) {
  const history = mode === 'history',
    rules = mode === 'rules';
  const [page, setPage] = useState(1),
    [filters, set] = useState<Record<string, string>>({});
  const [detail, view] = useState<Rule | Delivery>(),
    [item, edit] = useState<Rule>();
  const path = rules ? '/alerts' : history ? '/notification-deliveries' : '/notifications';
  const q = useData<Page<Rule | Delivery | Note> & { unreadCount?: number }>(s.workspaceId, path, {
    page,
    limit: 12,
    ...filters,
  });
  const save = useSave(s.workspaceId);
  const change = (key: string, value: string) => {
    setPage(1);
    set({ ...filters, [key]: value });
  };
  function select(k: string, title: string, choices: Record<string, string>) {
    return (
      <select
        aria-label={title}
        className={field + ' !w-auto max-w-full'}
        value={filters[k] ?? ''}
        onChange={(e) => change(k, e.target.value)}
      >
        <option value="">{title}</option>
        {Object.entries(choices).map(([v, name]) => (
          <option key={v} value={v}>
            {name}
          </option>
        ))}
      </select>
    );
  }
  const actions = (r: Rule) => {
    const legacy = !r.triggerType;
    const url = (legacy ? '/alert-rules/' : '/alerts/') + r.id;
    return (
      <select
        className={field + ' !w-28'}
        aria-label={'Actions for ' + r.name}
        value=""
        onChange={(e) => {
          const a = e.target.value;
          if (a === 'view') view(r);
          if (a === 'edit') edit(r);
          if (a === 'toggle') save.mutate({ url: url + (r.enabled ? '/disable' : '/enable') });
          if (a === 'delete' && confirm('Delete this rule?'))
            save.mutate({ url, method: 'DELETE' });
        }}
      >
        <option value="" disabled>
          Actions
        </option>
        <option value="view">View</option>
        {s.edit && (
          <>
            {!legacy && (
              <>
                <option value="edit">Edit</option>
                <option value="toggle">{r.enabled ? 'Disable' : 'Enable'}</option>
              </>
            )}
            <option value="delete">Delete</option>
          </>
        )}
      </select>
    );
  };
  const monitor = (id: string | null) =>
    id ? (s.monitors.find((m) => m.id === id)?.name ?? 'Removed monitor') : 'All monitors';
  const destinations = (r: Rule) =>
    r.notificationChannelIds
      ?.map((i) => s.channels.find((c) => c.id === i)?.name ?? 'Removed channel')
      .join(', ') || 'Legacy · Delivery inactive';
  const condition = (r: Rule) =>
    r.triggerType
      ? titles[r.triggerType] +
        (['latency', 'availability', 'error_rate'].includes(r.triggerType)
          ? ' · ' + r.threshold + (r.triggerType === 'latency' ? ' ms' : '%')
          : '')
      : r.condition;
  return (
    <Card padding="none">
      <div className="flex flex-wrap items-end gap-2 p-4">
        {mode !== 'inbox' && (
          <input
            className={field + ' flex-1 basis-44'}
            placeholder={rules ? 'Search rules' : 'Search title, channel or ID'}
            type="search"
            aria-label="Search"
            maxLength={100}
            value={filters.search ?? ''}
            onChange={(e) => change('search', e.target.value)}
          />
        )}
        {!history && (
          <>
            {select(
              rules ? 'triggerType' : 'type',
              'All events',
              Object.fromEntries(
                (rules ? events : ([...events, 'test'] as const)).map((e) => [e, titles[e]]),
              ),
            )}
            {select(
              'monitorId',
              'All APIs',
              Object.fromEntries(s.monitors.map((m) => [m.id, m.name])),
            )}
          </>
        )}
        {rules ? (
          <>
            {select('enabled', 'All rules', { true: 'Enabled', false: 'Disabled' })}
            {select('sort', 'Newest first', { name: 'Name', triggered: 'Last triggered' })}
          </>
        ) : history ? (
          select('status', 'All statuses', Object.fromEntries(states.map((e) => [e, e])))
        ) : (
          <>
            {select(
              'severity',
              'All severities',
              Object.fromEntries(INCIDENT_SEVERITIES.map((e) => [e, e])),
            )}
            {select('read', 'Read status', { yes: 'Read', no: 'Unread' })}
            {['from', 'to'].map((k) => (
              <label key={k} className={muted}>
                {k === 'from' ? 'From UTC' : 'Before UTC'}
                <input
                  type="date"
                  className={field}
                  onChange={(e) => change(k, e.target.value ? e.target.value + 'T00:00:00Z' : '')}
                />
              </label>
            ))}
            <Button
              variant="secondary"
              leftIcon={<CheckCheck size={15} />}
              onClick={() => save.mutate({ url: path + '/read-all' })}
            >
              Mark all read ({q.data?.unreadCount ?? '—'})
            </Button>
          </>
        )}
      </div>
      {!q.data ? (
        <Loading error={q.error} />
      ) : !q.data.items.length ? (
        <div className="p-10 text-center text-sm">
          No matching {mode === 'inbox' ? 'notifications' : history ? 'deliveries' : 'alert rules'}
        </div>
      ) : (
        q.data.items.map((r) => {
          const url = path + '/' + r.id;
          if ('condition' in r)
            return (
              <article
                key={r.id}
                className={
                  line + ' grid items-center gap-3 xl:grid-cols-[2fr_2fr_1.5fr_1.5fr_7rem]'
                }
              >
                <div>
                  <strong>{r.name}</strong>
                  <p className={muted}>{monitor(r.monitorId)}</p>
                </div>
                <div>
                  {condition(r)}
                  <p className={muted}>
                    {r.severity} · {r.cooldownSeconds}s cooldown
                  </p>
                </div>
                <div>{destinations(r)}</div>
                <div>
                  <Badge tone={r.enabled && r.triggerType ? 'success' : 'neutral'}>
                    {!r.triggerType ? 'Legacy' : r.enabled ? 'Enabled' : 'Disabled'}
                  </Badge>
                  <p className={muted}>Last trigger {when(r.lastTriggeredAt)}</p>
                </div>
                {actions(r)}
              </article>
            );
          if ('attemptCount' in r)
            return (
              <article
                key={r.id}
                className={line + ' grid items-center gap-3 xl:grid-cols-[2fr_1fr_1fr_1.5fr_1fr]'}
              >
                <div>
                  <strong>{r.title}</strong>
                  <p className={muted + ' font-mono'}>{r.id}</p>
                </div>
                <span>{r.channelName}</span>
                <div>
                  <Badge
                    tone={
                      r.deliveryStatus === 'sent'
                        ? 'success'
                        : r.deliveryStatus === 'failed'
                          ? 'danger'
                          : 'neutral'
                    }
                  >
                    {r.deliveryStatus}
                  </Badge>
                  <p className={muted}>Attempts {r.attemptCount}</p>
                </div>
                <div className={muted}>
                  Last attempt {when(r.lastAttemptAt)}
                  <br />
                  Accepted {when(r.deliveredAt)}
                  <p className="text-rose-500">{r.lastError}</p>
                </div>
                <div>
                  <Button variant="ghost" size="sm" onClick={() => view(r)}>
                    Details
                  </Button>
                  {r.deliveryStatus === 'failed' && r.retryable && (
                    <Button size="sm" onClick={() => save.mutate({ url: url + '/retry' })}>
                      Retry
                    </Button>
                  )}
                </div>
              </article>
            );
          return (
            <article
              key={r.id}
              className={
                line +
                ' flex flex-wrap items-start gap-3 ' +
                (r.readAt ? 'opacity-75' : 'bg-[var(--accent-soft)]')
              }
            >
              <AlertTriangle
                size={18}
                className={r.severity === 'critical' ? 'text-rose-500' : 'text-indigo-400'}
              />
              <div className="min-w-0 flex-1 basis-56">
                <strong>{r.title}</strong>
                <p className="my-1">{r.message}</p>
                <p className={muted}>
                  {when(r.createdAt)} · {r.readAt ? 'Read' : 'Unread'}
                </p>
              </div>
              {(r.incidentId || r.monitorId) && (
                <Link
                  className="text-indigo-400"
                  to={r.incidentId ? '/incidents/' + r.incidentId : '/monitors/' + r.monitorId}
                >
                  View source ↗
                </Link>
              )}
              {!r.readAt && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => save.mutate({ url: url + '/read', method: 'PATCH' })}
                >
                  Mark read
                </Button>
              )}
            </article>
          );
        })
      )}
      {q.data && (
        <Pagination
          page={page}
          totalItems={q.data.pagination.total}
          totalPages={q.data.pagination.totalPages}
          onPageChange={setPage}
        />
      )}
      {detail && (
        <Modal
          open
          title={'condition' in detail ? detail.name : detail.title}
          onClose={() => view(undefined)}
        >
          {'condition' in detail ? (
            <div className="space-y-3 text-sm">
              <p>{detail.description}</p>
              <p>
                {condition(detail)} · {monitor(detail.monitorId)} · {detail.severity}
              </p>
              <p>
                {destinations(detail)} · Cooldown {detail.cooldownSeconds}s
              </p>
              <p>
                Observations {detail.consecutiveOccurrences ?? '—'} · Window{' '}
                {detail.evaluationWindow ?? '—'}s · Recovery{' '}
                {detail.notifyOnRecovery ? 'on' : 'off'}
              </p>
            </div>
          ) : (
            <div className="space-y-3 text-sm">
              <p>
                {detail.channelName} · {detail.deliveryStatus} · {detail.lastError}
              </p>
              <p>Next retry {when(detail.nextRetryAt)}</p>
              {detail.attempts.map((a, i) => (
                <p key={i}>
                  {when(a.at)} · {a.result}
                </p>
              ))}
            </div>
          )}
        </Modal>
      )}
      {item && <RuleForm item={item} setup={s} close={() => edit(undefined)} />}
    </Card>
  );
}
function PreferencesPanel({ s }: { s: Setup }) {
  const q = useData<Preferences>(s.workspaceId, '/notification-preferences');
  return q.data ? <Settings setup={s} item={q.data} /> : <Loading error={q.error} />;
}
function Center({
  workspaceId,
  admin,
  edit,
  inbox,
}: {
  workspaceId: string;
  admin: boolean;
  edit: boolean;
  inbox: boolean;
}) {
  const [tab, set] = useState(0),
    [create, open] = useState(false);
  const options = useData<Options>(workspaceId, '/alerts/options'),
    channelsQuery = useData<{ items: Destination[] }>(workspaceId, '/notification-channels'),
    stats = useData<Stats>(workspaceId, '/alerts-metrics');
  if (!options.data || !channelsQuery.data)
    return <Loading error={options.error || channelsQuery.error} />;
  const s = { ...options.data, workspaceId, admin, edit, channels: channelsQuery.data.items };
  return (
    <div className="min-w-0 space-y-5 break-words">
      <header className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-2xl font-semibold tracking-tight">
            {inbox ? 'Notification center' : 'Alerts and Notifications'}
          </h1>
          <p className={muted + ' mt-1'}>
            {inbox
              ? 'Your private workspace inbox'
              : 'Manage alert conditions, channels and delivery outcomes'}
          </p>
        </div>
        <Link className="text-sm text-indigo-400" to={inbox ? '/alerts' : '/notifications'}>
          {inbox ? 'Alert settings' : 'Open inbox'} ↗
        </Link>
        {!inbox && edit && (
          <Button leftIcon={<Plus size={16} />} onClick={() => open(true)}>
            Create Alert Rule
          </Button>
        )}
      </header>
      {inbox ? (
        <Listing s={s} mode="inbox" />
      ) : (
        <>
          {stats.data ? <Metrics d={stats.data} /> : <Loading error={stats.error} />}
          <nav className="flex flex-wrap gap-1">
            {tabs.map((t, i) =>
              i === 2 && !admin ? null : (
                <Button
                  variant={i === tab ? 'secondary' : 'ghost'}
                  key={t}
                  onClick={() => set(i)}
                  aria-pressed={i === tab}
                >
                  {t}
                </Button>
              ),
            )}
          </nav>
          {tab === 0 ? (
            <Listing s={s} mode="rules" />
          ) : tab === 1 ? (
            <Integrations s={s} />
          ) : tab === 2 ? (
            <Listing s={s} mode="history" />
          ) : (
            <PreferencesPanel s={s} />
          )}
          {stats.data && tab !== 3 && <Breakdown d={stats.data} />}
          {create && <RuleForm setup={s} close={() => open(false)} />}
        </>
      )}
    </div>
  );
}
export function AlertsPage() {
  const { activeWorkspaceId, workspaces } = useAppSelector((s) => s.auth);
  const ws = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0];
  const { pathname } = useLocation();
  return (
    <AppLayout>
      {ws && (
        <Center
          key={ws.id + pathname}
          workspaceId={ws.id}
          admin={hasWorkspacePermission(ws, 'member:manage')}
          edit={hasWorkspacePermission(ws, 'monitor:update')}
          inbox={pathname === '/notifications'}
        />
      )}
    </AppLayout>
  );
}
