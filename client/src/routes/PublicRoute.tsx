import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { FullScreenLoader } from '../components/FullScreenLoader';
import { useAppSelector } from '../store/hooks';

interface PublicRouteProps {
  children: ReactNode;
}

export function PublicRoute({ children }: PublicRouteProps) {
  const { isAuthenticated, isInitialized, workspaces } = useAppSelector((state) => state.auth);

  if (!isInitialized) {
    return <FullScreenLoader />;
  }

  if (isAuthenticated) {
    return <Navigate to={workspaces.length > 0 ? '/dashboard' : '/onboarding'} replace />;
  }

  return <>{children}</>;
}
