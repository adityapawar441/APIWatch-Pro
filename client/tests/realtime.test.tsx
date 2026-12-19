// @vitest-environment jsdom
import { renderHook, act, cleanup } from '@testing-library/react';
import { Provider } from 'react-redux';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { store } from '../src/store';
import { setAuthSession, clearAuthSession, setActiveWorkspace } from '../src/store/authSlice';
import { useRealtime } from '../src/hooks/useRealtime';
import { refreshAccessTokenOnce } from '../src/services/axiosClient';
import { io } from 'socket.io-client';

vi.mock('socket.io-client', () => ({ io: vi.fn() }));
vi.mock('../src/services/axiosClient', () => ({ refreshAccessTokenOnce: vi.fn() }));
const id = 'a'.repeat(24),
  other = 'b'.repeat(24);
function socketMock() {
  const handlers = new Map(),
    manager = new Map();
  const socket = {
    connected: true,
    active: true,
    connect: vi.fn(),
    disconnect: vi.fn(),
    io: { on: (k, f) => manager.set(k, f), off: (k) => manager.delete(k) },
    on: (k, f) => handlers.set(k, f),
    off: () => handlers.clear(),
    onAny: (f) => handlers.set('*', f),
    offAny: () => handlers.delete('*'),
    timeout: () => socket,
    emit: vi.fn((_key, _id, ack) => ack(null, true, true)),
  };
  vi.mocked(io).mockReturnValue(socket);
  return { socket, handlers, manager };
}
function login(accessToken = 'first') {
  store.dispatch(
    setAuthSession({ accessToken, user: { id: 'test' }, workspaces: [{ id }, { id: other }] }),
  );
}
function setup() {
  vi.useFakeTimers();
  login();
  const fake = socketMock();
  const client = new QueryClient();
  const sync = vi.spyOn(client, 'invalidateQueries');
  const hook = renderHook(useRealtime, {
    wrapper: ({ children }) => (
      <Provider store={store}>
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      </Provider>
    ),
  });
  fake.handlers.get('connect')();
  return { ...fake, sync, hook };
}
afterEach(() => {
  cleanup();
  store.dispatch(clearAuthSession());
  vi.useRealTimers();
  vi.clearAllMocks();
});
it('batches valid updates, ignores duplicates, stale results/configs and foreign events', () => {
  const { handlers, sync } = setup();
  const event = {
    type: 'monitor:check-completed',
    workspaceId: id,
    monitorId: id,
    configVersion: 3,
    status: 'operational',
    previousStatus: 'pending',
    resultId: id,
    resultVersion: 10,
    success: true,
    degraded: false,
    source: 'scheduled',
    timestamp: new Date().toISOString(),
    eventId: crypto.randomUUID(),
  };
  const send = (data) => handlers.get('*')(event.type, data);
  sync.mockClear();
  send(event);
  send({ ...event, eventId: crypto.randomUUID() });
  vi.advanceTimersByTime(800);
  expect(sync).toHaveBeenCalledTimes(1);
  const predicate = sync.mock.calls[0][0].predicate;
  expect(predicate({ queryKey: ['monitor', id, id] })).toBe(true);
  expect(predicate({ queryKey: ['monitor', other, id] })).toBe(false);
  send(event);
  for (const patch of [
    { resultVersion: 1 },
    { configVersion: 2 },
    { workspaceId: other },
    { secret: 'unsafe' },
  ])
    send({ ...event, eventId: crypto.randomUUID(), ...patch });
  vi.advanceTimersByTime(1000);
  expect(sync).toHaveBeenCalledTimes(1);
});
it('polls while disconnected and reconciles once on rejoin, then stops polling', () => {
  const { handlers, sync } = setup();
  handlers.get('disconnect')();
  vi.advanceTimersByTime(30000);
  expect(sync).toHaveBeenCalledTimes(3);
  handlers.get('connect')();
  vi.advanceTimersByTime(30000);
  expect(sync).toHaveBeenCalledTimes(4);
  expect(store.getState().ui.socketStatus).toBe('Live');
});
it('restores the room after refresh and destroys listeners on switch and logout', () => {
  const first = setup();
  const second = socketMock();
  first.handlers.get('auth:expired')();
  expect(refreshAccessTokenOnce).toHaveBeenCalledTimes(1);
  act(() => login('fresh'));
  expect(first.handlers.size + first.manager.size).toBe(0);
  expect(io.mock.lastCall[1].auth.token).toBe('fresh');
  second.handlers.get('connect')();
  const third = socketMock();
  act(() => store.dispatch(setActiveWorkspace(other)));
  third.handlers.get('connect')();
  expect(third.socket.emit.mock.lastCall[1]).toBe(other);
  act(() => store.dispatch(clearAuthSession()));
  expect(third.socket.disconnect).toHaveBeenCalled();
  expect(third.handlers.size + third.manager.size).toBe(0);
});
