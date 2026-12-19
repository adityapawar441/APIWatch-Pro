import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { getAllowedOrigins } from '../configuration/env.js';
import { SessionModel, UserModel, WorkspaceMemberModel } from '../models/index.js';
import { verifyAccessToken } from '../utilities/crypto.js';
import { isValidObjectId } from '../utilities/database.js';

let ioInstance: Server | null = null;

function workspaceRoom(workspaceId: string): string {
  return `workspace:${workspaceId}`;
}

export function initSocketServer(httpServer: HttpServer): Server {
  const allowedOrigins = getAllowedOrigins();

  const io = new Server(httpServer, {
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

      socket.data.userId = String(user._id);
      socket.data.sessionId = String(session._id);
      next();
    } catch {
      next(new Error('TOKEN_INVALID'));
    }
  });

  io.on('connection', (socket) => {
    socket.on('workspace:join', async (workspaceId: unknown, ack?: (ok: boolean) => void) => {
      if (typeof workspaceId !== 'string' || !isValidObjectId(workspaceId)) {
        ack?.(false);
        return;
      }

      try {
        const membership = await WorkspaceMemberModel.exists({
          workspaceId,
          userId: socket.data.userId,
        });
        if (!membership) {
          ack?.(false);
          return;
        }

        // Leave previously joined workspace rooms before joining the active one.
        for (const room of socket.rooms) {
          if (room.startsWith('workspace:')) {
            await socket.leave(room);
          }
        }
        await socket.join(workspaceRoom(workspaceId));
        ack?.(true);
      } catch {
        ack?.(false);
      }
    });
  });

  ioInstance = io;
  return io;
}

export function emitWorkspaceEvent(workspaceId: string, event: string, payload: unknown): void {
  if (!ioInstance) {
    return;
  }
  ioInstance.to(workspaceRoom(workspaceId)).emit(event, payload);
}

export async function closeSocketServer(): Promise<void> {
  if (!ioInstance) {
    return;
  }
  const instance = ioInstance;
  ioInstance = null;
  await new Promise<void>((resolve) => {
    instance.close(() => resolve());
  });
}
