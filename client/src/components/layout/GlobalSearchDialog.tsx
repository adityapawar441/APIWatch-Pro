import { CornerDownLeft, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ALL_NAV_ITEMS } from '../../configuration/navigation';
import { useAppDispatch, useAppSelector } from '../../store/hooks';
import { setSearchOpen } from '../../store/uiSlice';
import { hasWorkspacePermission } from '../../utilities/permissions';
import { Modal } from '../ui/Modal';

export function GlobalSearchDialog() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const searchOpen = useAppSelector((state) => state.ui.searchOpen);
  const { workspaces, activeWorkspaceId } = useAppSelector((state) => state.auth);
  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeWorkspaceId) ?? workspaces[0] ?? null;

  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleShortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        dispatch(setSearchOpen(!searchOpen));
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [dispatch, searchOpen]);

  useEffect(() => {
    if (searchOpen) {
      setQuery('');
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [searchOpen]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ALL_NAV_ITEMS.filter((item) => {
      if (
        item.permission &&
        activeWorkspace &&
        !hasWorkspacePermission(activeWorkspace, item.permission)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.to.toLowerCase().includes(q)
      );
    });
  }, [query, activeWorkspace]);

  const handleSelect = (path: string) => {
    dispatch(setSearchOpen(false));
    navigate(path);
  };

  return (
    <Modal
      open={searchOpen}
      onClose={() => dispatch(setSearchOpen(false))}
      title="Quick navigation"
      description="Jump to any authorized page in APIWatch Pro"
      size="md"
    >
      <div className="relative mb-3">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
          aria-hidden="true"
        />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search pages (e.g. monitors, incidents, settings)..."
          className="h-10 w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-main)] pr-3 pl-9 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)]"
        />
      </div>

      <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-default)]">
        {results.length === 0 ? (
          <p className="px-4 py-8 text-center text-xs text-[var(--text-secondary)]">
            No matching pages found for &ldquo;{query}&rdquo;.
          </p>
        ) : (
          results.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.to}
                type="button"
                onClick={() => handleSelect(item.to)}
                className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                      {item.label}
                    </p>
                    <p className="truncate text-xs text-[var(--text-secondary)]">
                      {item.description}
                    </p>
                  </div>
                </div>
                <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              </button>
            );
          })
        )}
      </div>
    </Modal>
  );
}
