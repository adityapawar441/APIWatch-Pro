import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { API_BASE_URL } from '../services/apiClient';
import { useAppSelector } from '../store/hooks';

function getSocketOrigin(): string {
  try {
    return new URL(API_BASE_URL).origin;
  } catch {
    return 'http://localhost:5000';
  }
}

/**
 * Establishes a workspace-scoped Socket.IO connection using the in-memory JWT access token
 * and invalidates matching TanStack Query caches on live events.
 */
export function useRealtime(): void {
  const queryClient = useQueryClient();
  const { accessToken, activeWorkspaceId, isAuthenticated } = useAppSelector((state) => state.auth);

  useEffect(() => {
    if (!isAuthenticated || !accessToken || !activeWorkspaceId) {
      return undefined;
    }

    const socket = io(getSocketOrigin(), {
      auth: { token: accessToken },
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 5,
    });

    socket.on('connect', () => {
      socket.emit('workspace:join', activeWorkspaceId);
    });

    const refreshAll = () => {
      void queryClient.invalidateQueries({ queryKey: ['monitors'] });
      void queryClient.invalidateQueries({ queryKey: ['workspaceSummary'] });
      void queryClient.invalidateQueries({ queryKey: ['monitoringHealth'] });
      void queryClient.invalidateQueries({ queryKey: ['monitoringSummary'] });
    };

    socket.on('monitor:check', refreshAll);
    socket.on('incident:created', () => {
      void queryClient.invalidateQueries({ queryKey: ['incidents'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      refreshAll();
    });
    socket.on('incident:updated', () => {
      void queryClient.invalidateQueries({ queryKey: ['incidents'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      refreshAll();
    });
    socket.on('notification:new', () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    });

    return () => {
      socket.disconnect();
    };
  }, [isAuthenticated, accessToken, activeWorkspaceId, queryClient]);
}
