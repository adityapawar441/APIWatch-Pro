import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { eventSchema } from '../../../server/src/sockets/contract';
import { API_BASE_URL } from '../services/apiClient';
import { refreshAccessTokenOnce } from '../services/axiosClient';
import { listWorkspacesRequest } from '../services/workspaceService';
import { setWorkspaces, clearAuthSession } from '../store/authSlice';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { setSocketStatus, type SocketStatus } from '../store/uiSlice';

const keys = new Set([
  'monitors',
  'monitor',
  'monitorLogs',
  'monitorMetrics',
  'monitorSchedule',
  'workspaceSummary',
  'monitoringSummary',
  'monitoringHealth',
  'analytics',
  'monitorsForStatusPage',
  'workspaceMembers',
  'auditLogs',
  'incidents',
  'notifications',
  'alerts',
  'reports',
  'availability',
]);
const details = new Set(['monitor', 'monitorLogs', 'monitorMetrics', 'monitorSchedule']);

export function useRealtime() {
  const client = useQueryClient();
  const dispatch = useAppDispatch();
  const { accessToken, activeWorkspaceId: id, isAuthenticated } = useAppSelector((s) => s.auth);
  const refreshAttempt = useRef(false);
  useEffect(() => {
    if (!isAuthenticated) {
      refreshAttempt.current = false;
      client.removeQueries({
        predicate: (q) => keys.has(String(q.queryKey[0])) || q.queryKey[0] === 'monitorEditor',
      });
      return;
    }
    if (!id || !accessToken) return;
    let disposed = false,
      joined = false;
    let timer: number | undefined, poll: number | undefined;
    const seen = new Set<string>();
    const versions = new Map<string, { config: number; result: number }>();
    const changed = new Set<string>();
    const auxiliary = new Set([
      'incidents',
      'notifications',
      'alerts',
      'reports',
      'availability',
      'workspaceMembers',
      'auditLogs',
      'monitorsForStatusPage',
    ]);
    let includeAux = false;

    const scoped = ({ queryKey: k }: { queryKey: readonly unknown[] }) =>
      k[1] === id && keys.has(String(k[0]));
    function sync(all = true) {
      if (disposed) return;
      const ids = new Set(changed);
      changed.clear();
      const extra = includeAux;
      includeAux = false;
      void client.invalidateQueries({
        predicate: (q) =>
          scoped(q) &&
          // Let an expensive history scan complete even under a continuous event stream.
          (q.queryKey[0] !== 'analytics' || q.state?.fetchStatus !== 'fetching') &&
          (all || extra || !auxiliary.has(String(q.queryKey[0]))) &&
          (all || !details.has(String(q.queryKey[0])) || ids.has(String(q.queryKey[2]))),
      });
    }
    function schedule() {
      timer ??= window.setTimeout(() => {
        timer = undefined;
        sync(false);
      }, 750);
    }
    function status(value: SocketStatus) {
      if (disposed) return;
      dispatch(setSocketStatus(value));
      if (value === 'Live') {
        window.clearInterval(poll);
        poll = undefined;
        sync();
      } else poll ??= window.setInterval(sync, 15000);
    }
    const socket = io(new URL(API_BASE_URL, window.location.href).origin, {
      auth: { token: accessToken },
      autoConnect: false,
      transports: ['websocket'],
      reconnectionAttempts: 6,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 15000,
      timeout: 8000,
    });
    function recover() {
      if (disposed) return;
      socket.disconnect();
      status('Disconnected');
      if (refreshAttempt.current) {
        dispatch(clearAuthSession({ expired: true }));
        return;
      }
      refreshAttempt.current = true;
      void refreshAccessTokenOnce();
    }
    async function memberships(revoked = false) {
      if (revoked) {
        joined = false;
        status('Disconnected');
        client.removeQueries({ predicate: (q) => q.queryKey[1] === id });
      }
      try {
        const workspaces = await listWorkspacesRequest();
        if (!disposed) dispatch(setWorkspaces(workspaces));
      } catch {
        if (revoked && !disposed) dispatch(clearAuthSession({ expired: true }));
      }
    }
    socket.on('connect', () => {
      socket
        .timeout(5000)
        .emit('workspace:join', id, (err: Error | null, ok: boolean, live: boolean) => {
          if (disposed || !socket.connected) return;
          if (err) {
            status('Disconnected');
            return;
          }
          if (!ok) {
            void memberships(true);
            return;
          }
          refreshAttempt.current = false;
          joined = true;
          status(live ? 'Live' : 'Disconnected');
          if (!live) sync();
        });
    });
    socket.on('bridge:ready', (ready: boolean) => {
      if (joined) status(ready ? 'Live' : 'Disconnected');
    });
    socket.on('workspace:revoked', (workspace: string) => {
      if (id === workspace) void memberships(true);
    });
    socket.on('auth:expired', recover);
    socket.on('connect_error', (error) => {
      if (
        [
          'TOKEN_EXPIRED',
          'SESSION_INVALID',
          'TOKEN_INVALID',
          'ACCOUNT_DISABLED',
          'AUTH_REQUIRED',
        ].includes(error.message)
      )
        recover();
      else status(socket.active ? 'Reconnecting' : 'Disconnected');
    });
    socket.on('disconnect', () => {
      joined = false;
      status(socket.active ? 'Reconnecting' : 'Disconnected');
    });
    socket.io.on('reconnect_failed', failed);
    function failed() {
      status('Disconnected');
    }
    socket.onAny((name, raw) => {
      if (!joined) return;
      if (name === 'notification:new') {
        includeAux = true;
        schedule();
        return;
      }
      const e = eventSchema.safeParse(raw).data;
      if (!e || name !== e.type || e.workspaceId !== id || seen.has(e.eventId)) return;
      seen.add(e.eventId);
      if (seen.size > 512) seen.delete(seen.values().next().value!);
      if (/^(ssl|maintenance|status-page):/.test(e.type)) {
        void client.invalidateQueries({ queryKey: ['availability', id] });
        return;
      }
      if (e.type.startsWith('report:')) {
        void client.invalidateQueries({ queryKey: ['reports', 'availability', id] });
        return;
      }
      if (e.type.startsWith('alert:') || e.type.startsWith('notification:')) {
        includeAux = true;
        schedule();
        return;
      }
      if ('incidentId' in e) {
        includeAux = true;
        changed.add(e.monitorId);
        schedule();
        return;
      }
      if ('monitorId' in e) {
        const old = versions.get(e.monitorId);
        const result = 'resultVersion' in e ? e.resultVersion : 0;
        if (
          old &&
          (old.config > e.configVersion || (old.config === e.configVersion && old.result > result))
        )
          return;
        versions.set(e.monitorId, { config: e.configVersion, result });
        if (versions.size > 512) versions.delete(versions.keys().next().value!);
        changed.add(e.monitorId);
      }
      if (e.type !== 'monitor:check-completed') includeAux = true;
      if (e.type === 'workspace:membership-changed') void memberships();
      if (e.type === 'monitoring:engine-status') {
        if (poll === undefined) sync();
        return;
      }
      schedule();
    });
    function online() {
      if (!socket.active && !disposed && !refreshAttempt.current) {
        status('Reconnecting');
        socket.connect();
      }
    }
    window.addEventListener('online', online);
    status('Connecting');
    socket.connect();
    return () => {
      disposed = true;
      window.removeEventListener('online', online);
      window.clearTimeout(timer);
      window.clearInterval(poll);
      socket.io.off('reconnect_failed', failed);
      socket.offAny();
      socket.off();
      socket.disconnect();
      dispatch(setSocketStatus('Disconnected'));
    };
  }, [client, dispatch, id, accessToken, isAuthenticated]);
}
