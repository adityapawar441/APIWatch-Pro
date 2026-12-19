import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  events,
  preferences,
  ruleSchema,
  titles,
  type Channel,
  type Preferences,
} from '../../../../server/src/types/alerts';
import { INCIDENT_SEVERITIES } from '../../../../server/src/types/incidents';
import { Button, Modal, Card } from '../ui';
import {
  channelNames,
  field,
  muted,
  useSave,
  type Destination,
  type Rule,
  type Setup,
} from './data';
const grid = 'grid gap-4 text-sm sm:grid-cols-2';
export function RuleForm({
  setup: s,
  item,
  close,
}: {
  setup: Setup;
  item?: Rule;
  close: () => void;
}) {
  const save = useSave(s.workspaceId, close);
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(ruleSchema),
    defaultValues: {
      name: item?.name ?? '',
      description: item?.description ?? '',
      triggerType: item?.triggerType ?? 'outage',
      severity: item?.severity ?? 'low',
      monitorId: item?.monitorId ?? null,
      threshold: item?.threshold ?? 0,
      evaluationWindow: item?.evaluationWindow ?? 900,
      consecutiveOccurrences: item?.consecutiveOccurrences ?? 1,
      notificationChannelIds: item?.notificationChannelIds ?? [],
      recipientUserIds: item?.recipientUserIds ?? [],
      notifyOnRecovery: item?.notifyOnRecovery ?? false,
      cooldownSeconds: item?.cooldownSeconds ?? s.cooldown,
      enabled: item?.enabled ?? true,
    },
  });
  const v = watch(),
    t = v.triggerType,
    rate = ['availability', 'error_rate'].includes(t),
    samples = rate || ['latency', 'anomaly'].includes(t),
    numeric = { valueAsNumber: true };
  const selected = s.channels.filter((c) => v.notificationChannelIds.includes(c.id));
  const recipient = selected.some((c) => ['email', 'in_app'].includes(c.channelType));
  const summary =
    titles[t] +
    ' · ' +
    (s.monitors.find((m) => m.id === v.monitorId)?.name ?? 'All workspace monitors') +
    (samples ? ' · ' + v.consecutiveOccurrences + ' observations' : ' · Monitor confirmation') +
    ' → ' +
    (selected.map((c) => c.name).join(', ') || 'Select a channel') +
    ' · ' +
    v.cooldownSeconds +
    's cooldown';
  return (
    <Modal open title={item ? 'Edit alert rule' : 'Create Alert Rule'} onClose={close} size="lg">
      <form
        className={grid}
        onSubmit={handleSubmit((data) =>
          save.mutate({
            url: '/alerts' + (item ? '/' + item.id : ''),
            method: item ? 'PATCH' : 'POST',
            data,
          }),
        )}
      >
        <label>
          Rule name
          <input className={field} required minLength={2} maxLength={120} {...register('name')} />
        </label>
        <label>
          Monitor
          <select className={field} {...register('monitorId', { setValueAs: (x) => x || null })}>
            <option value="">All workspace monitors</option>
            {s.monitors.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label className="sm:col-span-2">
          Description
          <input maxLength={500} className={field} {...register('description')} />
        </label>
        <label>
          Trigger
          <select
            className={field}
            {...register('triggerType', {
              onChange: () => {
                setValue('consecutiveOccurrences', 1);
                setValue('notifyOnRecovery', false);
                setValue('threshold', 0);
              },
            })}
          >
            {events.map((e) => (
              <option key={e} value={e}>
                {titles[e]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {samples ? 'Alert severity' : 'Minimum incident severity'}
          <select className={field} {...register('severity')}>
            {INCIDENT_SEVERITIES.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        {(rate || t === 'latency') && (
          <label>
            Threshold ({rate ? '%' : 'ms'})
            <input
              required
              type="number"
              min="0.01"
              step="any"
              max={rate ? 100 : 100000}
              className={field}
              {...register('threshold', numeric)}
            />
          </label>
        )}
        {rate && (
          <label>
            Window (seconds)
            <input
              type="number"
              required
              min={60}
              max={86400}
              className={field}
              {...register('evaluationWindow', numeric)}
            />
          </label>
        )}
        {samples && (
          <label>
            Consecutive observations
            <input
              type="number"
              min={1}
              max={12}
              required
              className={field}
              {...register('consecutiveOccurrences', numeric)}
            />
          </label>
        )}
        <label>
          Cooldown (seconds)
          <input
            className={field}
            required
            type="number"
            min={60}
            max={86400}
            {...register('cooldownSeconds', numeric)}
          />
        </label>
        <label className="self-end py-2">
          <input type="checkbox" {...register('enabled')} /> Enabled
        </label>
        <label>
          Channels
          <select className={field} multiple required {...register('notificationChannelIds')}>
            {s.channels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {!c.enabled ? ' (disabled)' : ''}
              </option>
            ))}
          </select>
          {!s.channels.length && <p>Create a notification channel first.</p>}
        </label>
        <label>
          Recipients for email and in-app
          <select className={field} multiple required={recipient} {...register('recipientUserIds')}>
            {s.users.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        {['outage', 'degradation', 'incident_created'].includes(t) && (
          <label className="sm:col-span-2">
            <input type="checkbox" {...register('notifyOnRecovery')} /> Notify on confirmed recovery
          </label>
        )}
        <p className="rounded-lg bg-[var(--bg-elevated)] p-3 text-xs sm:col-span-2">{summary}</p>
        {Object.keys(errors).length > 0 && (
          <p role="alert">Review the rule fields and channel selection.</p>
        )}
        <Button type="submit" loading={save.isPending}>
          Save rule
        </Button>
      </form>
    </Modal>
  );
}
export function ChannelForm({
  setup: s,
  kind,
  item,
  close,
}: {
  setup: Setup;
  kind: Channel;
  item?: Destination;
  close: () => void;
}) {
  const save = useSave(s.workspaceId, close);
  const external = ['webhook', 'slack'].includes(kind);
  const { register, handleSubmit } = useForm({
    defaultValues: {
      name: item?.name ?? channelNames[kind],
      enabled: item?.enabled ?? true,
      eventTypes: item?.eventTypes ?? [],
      url: '',
      secret: '',
      token: '',
      clear: false,
    },
  });
  return (
    <Modal open title={channelNames[kind] + ' channel'} onClose={close}>
      <form
        className="space-y-4 text-sm"
        onSubmit={handleSubmit(({ name, enabled, url, token, secret, eventTypes, clear }) =>
          save.mutate({
            url: '/notification-channels' + (item ? '/' + item.id : ''),
            method: item ? 'PATCH' : 'POST',
            data: {
              name,
              enabled,
              channelType: kind,
              eventTypes,
              ...(url && { url }),
              ...(kind === 'webhook' && {
                token: clear ? '' : token || undefined,
                secret: clear ? '' : secret || undefined,
              }),
            },
          }),
        )}
      >
        <label className="block">
          Channel name
          <input required minLength={2} maxLength={80} className={field} {...register('name')} />
        </label>
        {external && (
          <>
            <label className="block">
              Authorized HTTPS URL
              <input
                type="password"
                autoComplete="new-password"
                required={!item}
                placeholder={item ? '•••••••• · Keep existing' : 'https://'}
                className={field}
                {...register('url')}
              />
            </label>
            <p className={muted}>
              Replacing a destination clears previous credentials. Enter replacements below if
              needed.
            </p>
          </>
        )}
        {kind === 'webhook' && (
          <>
            {(['token', 'secret'] as const).map((k) => (
              <label className="block" key={k}>
                {k === 'secret' ? 'Signing secret (16+ characters)' : 'Bearer token'}
                <input
                  autoComplete="new-password"
                  type="password"
                  className={field}
                  minLength={k === 'secret' ? 16 : 1}
                  placeholder={item ? '•••••••• · Keep existing' : 'Optional'}
                  {...register(k)}
                />
              </label>
            ))}
            {item && (
              <label>
                <input type="checkbox" {...register('clear')} /> Remove both credentials
              </label>
            )}
          </>
        )}
        {kind === 'email' && <p>{s.smtp ? 'SMTP configured' : 'SMTP configuration missing'}</p>}
        <label className="block">
          Allowed events · Empty allows all
          <select multiple className={field} {...register('eventTypes')}>
            {events.map((e) => (
              <option key={e} value={e}>
                {titles[e]}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <input type="checkbox" {...register('enabled')} /> Enabled
        </label>
        <Button type="submit" loading={save.isPending}>
          Save channel
        </Button>
      </form>
    </Modal>
  );
}
export function Settings({ setup: s, item }: { setup: Setup; item: Preferences }) {
  const save = useSave(s.workspaceId);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<z.input<typeof preferences>, unknown, Preferences>({
    resolver: zodResolver(preferences),
    defaultValues: item,
  });
  return (
    <Card>
      <h2 className="font-semibold">Personal delivery preferences</h2>
      <p className={muted + ' mb-5'}>
        These settings apply to your email and inbox. Shared integrations and explicit channel tests
        are independent.
      </p>
      <form
        className={grid}
        onSubmit={handleSubmit((data) =>
          save.mutate({ url: '/notification-preferences', method: 'PATCH', data }),
        )}
      >
        {(
          [
            'email',
            'in_app',
            'incidents',
            'anomalies',
            'recovery',
            'quiet',
            'criticalOverride',
          ] as const
        ).map((k, i) => (
          <label key={k}>
            <input type="checkbox" {...register(k)} />{' '}
            {
              [
                'Email',
                'In-app',
                'Incidents',
                'Anomalies and degradation',
                'Recovery and resolution',
                'Enable quiet hours',
                'Allow critical alerts during quiet hours',
              ][i]
            }
          </label>
        ))}
        <label>
          Minimum severity
          <select className={field} {...register('minimum')}>
            {INCIDENT_SEVERITIES.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label>
          Timezone
          <input required className={field} {...register('timezone')} />
          {errors.timezone?.message}
        </label>
        {(['start', 'end'] as const).map((k) => (
          <label key={k}>
            Quiet hours {k}
            <input required className={field} type="time" {...register(k)} />
          </label>
        ))}
        <label>
          Monitors · Empty includes all
          <select className={field} multiple {...register('monitorIds')}>
            {s.monitors.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" loading={save.isPending}>
          Save preferences
        </Button>
      </form>
    </Card>
  );
}
