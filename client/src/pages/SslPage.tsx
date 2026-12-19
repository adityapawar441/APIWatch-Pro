import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ShieldCheck, RefreshCw } from 'lucide-react';
import { AppLayout } from '../layouts/AppLayout';
import { useAppSelector } from '../store/hooks';
import { Button } from '../components/ui';
import { field, muted } from '../components/alerts/data';
import { useResource, useSave, box, date, line } from '../services/availability';
import { extractApiErrorMessage } from '../services/axiosClient';
type Cert = {
  id: string;
  hostname: string;
  port: number;
  issuer: string;
  validTo: string;
  validFrom: string;
  lastCheckedAt: string;
  lastSuccessfulCheckAt: string;
  subject: string;
  serialNumber: string;
  fingerprint256: string;
  hostnameValid: boolean;
  authorizationStatus: boolean;
  daysRemaining: number | null;
  certificateStatus: string;
  thresholds: number[];
  history: { at: string; event: string; validTo: string; fingerprint256: string }[];
  active: boolean;
  sanitizedErrorMessage?: string;
};
function color(status: string) {
  return status === 'Valid'
    ? 'text-emerald-500'
    : status === 'Expiring soon'
      ? 'text-amber-500'
      : ['Expired', 'Invalid', 'Not yet valid'].includes(status)
        ? 'text-rose-500'
        : '';
}
const statuses = [
  'Valid',
  'Expiring soon',
  'Expired',
  'Invalid',
  'Not yet valid',
  'Unknown',
  'Check failed',
];
function Board({ ws, write }: { ws: string; write: boolean }) {
  const { id } = useParams();
  const list = useResource<{ items: Cert[] }>(ws, '/ssl', !id),
    detail = useResource<Cert>(ws, '/ssl/' + id, !!id),
    alerts = useResource<{ createdAt: string; channelType: string; deliveryStatus: string }[]>(
      ws,
      '/ssl/' + id + '/notifications',
      !!id,
    );
  const save = useSave(ws);
  const [search, setSearch] = useState(''),
    [status, setStatus] = useState(''),
    [page, setPage] = useState(0),
    [order, setOrder] = useState(1);
  const all = list.data?.items ?? [],
    items = all
      .filter(
        (c) =>
          c.hostname.includes(search.toLowerCase()) && (!status || c.certificateStatus === status),
      )
      .sort(
        (a, b) =>
          order * ((Date.parse(a.validTo) || Infinity) - (Date.parse(b.validTo) || Infinity)),
      );
  const c = detail.data,
    err = list.error || detail.error || save.error || alerts.error;
  const refresh = (v: Cert) =>
    write && (
      <Button
        variant="outline"
        size="sm"
        disabled={!v.active || save.isPending}
        onClick={() => save.mutate({ url: '/ssl/' + v.id + '/check' })}
      >
        <RefreshCw size={14} />
        Check now
      </Button>
    );
  return (
    <div className="space-y-5 text-sm">
      <div className={line}>
        <ShieldCheck className="text-indigo-500" />
        <h1 className="text-xl font-bold mr-auto">SSL Certificate Monitoring</h1>
        {id ? (
          <Link to="/ssl">All certificates</Link>
        ) : (
          <Button onClick={() => list.refetch()}>Refresh list</Button>
        )}
      </div>
      {save.isSuccess && (
        <p role="status">
          {save.variables.method === 'patch'
            ? 'Reminder settings saved.'
            : 'Check complete. Review the certificate status below.'}
        </p>
      )}
      {err && <p role="alert">{extractApiErrorMessage(err)}</p>}
      {(id ? detail : list).isLoading && <p>Loading certificates…</p>}
      {!id && list.data && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {[
              'HTTPS monitors',
              'Valid',
              'Expiring soon',
              'Expired',
              'Invalid',
              'Unknown / failed',
            ].map((label, i) => (
              <div key={label} className={box}>
                <p className={muted}>{label}</p>
                <strong className="text-2xl">
                  {!i
                    ? all.length
                    : all.filter((v) =>
                        (i === 4
                          ? statuses.slice(3, 5)
                          : i === 5
                            ? statuses.slice(5)
                            : [label]
                        ).includes(v.certificateStatus),
                      ).length}
                </strong>
              </div>
            ))}
          </div>
          <div className={box}>
            <div className="grid gap-3 sm:grid-cols-3">
              <input
                className={field}
                placeholder="Search domains"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
              />
              <select
                aria-label="Certificate status"
                className={field}
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">All statuses</option>
                {statuses.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <Button variant="outline" onClick={() => setOrder(-order)}>
                Expiry {order === 1 ? '↑' : '↓'}
              </Button>
            </div>
            {!items.length && <p>No matching HTTPS monitors.</p>}
            {items.slice(page * 10, page * 10 + 10).map((v) => (
              <div
                key={v.id}
                className="grid gap-3 border-t border-[var(--border-default)] pt-4 sm:grid-cols-2 xl:grid-cols-4 items-center break-words"
              >
                <div>
                  <Link className="font-semibold underline underline-offset-4" to={'/ssl/' + v.id}>
                    {v.hostname}:{v.port}
                  </Link>
                  <p className={muted}>{v.issuer || 'Issuer unavailable'}</p>
                </div>
                <div>
                  From {date(v.validFrom)}
                  <br />
                  Until {date(v.validTo)}
                </div>
                <div>
                  <strong className={color(v.certificateStatus)}>{v.certificateStatus}</strong>{' '}
                  {v.daysRemaining != null && v.daysRemaining + ' days'}
                  <p className={muted}>Checked {date(v.lastCheckedAt)}</p>
                </div>
                <div className={line}>
                  {refresh(v)}
                  <Link to={'/ssl/' + v.id}>Details & history</Link>
                </div>
              </div>
            ))}
            <div className={line}>
              <Button variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              {page + 1}
              <Button
                variant="outline"
                disabled={items.length <= (page + 1) * 10}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </>
      )}
      {c && (
        <>
          <section className={box}>
            <div className={line}>
              <h2 className="font-semibold text-lg break-all">
                {c.hostname}:{c.port}
              </h2>
              {refresh(c)}
            </div>
            <strong className={color(c.certificateStatus)}>
              {c.certificateStatus}{' '}
              {c.daysRemaining !== null && ' · ' + c.daysRemaining + ' days remaining'}
            </strong>
            {c.sanitizedErrorMessage && (
              <p>
                {c.sanitizedErrorMessage}. Metadata below reflects the last observed certificate.
              </p>
            )}
            {c.validTo && (
              <progress
                aria-label="Validity remaining"
                className="block mt-3 w-full accent-indigo-500"
                max={100}
                value={Math.max(
                  0,
                  (100 * (Date.parse(c.validTo) - Date.now())) /
                    (Date.parse(c.validTo) - Date.parse(c.validFrom)),
                )}
              />
            )}
            <dl className="grid gap-4 sm:grid-cols-2">
              {Object.entries({
                Subject: c.subject,
                Issuer: c.issuer,
                From: date(c.validFrom),
                Until: date(c.validTo),
                Serial: c.serialNumber,
                'SHA-256': c.fingerprint256,
                'Hostname matches': c.hostnameValid,
                'TLS authorized': c.authorizationStatus,
                'Last check': date(c.lastCheckedAt),
                'Last successful check': date(c.lastSuccessfulCheckAt),
              }).map(([k, v]) => (
                <div key={k}>
                  <dt className={muted}>{k}</dt>
                  <dd className="break-all">{String(v ?? '—')}</dd>
                </div>
              ))}
            </dl>
          </section>
          <form
            key={c.id + c.thresholds.join()}
            className={box}
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate({
                url: '/ssl/' + id + '/settings',
                method: 'patch',
                data: { thresholds: new FormData(e.currentTarget).getAll('days').map(Number) },
              });
            }}
          >
            <h2 className="font-semibold">Expiry reminders</h2>
            <p>
              Shared across this workspace for the same host and port. Configure recipients with a{' '}
              <Link className="underline" to="/alerts">
                Certificate expiry alert rule
              </Link>
              .
            </p>
            <div className={line}>
              {[30, 15, 7, 3, 1, 0].map((n) => (
                <label key={n}>
                  <input
                    type="checkbox"
                    disabled={!write}
                    name="days"
                    value={n}
                    defaultChecked={c.thresholds.includes(n)}
                  />{' '}
                  {n ? n + 'd' : 'Expired'}
                </label>
              ))}
              {write && <Button type="submit">Save reminders</Button>}
            </div>
          </form>
          <section className={box}>
            <h2>Certificate history</h2>
            {c.history?.length
              ? [...c.history].reverse().map((h) => (
                  <p key={h.at} className="break-all">
                    {date(h.at)} · {h.event} · Expires {date(h.validTo)} · {h.fingerprint256}
                  </p>
                ))
              : 'No observations'}
            <h2>Reminder history</h2>
            {alerts.data?.length
              ? alerts.data.map((a, i) => (
                  <p key={i}>
                    {date(a.createdAt)} · {a.channelType} · {a.deliveryStatus}
                  </p>
                ))
              : 'No deliveries'}
          </section>
        </>
      )}
    </div>
  );
}
export function SslPage() {
  const { workspaces, activeWorkspaceId } = useAppSelector((s) => s.auth);
  const ws = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0];
  return (
    <AppLayout>{ws && <Board key={ws.id} ws={ws.id} write={ws.role !== 'viewer'} />}</AppLayout>
  );
}
