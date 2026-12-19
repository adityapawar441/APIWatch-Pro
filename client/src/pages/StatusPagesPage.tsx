import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { AppLayout } from '../layouts/AppLayout';
import { useAppSelector } from '../store/hooks';
import { Button } from '../components/ui';
import { field, muted } from '../components/alerts/data';
import { useResource, useSave, box, date, line } from '../services/availability';
import { extractApiErrorMessage } from '../services/axiosClient';
import {
  pageSchema,
  announcement,
  windowSchema,
  type PageInput,
} from '../../../server/src/types/status';
import { StatusView, type Snapshot } from './PublicStatusPage';
type Page = PageInput & {
  id: string;
  publicationStatus: string;
  isPublished: boolean;
  updatedAt: string;
  updates: { incidentId: string; title: string }[];
};
type Options = {
  monitors: { _id: string; name: string }[];
  incidents: { _id: string; title: string; monitorId: string }[];
};
type Window = {
  _id: string;
  pageId: string;
  title: string;
  publicDescription: string;
  affectedMonitorIds: string[];
  expectedImpact: string;
  startTime: string;
  endTime: string;
  isPublic: boolean;
  status: string;
};
const empty: PageInput = {
  name: '',
  organizationName: '',
  slug: '',
  description: '',
  monitorIds: [],
  publicServiceNames: [],
  serviceGroups: [],
  theme: 'light',
  logoUrl: '',
  primaryColor: '#4f46e5',
  showIncidentHistory: true,
  showMaintenance: true,
  showUptime: true,
  historyDays: 30,
};
const root = '/status-pages';
const link = (p: Page) => location.origin + '/status/' + p.slug;
function Editor({
  initial,
  options,
  finish,
  ws,
}: {
  initial?: Page;
  options: Options;
  finish: (id: string) => void;
  ws: string;
}) {
  const [step, next] = useState(0),
    [error, set] = useState('');
  const { register, watch, setValue, handleSubmit } = useForm<PageInput>({
    defaultValues: initial
      ? Object.fromEntries(
          Object.keys(empty).map((k) => [
            k,
            initial[k as keyof PageInput] ?? empty[k as keyof PageInput],
          ]),
        )
      : empty,
  });
  const p = watch(),
    save = useSave(ws);
  function move(i: number, up: boolean) {
    for (const key of ['monitorIds', 'publicServiceNames', 'serviceGroups'] as const) {
      const a = [...p[key]],
        removed = a.splice(i, 1);
      if (up) a.splice(i - 1, 0, ...removed);
      setValue(key, a);
    }
  }
  return (
    <form
      className={box}
      onSubmit={handleSubmit((v) => {
        if (step < 3) {
          next(step + 1);
          return;
        }
        const data = pageSchema.safeParse(v);
        if (!data.success) {
          set(data.error.issues.map((e) => e.path.join('.') + ' ' + e.message).join(' · '));
          return;
        }
        save.mutate(
          {
            url: root + (initial ? '/' + initial.id : ''),
            method: initial ? 'patch' : 'post',
            data: data.data,
          },
          { onSuccess: (r) => finish(r.statusPage.id) },
        );
      })}
    >
      <h2 className="font-semibold">
        Step {step + 1} of 5 ·{' '}
        {['Basic information', 'Select services', 'Appearance', 'Visibility'][step]}
      </h2>
      {step === 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {(['name', 'organizationName', 'slug', 'description'] as const).map((k, i) => (
            <label key={k}>
              {['Page title', 'Organization', 'URL slug', 'Public description'][i]}
              <input className={field} required={i !== 3} {...register(k)} />
            </label>
          ))}
        </div>
      )}
      {step === 1 && (
        <>
          <select
            className={field}
            aria-label="Add service"
            value=""
            onChange={(e) => {
              if (e.target.value) {
                setValue('monitorIds', [...p.monitorIds, e.target.value]);
                setValue('publicServiceNames', [...p.publicServiceNames, '']);
                setValue('serviceGroups', [...p.serviceGroups, '']);
              }
            }}
          >
            <option value="">Add workspace monitor…</option>
            {options.monitors
              .filter((m) => !p.monitorIds.includes(m._id))
              .map((m) => (
                <option key={m._id} value={m._id}>
                  {m.name}
                </option>
              ))}
          </select>
          {p.monitorIds.map((id, i) => (
            <div key={id} className="grid gap-3 sm:grid-cols-2">
              <p className="sm:col-span-2">
                Private monitor ·{' '}
                {options.monitors.find((m) => m._id === id)?.name ?? 'Unavailable'}
              </p>
              {(['publicServiceNames', 'serviceGroups'] as const).map((k) => (
                <input
                  className={field}
                  required={k === 'publicServiceNames'}
                  placeholder={
                    k === 'publicServiceNames' ? 'Public service name' : 'Group (optional)'
                  }
                  key={k}
                  value={p[k][i] ?? ''}
                  onChange={(e) =>
                    setValue(
                      k,
                      p[k].map((v, j) => (i === j ? e.target.value : v)),
                    )
                  }
                />
              ))}
              <div className={line}>
                <Button type="button" disabled={!i} onClick={() => move(i, true)}>
                  Move up
                </Button>
                <Button type="button" variant="outline" onClick={() => move(i, false)}>
                  Remove
                </Button>
              </div>
            </div>
          ))}
        </>
      )}
      {step === 2 && (
        <>
          <label>
            Public HTTPS logo URL
            <input className={field} {...register('logoUrl')} />
          </label>
          <label className={line}>
            Brand color
            <input type="color" {...register('primaryColor')} />
          </label>
          <select className={field} aria-label="Theme" {...register('theme')}>
            <option>light</option>
            <option>dark</option>
          </select>
        </>
      )}
      {step === 3 && (
        <>
          {(['showUptime', 'showIncidentHistory', 'showMaintenance'] as const).map((k, i) => (
            <label className={line} key={k}>
              <input type="checkbox" {...register(k)} />
              {['Observed uptime', 'Resolved incident history', 'Maintenance announcements'][i]}
            </label>
          ))}
          <label>
            History
            <select className={field} {...register('historyDays', { valueAsNumber: true })}>
              {[7, 30, 90].map((n) => (
                <option key={n} value={n}>
                  {n} days
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      {(error || save.error) && <p role="alert">{error || extractApiErrorMessage(save.error)}</p>}
      <div className={line}>
        {step > 0 && (
          <Button type="button" variant="outline" onClick={() => next(step - 1)}>
            Back
          </Button>
        )}
        <Button type="submit" loading={save.isPending}>
          {step === 3 ? 'Save & preview' : 'Continue'}
        </Button>
      </div>
    </form>
  );
}
function Announcements({ p, ws, options }: { p: Page; ws: string; options: Options }) {
  const save = useSave(ws),
    windows = useResource<{ items: Window[] }>(ws, '/maintenance');
  const [edit, select] = useState<Window>(),
    [error, set] = useState('');
  const url = root + '/' + p.id + '/incidents';
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className={box}>
        <h2 className="font-bold">Public incident updates</h2>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const data = announcement.safeParse(Object.fromEntries(new FormData(form)));
            if (!data.success) return set('Check the incident title and description.');
            if (confirm('Approve this update for public display?'))
              save.mutate(
                { url, data: data.data },
                {
                  onSuccess: () => {
                    form.reset();
                    set('');
                  },
                },
              );
          }}
        >
          <select required className={field} name="incidentId">
            <option value="">Select internal incident</option>
            {options.incidents
              .filter((i) => p.monitorIds.includes(i.monitorId))
              .map((i) => (
                <option key={i._id} value={i._id}>
                  {i.title}
                </option>
              ))}
          </select>
          <input className={field} name="title" placeholder="Public title" required />
          <textarea
            name="description"
            required
            className={field}
            placeholder="Customer update or resolution summary"
          />
          <select className={field} name="stage">
            {['Investigating', 'Identified', 'Monitoring', 'Resolved'].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
          <Button type="submit">Approve update</Button>
        </form>
        {[...new Map(p.updates.map((u) => [u.incidentId, u])).values()].map((u) => (
          <div className={line} key={u.incidentId}>
            {u.title}
            <Button
              variant="outline"
              onClick={() => save.mutate({ url: url + '/' + u.incidentId, method: 'delete' })}
            >
              Withdraw timeline
            </Button>
          </div>
        ))}
      </section>
      <section className={box}>
        <h2 className="font-bold">Maintenance · UTC</h2>
        <form
          key={edit?._id ?? 'new'}
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget,
              f = new FormData(form);
            const data = windowSchema.safeParse({
              ...Object.fromEntries(f),
              pageId: p.id,
              timezone: 'UTC',
              isPublic: f.has('isPublic'),
              affectedMonitorIds: f.getAll('affectedMonitorIds'),
              startTime: f.get('startTime') + ':00Z',
              endTime: f.get('endTime') + ':00Z',
            });
            if (!data.success)
              return set(
                data.error.issues.map((i) => i.path.join('.') + ' ' + i.message).join(' · '),
              );
            if (
              data.data.isPublic &&
              !confirm('Approve this maintenance announcement for public display?')
            )
              return;
            save.mutate(
              {
                url: '/maintenance' + (edit ? '/' + edit._id : ''),
                method: edit ? 'patch' : 'post',
                data: data.data,
              },
              {
                onSuccess: () => {
                  form.reset();
                  select(undefined);
                  set('');
                },
              },
            );
          }}
        >
          {(['title', 'publicDescription', 'expectedImpact'] as const).map((k, i) => (
            <input
              className={field}
              key={k}
              name={k}
              defaultValue={edit?.[k]}
              placeholder={['Window title', 'Public description', 'Expected impact'][i]}
              required={i < 2}
            />
          ))}
          {(['startTime', 'endTime'] as const).map((k) => (
            <label className="block" key={k}>
              {k === 'startTime' ? 'Start' : 'End'}
              <input
                required
                type="datetime-local"
                className={field}
                name={k}
                defaultValue={edit?.[k].slice(0, 16)}
              />
            </label>
          ))}
          {p.monitorIds.map((id, i) => (
            <label key={id} className={line}>
              <input
                type="checkbox"
                name="affectedMonitorIds"
                value={id}
                defaultChecked={edit?.affectedMonitorIds.includes(id)}
              />
              {p.publicServiceNames[i]}
            </label>
          ))}
          <label className={line}>
            <input type="checkbox" name="isPublic" defaultChecked={edit?.isPublic} />
            Public announcement
          </label>
          <Button type="submit">Save maintenance</Button>
        </form>
        {windows.data?.items
          .filter((w) => w.pageId === p.id && w.status !== 'Cancelled')
          .map((w) => (
            <div className={line} key={w._id}>
              {w.title} · {date(w.startTime)}
              <Button onClick={() => select(w)}>Edit</Button>
              <Button
                variant="outline"
                onClick={() => save.mutate({ url: '/maintenance/' + w._id, method: 'delete' })}
              >
                Cancel
              </Button>
            </div>
          ))}
      </section>
      {(error || save.error || windows.error) && (
        <p role="alert">{error || extractApiErrorMessage(save.error || windows.error)}</p>
      )}
    </div>
  );
}
function Manage({ ws, admin }: { ws: string; admin: boolean }) {
  const [focus, open] = useState(''),
    [edit, change] = useState(false);
  const pages = useResource<{ items: Page[] }>(ws, root),
    options = useResource<Options>(ws, root + '/options', admin),
    save = useSave(ws);
  const p = pages.data?.items.find((v) => v.id === focus);
  const preview = useResource<{ statusPage: Snapshot }>(
    ws,
    root + '/' + focus + '/preview',
    !!p && !edit,
  );
  const error = pages.error || save.error || options.error || preview.error;
  return (
    <div className="space-y-5 text-sm [overflow-wrap:anywhere]">
      <div className={line}>
        <h1 className="mr-auto text-2xl font-bold">Status Pages</h1>
        {focus ? (
          <Button
            variant="outline"
            onClick={() => {
              open('');
              change(false);
            }}
          >
            All pages
          </Button>
        ) : (
          admin && (
            <Button
              onClick={() => {
                open('new');
                change(true);
              }}
            >
              Create Status Page
            </Button>
          )
        )}
      </div>
      {error && <p role="alert">{extractApiErrorMessage(error)}</p>}
      {!focus && pages.data?.items.length === 0 && (
        <p className={box}>No public pages yet. New pages start as private drafts.</p>
      )}
      {!focus &&
        pages.data?.items.map((v) => (
          <article key={v.id} className={box}>
            <div className={line}>
              <strong className="mr-auto text-lg">{v.name}</strong>
              {v.publicationStatus} · {v.monitorIds.length} services
            </div>
            <p>{link(v)}</p>
            <p className={muted}>Updated {date(v.updatedAt)}</p>
            <div className={line}>
              <Button onClick={() => open(v.id)}>Preview & manage</Button>
              <Button variant="outline" onClick={() => navigator.clipboard.writeText(link(v))}>
                Copy public link
              </Button>
              {admin && (
                <Button
                  variant="ghost"
                  onClick={() =>
                    confirm('Delete this page and its announcements?') &&
                    save.mutate({ url: root + '/' + v.id, method: 'delete' })
                  }
                >
                  Delete
                </Button>
              )}
            </div>
          </article>
        ))}
      {edit && options.data && (
        <Editor
          initial={p}
          ws={ws}
          options={options.data}
          finish={(id) => {
            change(false);
            open(id);
          }}
        />
      )}
      {p && !edit && (
        <>
          <div className={box}>
            <h2>Preview · {p.publicationStatus}</h2>
            <p>{link(p)}</p>
            {admin && (
              <div className={line}>
                {!p.isPublished && (
                  <Button variant="outline" onClick={() => change(true)}>
                    Edit
                  </Button>
                )}
                <Button
                  disabled={save.isPending || !preview.data || !!preview.error}
                  onClick={() => {
                    if (
                      p.isPublished ||
                      confirm(
                        'Publish the preview, including listed services and approved announcements?',
                      )
                    )
                      save.mutate({
                        url: root + '/' + p.id + (p.isPublished ? '/unpublish' : '/publish'),
                        data: { confirm: true },
                      });
                  }}
                >
                  {p.isPublished ? 'Unpublish' : 'Publish'}
                </Button>
              </div>
            )}
          </div>
          {preview.data && <StatusView data={preview.data.statusPage} />}
          {options.data && <Announcements p={p} ws={ws} options={options.data} />}
        </>
      )}
    </div>
  );
}
export function StatusPagesPage() {
  const { workspaces, activeWorkspaceId } = useAppSelector((s) => s.auth);
  const ws = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0];
  return (
    <AppLayout>
      {ws && <Manage key={ws.id} ws={ws.id} admin={['admin', 'owner'].includes(ws.role)} />}
    </AppLayout>
  );
}
