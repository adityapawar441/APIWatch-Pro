import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { FullScreenLoader } from '../components/FullScreenLoader';
import { useAppSelector } from '../store/hooks';
import type { Permission } from '../types/auth';
import { hasWorkspacePermission } from '../utilities/permissions';

interface ProtectedRouteProps {
  children: ReactNode;
  requireWorkspace?: boolean;
  permission?: Permission;
}

export function ProtectedRoute({
  children,
  requireWorkspace = false,
  permission,
}: ProtectedRouteProps) {
  const location = useLocation();
  const { isAuthenticated, isInitialized, workspaces, activeWorkspaceId } = useAppSelector(
    (state) => state.auth,
  );

  if (!isInitialized) {
    return <FullScreenLoader />;
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (requireWorkspace && workspaces.length === 0) {
    return <Navigate to="/onboarding" replace />;
  }

  if (permission) {
    const activeWorkspace =
      workspaces.find((ws) => ws.id === activeWorkspaceId) ?? workspaces[0] ?? null;

    if (!hasWorkspacePermission(activeWorkspace, permission)) {
      return <Navigate to="/unauthorized" replace />;
    }
  }

  return <>{children}</>;
}
