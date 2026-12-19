import { Building2, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { NAV_SECTIONS } from '../../configuration/navigation';
import { useAppDispatch, useAppSelector } from '../../store/hooks';
import { toggleSidebarCollapsed } from '../../store/uiSlice';
import { hasWorkspacePermission } from '../../utilities/permissions';
import { BrandMark } from '../BrandMark';

interface SidebarProps {
  collapsed?: boolean;
  onNavigate?: () => void;
  showCollapseToggle?: boolean;
}

export function Sidebar({
  collapsed = false,
  onNavigate,
  showCollapseToggle = true,
}: SidebarProps) {
  const dispatch = useAppDispatch();
  const { workspaces, activeWorkspaceId } = useAppSelector((state) => state.auth);
  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeWorkspaceId) ?? workspaces[0] ?? null;

  return (
    <div className="flex h-full flex-col bg-[var(--bg-sidebar)] text-[var(--text-primary)]">
      {/* Brand header */}
      <div
        className={`flex h-16 shrink-0 items-center border-b border-[var(--border-default)] ${
          collapsed ? 'justify-center px-2' : 'justify-between px-4'
        }`}
      >
        <NavLink
          to="/dashboard"
          onClick={onNavigate}
          className="flex min-w-0 items-center gap-2.5 rounded-lg"
          title="APIWatch Pro"
        >
          <BrandMark variant="solid" size="sm" />
          {!collapsed && (
            <span className="truncate text-base font-semibold tracking-tight text-[var(--text-primary)]">
              APIWatch Pro
            </span>
          )}
        </NavLink>

        {showCollapseToggle && !collapsed && (
          <button
            type="button"
            onClick={() => dispatch(toggleSidebarCollapsed())}
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
            className="rounded-lg p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Active workspace pill */}
      {!collapsed && activeWorkspace && (
        <div className="border-b border-[var(--border-subtle)] px-3 py-3">
          <div className="flex items-center gap-2.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] px-2.5 py-2">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--accent-soft)] text-[var(--accent-primary)]">
              <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                {activeWorkspace.name}
              </p>
              <p className="truncate text-[11px] capitalize text-[var(--text-secondary)]">
                {activeWorkspace.role}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Navigation sections */}
      <nav
        aria-label="Primary navigation"
        className="min-h-0 flex-1 overflow-y-auto px-2.5 py-3 space-y-5"
      >
        {NAV_SECTIONS.map((section) => {
          const visibleItems = section.items.filter(
            (item) =>
              !item.permission ||
              !activeWorkspace ||
              hasWorkspacePermission(activeWorkspace, item.permission),
          );

          if (visibleItems.length === 0) {
            return null;
          }

          return (
            <div key={section.title}>
              {!collapsed && (
                <p className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {section.title}
                </p>
              )}
              <ul className="space-y-0.5">
                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        onClick={onNavigate}
                        title={collapsed ? item.label : undefined}
                        aria-label={collapsed ? item.label : undefined}
                        className={({ isActive }) =>
                          `group relative flex items-center rounded-lg text-sm font-medium transition-colors ${
                            collapsed ? 'justify-center px-2 py-2.5' : 'gap-2.5 px-2.5 py-2'
                          } ${
                            isActive
                              ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                          }`
                        }
                      >
                        {({ isActive }) => (
                          <>
                            {isActive && (
                              <span
                                aria-hidden="true"
                                className="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-full bg-[var(--accent-primary)]"
                              />
                            )}
                            <Icon className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
                            {!collapsed && <span className="truncate">{item.label}</span>}
                          </>
                        )}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      {/* Expand toggle footer when collapsed */}
      {showCollapseToggle && collapsed && (
        <div className="border-t border-[var(--border-default)] p-2 flex justify-center">
          <button
            type="button"
            onClick={() => dispatch(toggleSidebarCollapsed())}
            aria-label="Expand sidebar"
            title="Expand sidebar"
            className="rounded-lg p-2 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        </div>
      )}

      {!collapsed && (
        <div className="border-t border-[var(--border-default)] px-4 py-3 text-[11px] text-[var(--text-muted)]">
          APIWatch Pro · Phase 4 UI
        </div>
      )}
    </div>
  );
}
