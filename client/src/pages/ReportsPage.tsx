import { useState, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  CalendarDays,
  ChartNoAxesCombined,
  Clock,
  Download,
  FileText,
  HeartPulse,
  Plus,
  ShieldCheck,
  Table2,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { setActiveWorkspace } from '../store/authSlice';
import { AppLayout } from '../layouts/AppLayout';
import { axiosClient, extractApiErrorMessage } from '../services/axiosClient';
import { hasWorkspacePermission } from '../utilities/permissions';
import { Button, Card, Badge, Modal, Pagination, Skeleton, useToast } from '../components/ui';
import { field, muted, when, type Choice, type Page } from '../components/alerts/data';
import { Chart } from '../components/incidents/IncidentMetrics';
import {
  names,
  periods,
  reportTypes,
  statuses,
  requestSchema,
  scheduleSchema,
  type Spec,
  type Schedule,
} from '../../../server/src/types/reports';
import { INCIDENT_SEVERITIES, INCIDENT_STATUSES } from '../../../server/src/types/incidents';
type Options = { users: (Choice & { role: string })[]; monitors: Choice[]; maxDays: number };
type Config = Schedule & { range: (typeof periods)[number]; startDate?: string; endDate?: string };
type RecordItem = Spec & {
  id: string;
  creator: string;
  generatedBy: string;
  generationStatus: (typeof statuses)[number];
  generatedAt?: string;
  createdAt: string;
  cutoff: string;
  fileSize?: number;
  expiresAt?: string;
  startDate: string;
  endDate: string;
  progress: number;
  errorMessage?: string;
  summary?: string;
};
type Plan = Schedule & {
  id: string;
  nextScheduledAt?: string;
  lastGeneratedAt?: string;
  delivery: string;
};
type Preview = {
  startDate: string;
  endDate: string;
  monitors: string[];
  metrics: Record<string, number | null>;
  checks: Record<string, number>;
  rows: Record<string, string | number | null>[];
  notes: string[];
  charts: { title: string; values: { name: string; value: number }[]; unit: string }[];
  records: number;
};
const icons = [
  BarChart3,
  Activity,
  HeartPulse,
  ShieldCheck,
  AlertTriangle,
  ChartNoAxesCombined,
  Bell,
  Table2,
  ShieldCheck,
  Clock,
  Activity,
  CalendarDays,
];
const descriptions = [
  'KPIs, incidents and availability',
  'Latency, percentiles and changes',
  'Coverage, gaps and downtime',
  'Targets and error budgets',
  'Resolution and recovery times',
  'Baseline and deviation evidence',
  'Channel acceptance and retries',
  'Streaming CSV of check evidence',
  'Current TLS observations',
  'Next 30 days',
  'Observed certificate changes',
  'Windows overlapping this period',
];
const grid = 'grid gap-4 text-sm sm:grid-cols-2';
const row = 'flex flex-wrap items-center gap-3 border-t border-[var(--border-default)] p-4 text-sm';
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const statement = (v: Schedule) =>
  'Previous ' +
  { daily: 'day', weekly: 'week', monthly: 'month' }[v.frequency] +
  ' · ' +
  (v.frequency === 'weekly'
    ? weekdays[v.dayOfWeek - 1]
    : v.frequency === 'monthly'
      ? 'Day ' + v.dayOfMonth
      : 'Every day') +
  ' at ' +
  v.deliveryTime +
  ' · ' +
  v.timezone;
function useReport<T>(
  ws: string,
  url: string,
  values: Record<string, string | number> = {},
  enabled = true,
) {
  const params = Object.fromEntries(
    Object.entries({ workspaceId: ws, ...values }).filter(([, v]) => v !== ''),
  );
  return useQuery({
    queryKey: ['reports', ws, url, params],
    queryFn: async () => (await axiosClient.get<T>(url, { params })).data,
    enabled,
    refetchInterval: url === '/reports' ? 5000 : 15000,
  });
}
function useAction(ws: string, success?: () => void) {
  const client = useQueryClient(),
    { showToast } = useToast();
  return useMutation({
    mutationFn: async ({
      url,
      method = 'POST',
      data,
    }: {
      url: string;
      method?: string;
      data?: unknown;
    }) => axiosClient.request({ url, method, data, params: { workspaceId: ws } }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['reports', ws] });
      success?.();
    },
    onError: (e) => showToast({ tone: 'error', title: extractApiErrorMessage(e) }),
  });
}
function Configuration({
  ws,
  options,
  admin,
  plan,
  schedule,
  done,
  cancel,
}: {
  ws: string;
  options: Options;
  admin: boolean;
  plan?: Plan;
  schedule: boolean;
  done: () => void;
  cancel: () => void;
}) {
  const [step, setStep] = useState(plan ? 1 : 0);
  const [problem, error] = useState('');
  const [requestId, resetId] = useState(() => crypto.randomUUID());
  const { register, watch, setValue, handleSubmit } = useForm<Config>({
    defaultValues: {
      reportName: plan?.reportName ?? names.executive,
      reportType: plan?.reportType ?? 'executive',
      selectedMonitorIds: plan?.selectedMonitorIds ?? [],
      fileFormat: plan?.fileFormat ?? 'pdf',
      timezone: plan?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      range: '7d',
      filters: plan?.filters ?? { charts: true, details: true, summary: true },
      recipients: plan?.recipients ?? [],
      enabled: plan?.enabled ?? true,
      deliveryTime: plan?.deliveryTime ?? '09:00',
      frequency: plan?.frequency ?? 'weekly',
      dayOfMonth: plan?.dayOfMonth ?? 1,
      dayOfWeek: plan?.dayOfWeek ?? 1,
    },
  });
  const v = watch(),
    t = v.reportType,
    save = useAction(ws, done);
  const preview = useMutation({
    mutationFn: async (data: unknown) =>
      (await axiosClient.post<Preview>('/reports/preview', data, { params: { workspaceId: ws } }))
        .data,
  });
  const p = preview.data;
  function select(type: Spec['reportType']) {
    setValue('reportType', type);
    setValue('reportName', names[type]);
    setValue('filters', { summary: true, details: true, charts: type !== 'logs' });
    setValue('fileFormat', type === 'logs' ? 'csv' : 'pdf');
  }
  function build(format = v.fileFormat) {
    const common = {
      reportName: v.reportName,
      reportType: t,
      filters: Object.fromEntries(
        Object.entries(v.filters).filter(
          ([, value]) => String(value) !== '' && value != null && !Number.isNaN(value),
        ),
      ),
      fileFormat: format,
      selectedMonitorIds: v.selectedMonitorIds,
      timezone: v.timezone,
    };
    return schedule
      ? scheduleSchema.safeParse({
          ...common,
          frequency: v.frequency,
          deliveryTime: v.deliveryTime,
          dayOfWeek: v.dayOfWeek,
          dayOfMonth: v.dayOfMonth,
          recipients: v.recipients,
          enabled: v.enabled,
        })
      : requestSchema.safeParse({
          ...common,
          range: v.range,
          ...(v.range === 'custom' && { startDate: v.startDate, endDate: v.endDate }),
          requestId,
        });
  }
  function advance(format = v.fileFormat) {
    error('');
    if (step === 0) {
      setStep(1);
      return;
    }
    const checked = build(format);
    if (!checked.success) {
      error(checked.error.issues[0].path.join(' ') + ' · ' + checked.error.issues[0].message);
      return;
    }
    if (step === 1) {
      setStep(2);
      return;
    }
    if (step === 2 && !schedule) {
      preview.mutate(checked.data, { onSuccess: () => setStep(3) });
      return;
    }
    save.mutate({
      url: schedule ? '/report-schedules' + (plan ? '/' + plan.id : '') : '/reports/generate',
      method: plan ? 'PATCH' : 'POST',
      data: checked.data,
    });
  }
  function filter(key: keyof Spec['filters'], title: string, values: readonly string[]) {
    return (
      <label>
        {title}
        <select className={field} {...register(('filters.' + key) as 'filters.severity')}>
          <option value="">All</option>
          {values.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <form className="space-y-5" onSubmit={handleSubmit(() => advance())}>
      <div className="flex flex-wrap gap-2">
        {['Select type', 'Configure data', 'Export format', ...(schedule ? [] : ['Preview'])].map(
          (name, i) => (
            <span
              className={
                'rounded-lg px-3 py-2 text-xs font-medium ' +
                (i === step
                  ? 'bg-indigo-600 text-white'
                  : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]')
              }
              key={name}
            >
              {i + 1} · {name}
            </span>
          ),
        )}
      </div>
      {step === 0 && (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {reportTypes.map((k, i) => {
            if (!admin && k === 'notifications') return null;
            const Icon = icons[i];
            return (
              <button
                key={k}
                aria-pressed={t === k}
                type="button"
                onClick={() => select(k)}
                className={
                  'flex items-start gap-3 rounded-xl border p-5 text-left transition-colors ' +
                  (t === k
                    ? 'border-indigo-500 bg-[var(--accent-soft)]'
                    : 'border-[var(--border-default)] bg-[var(--bg-card)] hover:border-indigo-400')
                }
              >
                <Icon className="size-5 shrink-0 text-indigo-400" />
                <span>
                  <strong className="block text-sm">{names[k]}</strong>
                  <span className={muted}>{descriptions[i]}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
      {step === 1 && (
        <Card>
          <div className={grid}>
            <label>
              Report name
              <input required maxLength={100} className={field} {...register('reportName')} />
            </label>
            <label>
              Timezone
              <input required list="report-zones" className={field} {...register('timezone')} />
              <datalist id="report-zones">
                {['UTC', ...Intl.supportedValuesOf('timeZone')].map((zone) => (
                  <option key={zone}>{zone}</option>
                ))}
              </datalist>
            </label>
            <label>
              Monitors · Empty selects all
              <select multiple className={field} {...register('selectedMonitorIds')}>
                {options.monitors.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            {filter('monitorStatus', 'Current monitor status', [
              'pending',
              'operational',
              'degraded',
              'down',
              'paused',
            ])}
            {!schedule && (
              <>
                <label>
                  Reporting period
                  <select className={field} {...register('range')}>
                    {periods.map((r, i) => (
                      <option key={r} value={r}>
                        {
                          [
                            'Last 24 hours',
                            'Last 7 days',
                            'Last 30 days',
                            'Current month',
                            'Previous month',
                            'Custom range',
                          ][i]
                        }
                      </option>
                    ))}
                  </select>
                </label>
                <p className={muted}>
                  Maximum {options.maxDays} days. Custom times use the selected timezone. The end is
                  exclusive.
                </p>
                {v.range === 'custom' && (
                  <>
                    <label>
                      Start
                      <input
                        className={field}
                        type="datetime-local"
                        required
                        {...register('startDate')}
                      />
                    </label>
                    <label>
                      End
                      <input
                        className={field}
                        type="datetime-local"
                        required
                        {...register('endDate')}
                      />
                    </label>
                  </>
                )}
              </>
            )}
            {t === 'incidents' && (
              <>
                {filter('severity', 'Severity', INCIDENT_SEVERITIES)}
                {filter('incidentStatus', 'Incident status', INCIDENT_STATUSES)}
              </>
            )}
            {t === 'anomalies' &&
              filter('anomalyType', 'Anomaly type', [
                'latency_spike',
                'sustained_degradation',
                'error_rate_surge',
              ])}
            {t === 'notifications' &&
              filter('channel', 'Channel', ['in_app', 'webhook', 'slack', 'email'])}
            {['executive', 'sla'].includes(t) && (
              <label>
                Availability target % {t === 'executive' ? '(optional)' : ''}
                <input
                  className={field}
                  type="number"
                  required={t === 'sla'}
                  min={0.001}
                  max={100}
                  step="any"
                  {...register('filters.target', { valueAsNumber: true })}
                />
              </label>
            )}
            {schedule && (
              <>
                <label>
                  Frequency
                  <select className={field} {...register('frequency')}>
                    {['daily', 'weekly', 'monthly'].map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
                {v.frequency === 'weekly' && (
                  <label>
                    Weekday
                    <select className={field} {...register('dayOfWeek', { valueAsNumber: true })}>
                      {weekdays.map((k, i) => (
                        <option key={k} value={i + 1}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {v.frequency === 'monthly' && (
                  <label>
                    Day of month · Clamped at month end
                    <input
                      className={field}
                      type="number"
                      min={1}
                      max={31}
                      required
                      {...register('dayOfMonth', { valueAsNumber: true })}
                    />
                  </label>
                )}
                <label>
                  Delivery time
                  <input className={field} type="time" required {...register('deliveryTime')} />
                </label>
                <label>
                  Email recipients · Empty generates only
                  <select multiple className={field} {...register('recipients')}>
                    {options.users
                      .filter((u) => t !== 'notifications' || ['admin', 'owner'].includes(u.role))
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  <input type="checkbox" {...register('enabled')} /> Enabled
                </label>
              </>
            )}
          </div>
        </Card>
      )}
      {step === 2 && (
        <Card>
          <h2 className="font-semibold">{v.reportName}</h2>
          <div className="my-4 flex flex-wrap gap-2">
            {(['pdf', 'csv'] as const).map((k) => (
              <Button
                type="button"
                key={k}
                variant={v.fileFormat === k ? 'primary' : 'secondary'}
                disabled={t === 'logs' && k === 'pdf'}
                onClick={() => setValue('fileFormat', k)}
              >
                {k === 'pdf' ? 'PDF document' : 'CSV spreadsheet'}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap gap-5 text-sm">
            {(['summary', 'details', 'charts'] as const).map((k, i) =>
              (k === 'charts' && v.fileFormat === 'csv') ||
              (k === 'details' && t === 'logs') ? null : (
                <label key={k}>
                  <input type="checkbox" {...register(('filters.' + k) as 'filters.details')} />{' '}
                  {['Executive summary', 'Detailed records', 'Include charts'][i]}
                </label>
              ),
            )}
          </div>
          {schedule && (
            <p className="mt-5 text-sm">
              {statement(v)} · {v.recipients.length} recipients
            </p>
          )}
        </Card>
      )}
      {step === 3 && p && (
        <div className="space-y-4">
          <Card>
            <p className={muted}>{v.fileFormat.toUpperCase()} · DATA PREVIEW</p>
            <h2 className="my-2 text-xl font-semibold">{v.reportName}</h2>
            <p className="text-sm">
              {new Date(p.startDate).toLocaleString(undefined, { timeZone: v.timezone })} –{' '}
              {new Date(p.endDate).toLocaleString(undefined, { timeZone: v.timezone })} ·{' '}
              {v.timezone}
            </p>
            <p className={muted + ' my-2'}>
              {p.monitors.join(', ') || 'No matching monitors'} · {p.checks.Scheduled} scheduled ·{' '}
              {p.checks.Manual} manual · {p.checks.Infrastructure} infrastructure
            </p>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              {Object.entries(p.metrics).map(([k, value]) => (
                <div className="rounded-lg bg-[var(--bg-elevated)] p-3" key={k}>
                  <p className={muted}>{k}</p>
                  <strong>{value ?? '—'}</strong>
                </div>
              ))}
            </div>
          </Card>
          {v.filters.charts && v.fileFormat === 'pdf' && (
            <div className="grid gap-3 lg:grid-cols-2">
              {p.charts.map((c) => (
                <Chart key={c.title} title={c.title} unit={c.unit} rows={c.values} />
              ))}
            </div>
          )}
          {v.filters.details && (
            <Card>
              <h3 className="mb-3">Sample · {p.records} records</h3>
              <div className="max-w-full overflow-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr>
                      {Object.keys(p.rows[0] ?? {}).map((k) => (
                        <th className="whitespace-nowrap p-2" key={k}>
                          {k}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {p.rows.map((r, i) => (
                      <tr key={i}>
                        {Object.entries(r).map(([k, value]) => (
                          <td className="min-w-20 p-2" key={k}>
                            {value ?? '—'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          {p.notes.map((n) => (
            <p key={n} className={muted}>
              {n}
            </p>
          ))}
        </div>
      )}
      {(problem || preview.error) && (
        <p role="alert" className="text-sm text-rose-500">
          {problem || extractApiErrorMessage(preview.error)}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="ghost" onClick={cancel}>
          Cancel
        </Button>
        {step > 0 && (
          <Button
            variant="secondary"
            type="button"
            onClick={() => {
              error('');
              preview.reset();
              resetId(crypto.randomUUID());
              setStep(step - 1);
            }}
          >
            Previous
          </Button>
        )}
        {step === 3 && (
          <Button variant="secondary" type="button" onClick={() => setStep(1)}>
            Edit configuration
          </Button>
        )}
        {step === 3 && t !== 'logs' && (
          <Button
            type="button"
            variant="secondary"
            disabled={save.isPending}
            onClick={() => advance(v.fileFormat === 'pdf' ? 'csv' : 'pdf')}
          >
            {v.fileFormat === 'pdf' ? 'Export CSV' : 'Generate PDF'}
          </Button>
        )}
        <Button key={step} type="submit" loading={save.isPending || preview.isPending}>
          {step < 2
            ? 'Continue'
            : step === 2
              ? schedule
                ? 'Save schedule'
                : 'Preview'
              : v.fileFormat === 'pdf'
                ? 'Generate PDF'
                : 'Export CSV'}
        </Button>
      </div>
    </form>
  );
}

function History({ ws, user, focus }: { ws: string; user: string; focus: string | null }) {
  const [page, setPage] = useState(1),
    [filters, set] = useState<Record<string, string>>({}),
    [sample, show] = useState<{ url?: string; text?: string }>();
  const q = useReport<Page<RecordItem>>(ws, '/reports', { ...filters, page });
  const direct = useReport<RecordItem>(ws, '/reports/' + focus, {}, !!focus);
  const save = useAction(ws);
  const { showToast } = useToast();
  useEffect(
    () => () => {
      if (sample?.url) URL.revokeObjectURL(sample.url);
    },
    [sample],
  );
  const file = async (r: RecordItem, preview = false) => {
    try {
      const response = await axiosClient.get<Blob>('/reports/' + r.id + '/download', {
        params: { workspaceId: ws },
        responseType: 'blob',
      });
      if (preview && r.fileFormat === 'csv') {
        show({ text: await response.data.slice(0, 12000).text() });
        return;
      }
      const url = URL.createObjectURL(response.data);
      if (preview) {
        show({ url });
        return;
      }
      const a = document.createElement('a');
      a.href = url;
      a.download = 'apiwatch-' + r.id + '.' + r.fileFormat;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      showToast({ tone: 'error', title: 'Download unavailable. Check access and expiration.' });
    }
  };
  const change = (k: string, value: string) => {
    setPage(1);
    set({ ...filters, [k]: value });
  };
  const draw = (r: RecordItem) => {
    const own = r.generatedBy === user,
      ready = r.generationStatus === 'completed';
    const url = '/reports/' + r.id;
    return (
      <article className={row} key={r.id}>
        <div className="min-w-0 flex-1 basis-56 break-words">
          <strong>{r.reportName}</strong>
          <p className={muted}>
            {names[r.reportType]} · {r.fileFormat.toUpperCase()} · {r.creator ?? 'Shared report'}
          </p>
          <p className={muted + ' font-mono'}>{r.id}</p>
        </div>
        <div className={'basis-60 ' + muted}>
          Period {when(r.startDate)} – {when(r.endDate)}
          <br />
          Requested {when(r.createdAt)}
          <br />
          Generated {when(r.generatedAt)}
          <br />
          Expires {when(r.expiresAt)}
        </div>
        <div className="basis-32">
          <Badge tone={ready ? 'success' : r.generationStatus === 'failed' ? 'danger' : 'neutral'}>
            {r.generationStatus}
          </Badge>
          {r.fileSize != null && <p className={muted}>{r.fileSize.toLocaleString()} bytes</p>}
          {r.generationStatus === 'processing' && (
            <progress
              className="block w-28"
              value={r.progress}
              max={100}
              aria-label="Report progress"
            />
          )}
          {r.errorMessage && <p className={muted}>{r.errorMessage}</p>}
        </div>
        <div className="flex flex-wrap gap-1">
          {ready && (
            <>
              <Button size="sm" variant="secondary" onClick={() => void file(r, true)}>
                Preview
              </Button>
              <Button size="sm" leftIcon={<Download size={14} />} onClick={() => void file(r)}>
                Download
              </Button>
            </>
          )}
          {own && (
            <select
              aria-label={'Report actions ' + r.reportName}
              className={field + ' !mt-0 !w-28'}
              value=""
              onChange={(e) => {
                const action = e.target.value;
                if (action === 'delete') {
                  if (confirm('Delete this report and its private file?'))
                    save.mutate({ url, method: 'DELETE' });
                } else save.mutate({ url: url + '/' + action });
              }}
            >
              <option value="" disabled>
                Actions
              </option>
              {r.generationStatus === 'pending' && <option value="cancel">Cancel</option>}
              {r.generationStatus === 'failed' && <option value="retry">Retry</option>}
              <option value="regenerate">Regenerate</option>
              <option value="delete">Delete</option>
            </select>
          )}
        </div>
      </article>
    );
  };
  return (
    <div className="space-y-4">
      {focus && (
        <Card>
          {direct.data
            ? draw(direct.data)
            : direct.error
              ? 'This shared report is unavailable.'
              : 'Loading shared report…'}
        </Card>
      )}
      <Card padding="none">
        <div className="flex flex-wrap items-end gap-2 p-4">
          <input
            type="search"
            aria-label="Search reports"
            className={field + ' flex-1 basis-44'}
            maxLength={100}
            placeholder="Search reports"
            onChange={(e) => change('search', e.target.value)}
          />
          <select
            className={field + ' !w-auto'}
            aria-label="Type"
            onChange={(e) => change('reportType', e.target.value)}
          >
            <option value="">All types</option>
            {reportTypes.map((k) => (
              <option key={k} value={k}>
                {names[k]}
              </option>
            ))}
          </select>
          <select
            className={field + ' !w-auto'}
            aria-label="Status"
            onChange={(e) => change('status', e.target.value)}
          >
            <option value="">All statuses</option>
            {statuses.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          {['from', 'to'].map((k) => (
            <label className={muted} key={k}>
              {k === 'from' ? 'From UTC' : 'Before UTC'}
              <input
                type="date"
                className={field}
                onChange={(e) => change(k, e.target.value ? e.target.value + 'T00:00:00Z' : '')}
              />
            </label>
          ))}
          <select
            className={field + ' !w-auto'}
            aria-label="Sort order"
            onChange={(e) => change('sort', e.target.value)}
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="name">Name</option>
          </select>
        </div>
        {!q.data ? (
          q.error ? (
            <p role="alert">{extractApiErrorMessage(q.error)}</p>
          ) : (
            <Skeleton className="h-24" />
          )
        ) : !q.data.items.length ? (
          <p className="p-8 text-center text-sm">No reports found</p>
        ) : (
          q.data.items.map(draw)
        )}
        {q.data && (
          <Pagination
            page={page}
            totalPages={q.data.pagination.totalPages}
            totalItems={q.data.pagination.total}
            onPageChange={setPage}
          />
        )}
      </Card>
      {sample && (
        <Modal open size="lg" title="Report preview" onClose={() => show(undefined)}>
          {sample.url ? (
            <iframe title="Private PDF" src={sample.url} className="h-[65vh] w-full" />
          ) : (
            <pre className="max-h-[65vh] overflow-auto text-xs">{sample.text}</pre>
          )}
        </Modal>
      )}
    </div>
  );
}
function Plans({ ws, edit }: { ws: string; edit: (p?: Plan) => void }) {
  const [page, setPage] = useState(1);
  const q = useReport<Page<Plan>>(ws, '/report-schedules', { page }),
    save = useAction(ws);
  return (
    <Card padding="none">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <h2 className="font-semibold">Your schedules</h2>
        <Button onClick={() => edit()}>Create schedule</Button>
      </div>
      {!q.data ? (
        q.error ? (
          <p role="alert">{extractApiErrorMessage(q.error)}</p>
        ) : (
          <Skeleton className="h-24" />
        )
      ) : !q.data.items.length ? (
        <p className="p-8 text-center">No scheduled reports yet</p>
      ) : (
        q.data.items.map((r) => {
          const url = '/report-schedules/' + r.id;
          return (
            <article key={r.id} className={row}>
              <CalendarDays className="size-5 text-indigo-400" />
              <div className="flex-1 basis-52">
                <strong>{r.reportName}</strong>
                <p className={muted}>
                  {statement(r)} · {r.fileFormat.toUpperCase()}
                </p>
                <p className={muted}>
                  {r.recipients.length} recipients · {r.delivery || 'No recorded delivery'}
                </p>
              </div>
              <div className={muted}>
                Next {when(r.nextScheduledAt)}
                <br />
                Last generated {when(r.lastGeneratedAt)}
              </div>
              <Badge tone={r.enabled ? 'success' : 'neutral'}>
                {r.enabled ? 'Enabled' : 'Disabled'}
              </Badge>
              <Button variant="secondary" onClick={() => edit(r)}>
                Edit
              </Button>
              <Button
                variant="secondary"
                onClick={() => save.mutate({ url: url + (r.enabled ? '/disable' : '/enable') })}
              >
                {r.enabled ? 'Disable' : 'Enable'}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  if (confirm('Delete this schedule?')) save.mutate({ url, method: 'DELETE' });
                }}
              >
                Delete
              </Button>
            </article>
          );
        })
      )}
      {q.data && (
        <Pagination page={page} totalPages={q.data.pagination.totalPages} onPageChange={setPage} />
      )}
    </Card>
  );
}
function Dashboard({
  ws,
  name,
  admin,
  user,
  focus,
}: {
  ws: string;
  name: string;
  admin: boolean;
  user: string;
  focus: string | null;
}) {
  const [tab, switchTab] = useState(focus ? 1 : 0),
    [plan, set] = useState<Plan>(),
    [instance, reload] = useState(0);
  const options = useReport<Options>(ws, '/reports/options'),
    stats = useReport<{ total: number; month: number; active: number; failed: number }>(
      ws,
      '/reports/summary',
    );
  const d = stats.data;
  const go = (i: number) => {
    set(undefined);
    reload((n) => n + 1);
    switchTab(i);
  };
  return (
    <div className="min-w-0 space-y-5">
      <header className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-2xl font-semibold tracking-tight">Reports and Exports</h1>
          <p className={muted + ' mt-1'}>{name} · Private workspace reports</p>
        </div>
        <Button variant="secondary" onClick={() => window.print()}>
          Print view
        </Button>
        <Button leftIcon={<Plus size={16} />} onClick={() => go(0)}>
          Generate Report
        </Button>
      </header>
      {d ? (
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {[FileText, CalendarDays, Clock, AlertTriangle].map((Icon, i) => (
            <Card padding="none" key={i}>
              <div className="p-4">
                <div className={muted + ' mb-2 flex justify-between gap-1'}>
                  {
                    [
                      'Generated reports',
                      'This month · UTC',
                      'Active schedules',
                      'Generation failures',
                    ][i]
                  }
                  <Icon
                    className={
                      'size-4 shrink-0 ' +
                      ['text-indigo-400', 'text-emerald-500', 'text-sky-500', 'text-rose-500'][i]
                    }
                  />
                </div>
                <strong className="text-2xl">{[d.total, d.month, d.active, d.failed][i]}</strong>
              </div>
            </Card>
          ))}
        </div>
      ) : stats.error ? (
        <p>Summary unavailable</p>
      ) : (
        <Skeleton className="h-24" />
      )}
      <nav className="flex flex-wrap gap-2">
        {['Generate Report', 'Report History', 'Scheduled Reports'].map((k, i) =>
          i === 2 && !admin ? null : (
            <Button
              key={k}
              variant={i === (tab === 3 ? 2 : tab) ? 'secondary' : 'ghost'}
              aria-pressed={i === tab}
              onClick={() => go(i)}
            >
              {k}
            </Button>
          ),
        )}
      </nav>
      {tab === 1 ? (
        <History ws={ws} user={user} focus={focus} />
      ) : tab === 2 ? (
        <Plans
          ws={ws}
          edit={(p) => {
            set(p);
            switchTab(3);
          }}
        />
      ) : options.data ? (
        <Configuration
          key={instance}
          ws={ws}
          options={options.data}
          admin={admin}
          schedule={tab === 3}
          plan={plan}
          cancel={() => go(tab === 3 ? 2 : 1)}
          done={() => go(tab === 3 ? 2 : 1)}
        />
      ) : options.error ? (
        <p role="alert">{extractApiErrorMessage(options.error)}</p>
      ) : (
        <Skeleton className="h-52" />
      )}
    </div>
  );
}
export function ReportsPage() {
  const { workspaces, activeWorkspaceId, user } = useAppSelector((s) => s.auth);
  const [params, update] = useSearchParams();
  const dispatch = useAppDispatch();
  const requested = params.get('workspace');
  const ws = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0];
  useEffect(() => {
    if (requested && workspaces.some((w) => w.id === requested)) {
      dispatch(setActiveWorkspace(requested));
      const next = new URLSearchParams(params);
      next.delete('workspace');
      update(next, { replace: true });
    }
  }, [dispatch, params, update, requested, workspaces]);
  return (
    <AppLayout>
      {ws && user && (
        <Dashboard
          key={ws.id}
          ws={ws.id}
          name={ws.name}
          user={user.id}
          admin={hasWorkspacePermission(ws, 'member:manage')}
          focus={params.get('report')}
        />
      )}
    </AppLayout>
  );
}
