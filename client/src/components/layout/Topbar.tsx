import { useSave } from '../alerts/data';
import { TriangleAlert } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  LogOut,
  Menu,
  Monitor as MonitorIcon,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  User,
} from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { findNavItemByPath } from '../../configuration/navigation';
import { logoutRequest } from '../../services/authService';
import { axiosClient } from '../../services/axiosClient';
import { clearAuthSession, setActiveWorkspace } from '../../store/authSlice';
import { useAppDispatch, useAppSelector } from '../../store/hooks';
import { setMobileNavOpen, setSearchOpen, setThemeMode, type ThemeMode } from '../../store/uiSlice';
import { DropdownMenu } from '../ui/DropdownMenu';
import { useToast } from '../ui/Toast';

function getInitials(name: string | undefined): string {
  if (!name) return 'U';
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? '').join('') || 'U';
}

const THEME_OPTIONS: Array<{ value: ThemeMode; label: string; icon: typeof Sun }> = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: MonitorIcon },
];

export function Topbar({ resolvedTheme }: { resolvedTheme: 'dark' | 'light' }) {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const { showToast } = useToast();

  const { user, workspaces, activeWorkspaceId } = useAppSelector((state) => state.auth);
  const themeMode = useAppSelector((state) => state.ui.themeMode);
  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeWorkspaceId) ?? workspaces[0] ?? null;

  const currentNav = findNavItemByPath(location.pathname);
  const queryClient = useQueryClient();

  const readOne = useSave(activeWorkspace?.id ?? '');
  const notificationsQuery = useQuery({
    queryKey: ['notifications', activeWorkspace?.id],
    queryFn: async () => {
      const { data } = await axiosClient.get<{
        unreadCount: number;
        items: Array<{
          id: string;
          title: string;
          message: string;
          severity?: string;
          readAt: string | null;
          createdAt: string;
        }>;
      }>('/notifications', { params: { workspaceId: activeWorkspace!.id } });
      return data;
    },
    enabled: Boolean(activeWorkspace?.id),
    refetchInterval: 30_000,
  });

  const markAllReadMutation = useMutation({
    mutationFn: async () => {
      await axiosClient.post('/notifications/read-all', {
        workspaceId: activeWorkspace!.id,
      });
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;
  const notificationItems = notificationsQuery.data?.items ?? [];

  const handleLogout = async () => {
    try {
      await logoutRequest();
      showToast({ tone: 'success', title: 'Signed out', description: 'Your session has ended.' });
    } catch {
      showToast({ tone: 'info', title: 'Session cleared locally.' });
    } finally {
      dispatch(clearAuthSession({ expired: false }));
      navigate('/login', { replace: true });
    }
  };

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-default)] bg-[var(--bg-sidebar)]/95 px-4 backdrop-blur sm:px-6">
      {/* Left: Mobile menu + Breadcrumb + Workspace Switcher */}
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={() => dispatch(setMobileNavOpen(true))}
          aria-label="Open navigation menu"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] lg:hidden cursor-pointer"
        >
          <Menu className="h-4.5 w-4.5" />
        </button>

        {/* Breadcrumb */}
        <nav
          aria-label="Breadcrumb"
          className="hidden min-w-0 items-center gap-1.5 text-sm sm:flex"
        >
          <span className="truncate text-[var(--text-secondary)]">
            {activeWorkspace?.name ?? 'Workspace'}
          </span>
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          <span className="truncate font-medium text-[var(--text-primary)]">
            {currentNav?.label ?? 'Overview'}
          </span>
        </nav>

        {/* Workspace switcher */}
        <DropdownMenu
          align="left"
          widthClass="w-64"
          ariaLabel="Switch workspace"
          trigger={
            <span className="inline-flex h-8 max-w-[max(60px,calc(100vw-280px))] sm:max-w-[180px] items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]">
              <Building2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" />
              <span className="truncate">{activeWorkspace?.name ?? 'Workspace'}</span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            </span>
          }
        >
          {(close) => (
            <div className="space-y-0.5">
              <p className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Workspaces
              </p>
              {workspaces.map((ws) => {
                const isActive = ws.id === activeWorkspace?.id;
                return (
                  <button
                    key={ws.id}
                    type="button"
                    onClick={() => {
                      dispatch(setActiveWorkspace(ws.id));
                      if (location.pathname.startsWith('/monitors/') && ws.id !== activeWorkspaceId)
                        navigate('/monitors');
                      close();
                      showToast({
                        tone: 'info',
                        title: `Switched to ${ws.name}`,
                        description: `Active role: ${ws.role}`,
                      });
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-[var(--text-primary)]">{ws.name}</p>
                      <p className="truncate capitalize text-[var(--text-secondary)]">{ws.role}</p>
                    </div>
                    {isActive && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" />
                    )}
                  </button>
                );
              })}
              <div className="my-1 border-t border-[var(--border-subtle)]" />
              <button
                type="button"
                onClick={() => {
                  close();
                  navigate('/onboarding');
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-soft)] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Create new workspace</span>
              </button>
            </div>
          )}
        </DropdownMenu>
      </div>

      {/* Right: Search, Notifications, Theme switcher, User profile */}
      <div className="flex shrink-0 items-center gap-2">
        {/* Global search trigger */}
        <button
          type="button"
          onClick={() => dispatch(setSearchOpen(true))}
          aria-label="Open global search"
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] px-2.5 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:w-48 cursor-pointer"
        >
          <Search className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden flex-1 text-left md:inline">Search pages...</span>
          <kbd className="hidden rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-sans text-[10px] text-[var(--text-muted)] md:inline">
            Ctrl K
          </kbd>
        </button>

        {/* Notifications dropdown */}
        <DropdownMenu
          widthClass="w-72 max-w-[calc(100vw-32px)] max-sm:fixed max-sm:inset-x-4 max-sm:top-14"
          ariaLabel="Notifications"
          trigger={
            <span className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]">
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-semibold text-white">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </span>
          }
        >
          {(close) => (
            <div className="p-2">
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-1 pb-2">
                <p className="text-xs font-semibold text-[var(--text-primary)]">
                  Notifications ({unreadCount})
                </p>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={() => markAllReadMutation.mutate()}
                    className="text-[11px] font-medium text-[var(--accent-primary)] hover:underline cursor-pointer"
                  >
                    Mark all read
                  </button>
                )}
              </div>
              {notificationItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-7 text-center">
                  <Bell className="mb-2 h-6 w-6 text-[var(--text-muted)]" aria-hidden="true" />
                  <p className="text-xs font-medium text-[var(--text-primary)]">
                    No notifications yet
                  </p>
                  <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                    Incident alerts and recovery notifications will appear here.
                  </p>
                </div>
              ) : (
                <ul className="mt-1 max-h-64 space-y-1 overflow-y-auto">
                  {notificationItems.slice(0, 10).map((n) => (
                    <li
                      key={n.id}
                      className={`rounded-lg px-2.5 py-2 text-xs ${
                        n.readAt ? 'opacity-65' : 'bg-[var(--accent-soft)]'
                      }`}
                    >
                      <p className="font-medium text-[var(--text-primary)]">
                        <TriangleAlert
                          size={13}
                          className={
                            n.severity === 'critical'
                              ? 'inline text-rose-500'
                              : 'inline text-indigo-400'
                          }
                        />{' '}
                        {n.title}
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-[11px] text-[var(--text-secondary)]">
                        {n.message}
                      </p>
                      {!n.readAt && (
                        <button
                          className="mt-1 text-indigo-400"
                          onClick={() =>
                            readOne.mutate({
                              url: '/notifications/' + n.id + '/read',
                              method: 'PATCH',
                            })
                          }
                        >
                          Mark read
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <button
                className="mt-2 w-full py-2 text-xs text-indigo-400"
                onClick={() => {
                  close();
                  navigate('/notifications');
                }}
              >
                View all notifications
              </button>
            </div>
          )}
        </DropdownMenu>

        {/* Theme switcher */}
        <DropdownMenu
          widthClass="w-40"
          ariaLabel="Switch theme"
          trigger={
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]">
              {resolvedTheme === 'dark' ? (
                <Moon className="h-4 w-4" />
              ) : (
                <Sun className="h-4 w-4" />
              )}
            </span>
          }
        >
          {(close) => (
            <div className="space-y-0.5">
              {THEME_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = themeMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      dispatch(setThemeMode(opt.value));
                      close();
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium cursor-pointer ${
                      active
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Icon className="h-3.5 w-3.5" />
                      {opt.label}
                    </span>
                    {active && <Check className="h-3.5 w-3.5" />}
                  </button>
                );
              })}
            </div>
          )}
        </DropdownMenu>

        {/* Profile dropdown */}
        <DropdownMenu
          widthClass="w-60"
          ariaLabel="User profile menu"
          trigger={
            <span className="inline-flex h-9 items-center gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] px-2 hover:bg-[var(--bg-hover)]">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-primary)] text-[11px] font-semibold text-white">
                {getInitials(user?.name)}
              </span>
              <span className="hidden max-w-[110px] truncate text-xs font-medium text-[var(--text-primary)] xl:inline">
                {user?.name ?? 'Account'}
              </span>
              <ChevronDown className="hidden h-3.5 w-3.5 text-[var(--text-muted)] xl:inline" />
            </span>
          }
        >
          {(close) => (
            <div className="space-y-0.5">
              <div className="border-b border-[var(--border-subtle)] px-2.5 py-2">
                <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                  {user?.name ?? 'Signed-in User'}
                </p>
                <p className="truncate text-[11px] text-[var(--text-secondary)]">
                  {user?.email ?? ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  close();
                  navigate('/settings?tab=profile');
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <User className="h-3.5 w-3.5" />
                <span>Profile settings</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  close();
                  navigate('/settings?tab=workspace');
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <Settings className="h-3.5 w-3.5" />
                <span>Workspace settings</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  close();
                  navigate('/settings?tab=appearance');
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <Sun className="h-3.5 w-3.5" />
                <span>Theme preferences</span>
              </button>
              <div className="my-1 border-t border-[var(--border-subtle)]" />
              <button
                type="button"
                onClick={() => {
                  close();
                  void handleLogout();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-rose-500 hover:bg-rose-500/10 cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Sign out</span>
              </button>
            </div>
          )}
        </DropdownMenu>
      </div>
    </header>
  );
}
