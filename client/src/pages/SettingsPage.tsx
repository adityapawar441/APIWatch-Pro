import { Building2, Monitor, Moon, Sun, User } from 'lucide-react';
import { Badge, Card, PageHeader } from '../components/ui';
import { AppLayout } from '../layouts/AppLayout';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { setThemeMode, type ThemeMode } from '../store/uiSlice';

const THEME_CHOICES: Array<{
  mode: ThemeMode;
  label: string;
  description: string;
  icon: typeof Sun;
}> = [
  {
    mode: 'dark',
    label: 'Dark mode',
    description: 'High-contrast dark navy interface built for observability workflows.',
    icon: Moon,
  },
  {
    mode: 'light',
    label: 'Light mode',
    description: 'Clean light canvas for bright environments.',
    icon: Sun,
  },
  {
    mode: 'system',
    label: 'System preference',
    description: 'Automatically matches your operating system theme.',
    icon: Monitor,
  },
];

export function SettingsPage() {
  const dispatch = useAppDispatch();
  const { user, workspaces, activeWorkspaceId } = useAppSelector((state) => state.auth);
  const themeMode = useAppSelector((state) => state.ui.themeMode);

  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeWorkspaceId) ?? workspaces[0] ?? null;

  return (
    <AppLayout>
      <PageHeader
        title="Settings"
        description="Manage appearance preferences and inspect your account and active workspace."
      />

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Theme Preferences (functional) */}
        <Card padding="lg" className="lg:col-span-2">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Appearance</h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Your theme preference is saved locally on this browser. No authentication data is stored
            in localStorage.
          </p>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {THEME_CHOICES.map((choice) => {
              const Icon = choice.icon;
              const active = themeMode === choice.mode;
              return (
                <button
                  key={choice.mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() => dispatch(setThemeMode(choice.mode))}
                  className={`flex flex-col items-start gap-2 rounded-xl border p-4 text-left transition-colors cursor-pointer ${
                    active
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-default)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 items-center justify-center rounded-lg ${
                      active
                        ? 'bg-[var(--accent-primary)] text-white'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div>
                    <p className="text-sm font-medium text-[var(--text-primary)]">{choice.label}</p>
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      {choice.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </Card>

        {/* Profile info */}
        <Card padding="lg">
          <div className="flex items-center gap-2.5">
            <User className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">Account profile</h2>
          </div>
          <dl className="mt-4 space-y-3 text-sm">
            <div>
              <dt className="text-xs text-[var(--text-secondary)]">Full name</dt>
              <dd className="mt-0.5 font-medium text-[var(--text-primary)]">{user?.name ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--text-secondary)]">Email address</dt>
              <dd className="mt-0.5 font-medium text-[var(--text-primary)]">
                {user?.email ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--text-secondary)]">Account status</dt>
              <dd className="mt-1">
                <Badge tone="success" className="capitalize">
                  {user?.accountStatus ?? 'active'}
                </Badge>
              </dd>
            </div>
          </dl>
        </Card>

        {/* Active workspace info */}
        <Card padding="lg">
          <div className="flex items-center gap-2.5">
            <Building2 className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">Active workspace</h2>
          </div>
          <dl className="mt-4 space-y-3 text-sm">
            <div>
              <dt className="text-xs text-[var(--text-secondary)]">Workspace name</dt>
              <dd className="mt-0.5 font-medium text-[var(--text-primary)]">
                {activeWorkspace?.name ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--text-secondary)]">Slug</dt>
              <dd className="mt-0.5 font-mono text-xs font-medium text-[var(--accent-primary)]">
                /{activeWorkspace?.slug ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--text-secondary)]">Your role</dt>
              <dd className="mt-1">
                <Badge tone="info" className="capitalize">
                  {activeWorkspace?.role ?? '—'}
                </Badge>
              </dd>
            </div>
          </dl>
        </Card>
      </div>
    </AppLayout>
  );
}
