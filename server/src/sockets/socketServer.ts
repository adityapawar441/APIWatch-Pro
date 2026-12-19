import { getSharedRedisClient } from '../configuration/redis.js';
import { hasPermission } from '../configuration/permissions.js';
import { makeEvent, subscribe } from './bridge.js';
import type { MonitoringEvent } from './contract.js';
import type { Socket } from 'socket.io';
import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { getAllowedOrigins } from '../configuration/env.js';
import { SessionModel, UserModel, WorkspaceModel, WorkspaceMemberModel } from '../models/index.js';
import { verifyAccessToken } from '../utilities/crypto.js';
import { isValidObjectId } from '../utilities/database.js';

let shutdown: (() => Promise<void>) | undefined;
let legacy: ((id: string, type: string) => void) | undefined;

async function authorized(socket: Socket, workspaceId: string) {
  const { userId, sessionId } = socket.data;
  const [member, workspace, user, session] = await Promise.all([
    WorkspaceMemberModel.findOne({ workspaceId, userId }).select('role').lean(),
    WorkspaceModel.exists({ _id: workspaceId }),
    UserModel.exists({ _id: userId, accountStatus: 'active' }),
    SessionModel.exists({
      _id: sessionId,
      userId,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    }),
  ]);
  return Boolean(
    member && hasPermission(member.role, 'monitor:read') && workspace && user && session,
  );
}

function workspaceRoom(workspaceId: string): string {
  return `workspace:${workspaceId}`;
}

export function initSocketServer(httpServer: HttpServer): Server {
  const allowedOrigins = getAllowedOrigins();

  const attempts = new Map<string, number>();
  const reset = setInterval(() => attempts.clear(), 60000);
  const io = new Server(httpServer, {
    connectTimeout: 10000,
    pingTimeout: 15000,
    maxHttpBufferSize: 8192,
    allowRequest(req, done) {
      const ip = req.socket.remoteAddress ?? 'unknown';
      const n = (attempts.get(ip) ?? 0) + 1;
      attempts.set(ip, n);
      done(null, n <= 60 && (!req.headers.origin || allowedOrigins.includes(req.headers.origin)));
    },
    cors: {
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error('Origin not allowed'));
      },
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  // Authenticate every WebSocket handshake with the same strict JWT & session checks as REST.
  io.use(async (socket, next) => {
    try {
      const authToken =
        typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token.trim() : '';
      const header = socket.handshake.headers.authorization;
      const bearerToken =
        typeof header === 'string' && header.startsWith('Bearer ')
          ? header.slice('Bearer '.length).trim()
          : '';
      const token = authToken || bearerToken;

      if (!token) {
        next(new Error('AUTH_REQUIRED'));
        return;
      }

      const payload = verifyAccessToken(token);
      if (!isValidObjectId(payload.sub) || !isValidObjectId(payload.sid)) {
        next(new Error('TOKEN_INVALID'));
        return;
      }

      const session = await SessionModel.findOne({
        _id: payload.sid,
        userId: payload.sub,
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      }).lean();

      if (!session) {
        next(new Error('SESSION_INVALID'));
        return;
      }

      const user = await UserModel.findById(payload.sub).select('accountStatus name email').lean();
      if (!user || user.accountStatus !== 'active') {
        next(new Error('ACCOUNT_DISABLED'));
        return;
      }

      if (!payload.exp) return next(new Error('TOKEN_INVALID'));
      socket.data.expires = Math.min(payload.exp * 1000, session.expiresAt.getTime());
      socket.data.userId = String(user._id);
      socket.data.sessionId = String(session._id);
      next();
    } catch (error) {
      next(
        new Error(
          error instanceof Error && error.name === 'TokenExpiredError'
            ? 'TOKEN_EXPIRED'
            : 'TOKEN_INVALID',
        ),
      );
    }
  });

  let live = false;
  const pending = new Map<string, Array<MonitoringEvent | string>>();
  let batch: NodeJS.Timeout | undefined;
  async function deliver(socket: Socket, id: string, events: Array<MonitoringEvent | string>) {
    const room = workspaceRoom(id);
    try {
      const ok = await authorized(socket, id);
      if (!socket.connected || !socket.rooms.has(room) || Date.now() >= socket.data.expires) return;
      if (!ok) {
        await socket.leave(room);
        socket.emit('workspace:revoked', id);
        return;
      }
      for (const e of events) {
        if (typeof e === 'string') socket.emit(e);
        else if (!('userId' in e) || socket.rooms.has('user:' + e.userId)) socket.emit(e.type, e);
      }
    } catch {
      socket.disconnect(true);
    }
  }
  function enqueue(id: string, event: MonitoringEvent | string) {
    const room = workspaceRoom(id);
    if (!io.sockets.adapter.rooms.has(room)) return;
    const events = pending.get(id) ?? [];
    if (events.length < 256) events.push(event);
    pending.set(id, events);
    batch ??= setTimeout(() => {
      batch = undefined;
      for (const [id, events] of pending) {
        for (const sid of io.sockets.adapter.rooms.get(workspaceRoom(id)) ?? []) {
          const socket = io.sockets.sockets.get(sid);
          if (socket) void deliver(socket, id, events);
        }
      }
      pending.clear();
    }, 100);
  }
  legacy = enqueue;
  const redis = getSharedRedisClient();
  const stop =
    redis &&
    subscribe(
      redis,
      (e) => enqueue(e.workspaceId, e),
      (value) => {
        live = value;
        for (const socket of io.sockets.sockets.values()) socket.emit('bridge:ready', value);
      },
    );
  // Reconcile silent losses and worker heartbeat expiry even in idle workspaces.
  const heartbeat = setInterval(() => {
    for (const room of io.sockets.adapter.rooms.keys()) {
      if (!room.startsWith('workspace:')) continue;
      const workspaceId = room.slice(10);
      const event = makeEvent({ type: 'monitoring:engine-status', workspaceId });
      if (event) enqueue(workspaceId, event);
    }
  }, 30000);

  io.on('connection', (socket) => {
    void socket.join('user:' + socket.data.userId);
    console.info({ event: 'socket_connected', id: socket.id });
    const expiry = setTimeout(
      () => {
        socket.emit('auth:expired');
        socket.disconnect(true);
      },
      Math.max(0, socket.data.expires - Date.now()),
    );
    let generation = 0,
      joins = 0,
      windowStart = Date.now();
    function leave() {
      generation++;
      for (const room of socket.rooms) if (room.startsWith('workspace:')) void socket.leave(room);
    }
    socket.on('workspace:leave', leave);
    socket.on('workspace:join', async (id: unknown, ack: unknown) => {
      if (typeof ack !== 'function') return;
      if (Date.now() - windowStart >= 60000) {
        windowStart = Date.now();
        joins = 0;
      }
      if (++joins > 12 || typeof id !== 'string' || !isValidObjectId(id)) return ack(false);
      leave();
      const current = generation;
      try {
        if (
          !(await authorized(socket, id)) ||
          !socket.connected ||
          current !== generation ||
          Date.now() >= socket.data.expires
        )
          return ack(false);
        await socket.join(workspaceRoom(id));
        ack(true, live);
      } catch {
        ack(false);
      }
    });
    socket.on('disconnect', (reason) => {
      clearTimeout(expiry);
      console.info({ event: 'socket_disconnected', id: socket.id, reason });
    });
  });
  shutdown = async () => {
    clearInterval(reset);
    clearInterval(heartbeat);
    clearTimeout(batch);
    stop?.();
    legacy = undefined;
    await io.close();
  };
  return io;
}

export function emitWorkspaceEvent(workspaceId: string, event: string, _payload: unknown) {
  if (['incident:created', 'incident:updated', 'notification:new'].includes(event))
    legacy?.(workspaceId, event);
}

export async function closeSocketServer() {
  await shutdown?.();
  shutdown = undefined;
}
