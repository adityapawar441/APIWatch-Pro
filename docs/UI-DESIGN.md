# APIWatch Pro – UI Design System & Layout Guide

This document describes the frontend architecture, design tokens, reusable UI primitives, theme system, responsive behavior, and preview-data rules introduced in **Phase 4 – Professional Frontend Dashboard and Application Layout**.

---

## 1. Design System & Color Tokens

Tokens are centralized in `client/src/index.css` as CSS custom properties (`:root` for light mode, `.dark` for dark mode) and mapped into Tailwind CSS v4 via `@theme inline`.

### Dark Theme (Default)

| Token              | Value     | Usage                                    |
| ------------------ | --------- | ---------------------------------------- |
| `--bg-main`        | `#0B1120` | Main application canvas                  |
| `--bg-sidebar`     | `#080D19` | Collapsible sidebar & top navigation bar |
| `--bg-card`        | `#111827` | Cards, tables, dropdowns, modals         |
| `--accent-primary` | `#6366F1` | Primary actions, active nav indicator    |
| `--text-primary`   | `#F8FAFC` | Headings and primary values              |
| `--text-secondary` | `#94A3B8` | Labels, subtitles, descriptions          |
| `--border-default` | `#293449` | Dividers, card and input borders         |
| `--status-success` | `#22C55E` | Operational status, uptime chart         |
| `--status-warning` | `#F59E0B` | Degraded status, preview badge           |
| `--status-error`   | `#EF4444` | Down status, errors, destructive actions |

### Light Theme

| Token              | Value     | Usage                                 |
| ------------------ | --------- | ------------------------------------- |
| `--bg-main`        | `#F8FAFC` | Main application canvas               |
| `--bg-sidebar`     | `#FFFFFF` | Sidebar & top navigation bar          |
| `--bg-card`        | `#FFFFFF` | Cards, tables, dropdowns, modals      |
| `--accent-primary` | `#6366F1` | Primary actions, active nav indicator |
| `--text-primary`   | `#0F172A` | Headings and primary values           |
| `--text-secondary` | `#64748B` | Labels, subtitles, descriptions       |
| `--border-default` | `#E2E8F0` | Dividers, card and input borders      |

Typography uses **Inter** with tabular numerals (`tabular-nums`) for metric cards, latencies, and uptime percentages.

---

## 2. Application Layout

All protected SaaS routes share `client/src/layouts/AppLayout.tsx`:

- **Collapsible Sidebar** (`components/layout/Sidebar.tsx`):
  - **Main:** Overview (`/dashboard`), API Monitors (`/monitors`), Analytics (`/analytics`), Incidents (`/incidents`)
  - **Management:** Alert Rules (`/alerts`), Reports (`/reports`), SSL Certificates (`/ssl`), Status Pages (`/status-pages`)
  - **Workspace:** Team Members (`/team`), Audit Logs (`/audit-logs`), Settings (`/settings`)
  - Icon-only collapsed mode (`72px`) with accessible `title` and `aria-label` tooltips
  - Navigation items filtered by active workspace permissions
- **Top Navigation Bar** (`components/layout/Topbar.tsx`):
  - Breadcrumb (`Workspace > Current Page`)
  - Workspace switcher connected to Redux workspace list & active workspace state
  - Global search dialog trigger (`Ctrl+K` / `Cmd+K`)
  - Notifications dropdown with explicit empty state
  - Dark / Light / System theme switcher
  - User profile menu with real authenticated name/email, settings shortcuts, and logout action
- **Mobile Drawer:** Converts sidebar into an accessible slide-over drawer below `lg` (`1024px`).

---

## 3. Reusable Component Architecture

Located in `client/src/components/ui/` (exported via `index.ts`):

- **Inputs & Actions:** `Button`, `Input`, `Select`, `SearchInput`, `DateRangeSelector`
- **Data Display:** `Card`, `Badge`, `StatusIndicator`, `MetricCard`, `ChartCard`, `DataTable`, `Pagination`, `PageHeader`
- **Overlays & Feedback:** `Modal`, `Drawer`, `DropdownMenu`, `ConfirmDialog`, `ToastProvider` / `useToast`
- **Resilience & States:** `Skeleton`, `EmptyState`, `ErrorState`, `ErrorBoundary`

Reusable **Recharts** visualizations live in `client/src/components/charts/`:

- `ResponseTimeChart` (Line chart — avg & p95 latency in `ms`)
- `UptimeTrendChart` (Area chart — availability `%`)
- `StatusDistributionChart` (Donut chart — monitor status counts)
- `StatusCodesChart` (Bar chart — `2xx`, `3xx`, `4xx`, `5xx`)

---

## 4. State Management & Data Fetching

- **TanStack Query** (`services/queryClient.ts`): Manages server-side caching, loading states, error states, and retry for `GET /api/v1/workspaces/:id/summary`.
- **Redux Toolkit**:
  - `authSlice.ts`: Authenticated user, in-memory JWT access token, workspace list, active workspace ID.
  - `uiSlice.ts`: Shared client UI state (`themeMode`, `sidebarCollapsed`, `mobileNavOpen`, `searchOpen`, `previewMode`).

---

## 5. Theme Management

- Supports **Dark**, **Light**, and **System preference** modes (`hooks/useThemeSync.ts`).
- Persists only non-sensitive UI preferences (`apiwatch_theme`, `apiwatch_sidebar_collapsed`) in `localStorage`. **No auth tokens or secrets are stored in `localStorage`.**
- An inline `<script>` in `client/index.html` resolves and applies `.dark` / `.light` before first paint to prevent theme flashing on reload.

---

## 6. Preview Data Behavior

- By default, `/dashboard` queries real workspace counts from `GET /api/v1/workspaces/:id/summary`. Unmeasured performance metrics (`overallUptimePercent`, `avgResponseTimeMs`, `errorRatePercent`) are returned as `null` and displayed as `—` ("No checks recorded yet").
- Users may click **Preview sample data** in the Overview header to inspect how charts, tables, and incident panels look when populated.
- Preview mode displays a prominent amber banner and **Preview data** badges on every card/table/chart so synthetic preview metrics are never mistaken for live monitoring data.

---

## 7. Responsive Design Principles

- **Desktop (`>= 1280px`):** Full 6-column metric grid, 2×2 chart grid, 8/4 table + incidents split, persistent collapsible sidebar.
- **Tablet (`768px–1023px`):** Mobile drawer navigation, 2–3 column metric cards, stacked charts, horizontally scrollable data tables.
- **Mobile (`< 640px`):** Slide-over drawer menu, compact topbar, single/two-column stacked grids, zero horizontal page overflow (`overflow-x: hidden`).
