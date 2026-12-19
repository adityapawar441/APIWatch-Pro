import { useRealtime } from './hooks/useRealtime';
import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { FullScreenLoader } from './components/FullScreenLoader';
import { useAuthInit } from './hooks/useAuthInit';
import { useThemeSync } from './hooks/useThemeSync';
import { ProtectedRoute } from './routes/ProtectedRoute';
import { PublicRoute } from './routes/PublicRoute';
import { useAppSelector } from './store/hooks';

const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() =>
  import('./pages/RegisterPage').then((m) => ({ default: m.RegisterPage })),
);
const ForgotPasswordPage = lazy(() =>
  import('./pages/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage })),
);
const ResetPasswordPage = lazy(() =>
  import('./pages/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage })),
);
const OnboardingPage = lazy(() =>
  import('./pages/OnboardingPage').then((m) => ({ default: m.OnboardingPage })),
);
const StatusPage = lazy(() =>
  import('./pages/StatusPage').then((m) => ({ default: m.StatusPage })),
);
const PublicStatusPage = lazy(() =>
  import('./pages/PublicStatusPage').then((m) => ({ default: m.PublicStatusPage })),
);
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const MonitorsPage = lazy(() =>
  import('./pages/MonitorsPage').then((m) => ({ default: m.MonitorsPage })),
);
const MonitorFormPage = lazy(() =>
  import('./pages/MonitorFormPage').then((m) => ({ default: m.MonitorFormPage })),
);
const MonitorDetailPage = lazy(() =>
  import('./pages/MonitorDetailPage').then((m) => ({ default: m.MonitorDetailPage })),
);
const AnalyticsPage = lazy(() =>
  import('./pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })),
);
const IncidentsPage = lazy(() =>
  import('./pages/IncidentsPage').then((m) => ({ default: m.IncidentsPage })),
);
const AlertsPage = lazy(() =>
  import('./pages/AlertsPage').then((m) => ({ default: m.AlertsPage })),
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })),
);
const SslPage = lazy(() => import('./pages/SslPage').then((m) => ({ default: m.SslPage })));
const StatusPagesPage = lazy(() =>
  import('./pages/StatusPagesPage').then((m) => ({ default: m.StatusPagesPage })),
);
const TeamPage = lazy(() => import('./pages/TeamPage').then((m) => ({ default: m.TeamPage })));
const AuditLogsPage = lazy(() =>
  import('./pages/AuditLogsPage').then((m) => ({ default: m.AuditLogsPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const UnauthorizedPage = lazy(() =>
  import('./pages/UnauthorizedPage').then((m) => ({ default: m.UnauthorizedPage })),
);
const NotFoundPage = lazy(() =>
  import('./pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage })),
);

function HomeRedirect() {
  const { isAuthenticated, workspaces } = useAppSelector((state) => state.auth);
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  return <Navigate to={workspaces.length > 0 ? '/dashboard' : '/onboarding'} replace />;
}

function AppRoutes() {
  useThemeSync();
  const isInitialized = useAuthInit();
  useRealtime();

  if (!isInitialized) {
    return <FullScreenLoader />;
  }

  return (
    <Suspense fallback={<FullScreenLoader />}>
      <Routes>
        <Route path="/" element={<HomeRedirect />} />
        <Route path="/status" element={<StatusPage />} />

        <Route
          path="/login"
          element={
            <PublicRoute>
              <LoginPage />
            </PublicRoute>
          }
        />
        <Route
          path="/register"
          element={
            <PublicRoute>
              <RegisterPage />
            </PublicRoute>
          }
        />
        <Route
          path="/forgot-password"
          element={
            <PublicRoute>
              <ForgotPasswordPage />
            </PublicRoute>
          }
        />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route
          path="/onboarding"
          element={
            <ProtectedRoute>
              <OnboardingPage />
            </ProtectedRoute>
          }
        />

        {/* Protected SaaS application routes */}
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute requireWorkspace>
              <DashboardPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/monitors"
          element={
            <ProtectedRoute requireWorkspace permission="monitor:read">
              <MonitorsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/monitors/new"
          element={
            <ProtectedRoute requireWorkspace permission="monitor:create">
              <MonitorFormPage mode="create" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/monitors/:id"
          element={
            <ProtectedRoute requireWorkspace permission="monitor:read">
              <MonitorDetailPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/monitors/:id/edit"
          element={
            <ProtectedRoute requireWorkspace permission="monitor:update">
              <MonitorFormPage mode="edit" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/analytics"
          element={
            <ProtectedRoute requireWorkspace permission="analytics:read">
              <AnalyticsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/incidents/:id?"
          element={
            <ProtectedRoute requireWorkspace permission="incident:read">
              <IncidentsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/alerts"
          element={
            <ProtectedRoute requireWorkspace permission="monitor:read">
              <AlertsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/notifications"
          element={
            <ProtectedRoute requireWorkspace permission="workspace:read">
              <AlertsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reports"
          element={
            <ProtectedRoute requireWorkspace permission="analytics:read">
              <ReportsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/ssl/:id?"
          element={
            <ProtectedRoute requireWorkspace permission="monitor:read">
              <SslPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/status-pages"
          element={
            <ProtectedRoute requireWorkspace permission="status_page:read">
              <StatusPagesPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/team"
          element={
            <ProtectedRoute requireWorkspace permission="member:read">
              <TeamPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/audit-logs"
          element={
            <ProtectedRoute requireWorkspace permission="workspace:update">
              <AuditLogsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/settings"
          element={
            <ProtectedRoute requireWorkspace>
              <SettingsPage />
            </ProtectedRoute>
          }
        />

        <Route path="/unauthorized" element={<UnauthorizedPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<FullScreenLoader />}>
        <Routes>
          <Route path="/status/:slug" element={<PublicStatusPage />} />
          <Route path="/s/:slug" element={<PublicStatusPage />} />
          <Route path="/*" element={<AppRoutes />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

export default App;
