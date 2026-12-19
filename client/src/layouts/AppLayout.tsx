import type { ReactNode } from 'react';
import { GlobalSearchDialog } from '../components/layout/GlobalSearchDialog';
import { Sidebar } from '../components/layout/Sidebar';
import { Topbar } from '../components/layout/Topbar';
import { Drawer } from '../components/ui/Drawer';
import { useThemeSync } from '../hooks/useThemeSync';
import { Radio } from 'lucide-react';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { setMobileNavOpen } from '../store/uiSlice';

interface AppLayoutProps {
  children: ReactNode;
}

export function AppLayout({ children }: AppLayoutProps) {
  const dispatch = useAppDispatch();
  const resolvedTheme = useThemeSync();
  const status = useAppSelector((state) => state.ui.socketStatus);
  const { sidebarCollapsed, mobileNavOpen } = useAppSelector((state) => state.ui);

  return (
    <div className="flex min-h-screen w-full bg-[var(--bg-main)] text-[var(--text-primary)]">
      {/* Desktop collapsible sidebar */}
      <aside
        className={`hidden shrink-0 border-r border-[var(--border-default)] transition-[width] duration-200 lg:sticky lg:top-0 lg:block lg:h-screen ${
          sidebarCollapsed ? 'lg:w-[72px]' : 'lg:w-[248px]'
        }`}
      >
        <Sidebar collapsed={sidebarCollapsed} />
      </aside>

      {/* Mobile navigation drawer */}
      <Drawer
        open={mobileNavOpen}
        onClose={() => dispatch(setMobileNavOpen(false))}
        title="APIWatch Pro navigation"
      >
        <Sidebar
          collapsed={false}
          showCollapseToggle={false}
          onNavigate={() => dispatch(setMobileNavOpen(false))}
        />
      </Drawer>

      {/* Main area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar resolvedTheme={resolvedTheme} />
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto w-full max-w-[1380px] space-y-6">
            <div
              role="status"
              className="flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--text-secondary)]"
            >
              <Radio
                className={status === 'Live' ? 'size-4 text-emerald-500' : 'size-4 text-amber-500'}
              />{' '}
              {status}{' '}
              {status !== 'Live' && <span>· Data may be stale · REST fallback every 15s</span>}
            </div>
            {children}
          </div>
        </main>
      </div>

      <GlobalSearchDialog />
    </div>
  );
}
