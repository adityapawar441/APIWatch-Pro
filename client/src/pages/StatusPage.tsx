import { BrandMark } from '../components/BrandMark';
import { StatusBadge, type BadgeTone } from '../components/StatusBadge';
import { useHealthStatus } from '../hooks/useHealthStatus';
import type { DatabaseConnectionState } from '../types/health';

function getDatabaseBadge(
  loading: boolean,
  backendConnected: boolean,
  status?: DatabaseConnectionState,
): { label: string; tone: BadgeTone } {
  if (loading) {
    return { label: 'Checking...', tone: 'neutral' };
  }

  if (!backendConnected) {
    return { label: 'Unavailable', tone: 'neutral' };
  }

  switch (status) {
    case 'connected':
      return { label: 'Connected', tone: 'success' };
    case 'connecting':
      return { label: 'Connecting', tone: 'warning' };
    case 'not_configured':
      return { label: 'Not configured', tone: 'warning' };
    case 'error':
      return { label: 'Error', tone: 'danger' };
    default:
      return { label: 'Disconnected', tone: 'danger' };
  }
}

export function StatusPage() {
  const health = useHealthStatus();

  const backendBadge: { label: string; tone: BadgeTone } = health.loading
    ? { label: 'Checking...', tone: 'neutral' }
    : health.connected
      ? { label: 'Connected', tone: 'success' }
      : { label: 'Disconnected', tone: 'danger' };

  const databaseBadge = getDatabaseBadge(
    health.loading,
    health.connected,
    health.data?.database.status,
  );

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-100">
      <header className="mx-auto max-w-5xl px-6 py-5">
        <div className="flex items-center gap-3 pb-4 border-b border-slate-800/80">
          <BrandMark variant="solid" size="sm" />
          <span className="text-lg font-semibold tracking-tight text-white">APIWatch Pro</span>
        </div>
      </header>

      <main className="mx-auto flex max-w-5xl flex-col items-center justify-center px-6 pt-16 pb-24">
        <div className="flex flex-col items-center text-center">
          <div className="mb-5">
            <BrandMark variant="outline" size="lg" />
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">APIWatch Pro</h1>
          <p className="mt-3 text-base text-slate-400">
            Intelligent API Observability &amp; Incident Management
          </p>
        </div>

        <section
          aria-label="System connection status"
          className="mt-10 w-full max-w-3xl overflow-hidden rounded-2xl border border-slate-800/90 bg-[#0b101d]"
        >
          <div className="divide-y divide-slate-800/80">
            <div className="flex items-center justify-between px-6 py-5">
              <span className="text-base font-medium text-slate-200">Frontend</span>
              <StatusBadge label="Running" tone="success" />
            </div>

            <div className="flex items-center justify-between px-6 py-5">
              <span className="text-base font-medium text-slate-200">Backend</span>
              <StatusBadge label={backendBadge.label} tone={backendBadge.tone} />
            </div>

            <div className="flex items-center justify-between px-6 py-5">
              <span className="text-base font-medium text-slate-200">Database</span>
              <StatusBadge label={databaseBadge.label} tone={databaseBadge.tone} />
            </div>
          </div>
        </section>

        {health.error && (
          <p className="mt-5 text-sm text-rose-400/90" role="status">
            Backend API could not be reached. Ensure the server is running on port 5000.
          </p>
        )}
      </main>
    </div>
  );
}
