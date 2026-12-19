import { cachedAnalytics } from '../src/services/analyticsCache.js';
import http from 'node:http';
import { once } from 'node:events';
import jwt from 'jsonwebtoken';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/configuration/env.js';
import { connectRedis, disconnectRedis } from '../src/configuration/redis.js';
import { WorkspaceMemberModel } from '../src/models/index.js';
import { publish, makeEvent } from '../src/sockets/bridge.js';
import { eventSchema } from '../src/sockets/contract.js';
import { initSocketServer, closeSocketServer } from '../src/sockets/socketServer.js';
import { verifyAccessToken } from '../src/utilities/crypto.js';
import { startTestDatabase, startTestRedis } from './helpers/testDatabase.js';

const app = createApp(),
  server = http.createServer(app);
const clients: Socket[] = [];
let db: Awaited<ReturnType<typeof startTestDatabase>>,
  redis: Awaited<ReturnType<typeof startTestRedis>>;
let token: string, id: string, another: string, foreign: string, url: string;
function connect(token?: string) {
  const s = io(url, {
    auth: { token },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  clients.push(s);
  return s;
}
async function create(token: string, name: string) {
  const r = await request(app)
    .post('/api/v1/workspaces')
    .set('Authorization', 'Bearer ' + token)
    .send({ name });
  return r.body.workspace.id;
}
function join(s: Socket, workspace: string) {
  return s.timeout(3000).emitWithAck('workspace:join', workspace);
}
beforeAll(async () => {
  db = await startTestDatabase();
  redis = process.env.TEST_REDIS_URL
    ? { url: process.env.TEST_REDIS_URL, stop: async () => {} }
    : await startTestRedis();
  await connectRedis({ url: redis.url });
  initSocketServer(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  async function register(email: string) {
    const password = 'correct horse battery staple';
    const r = await request(app)
      .post('/api/v1/auth/register')
      .send({ email, name: 'API Owner', password, confirmPassword: password, acceptTerms: true });
    return r.body.accessToken;
  }
  token = await register('first@example.com');
  id = await create(token, 'First team');
  another = await create(token, 'Second team');
  foreign = await create(await register('other@example.com'), 'Unrelated team');
});
afterAll(async () => {
  for (const s of clients) s.disconnect();
  await closeSocketServer();
  await disconnectRedis();
  await redis?.stop();
  await db?.stop();
});
it('rejects missing, invalid and expired credentials', async () => {
  const expired = jwt.sign({ sid: verifyAccessToken(token).sid }, env.jwtAccessSecret, {
    subject: verifyAccessToken(token).sub,
    issuer: env.jwtIssuer,
    audience: env.jwtAudience,
    expiresIn: -1,
  });
  for (const [value, message] of [
    [undefined, 'AUTH_REQUIRED'],
    ['invalid', 'TOKEN_INVALID'],
    [expired, 'TOKEN_EXPIRED'],
  ]) {
    const [error] = await once(connect(value), 'connect_error');
    expect(error.message).toBe(message);
  }
});
it('validates the strict event allowlist', () => {
  const e = makeEvent({
    type: 'monitor:paused',
    workspaceId: id,
    monitorId: id,
    configVersion: 1,
    status: 'paused',
  });
  expect(e).toBeDefined();
  for (const key of ['authorization', 'headers', 'accessToken', 'responseBody', 'redisUrl'])
    expect(eventSchema.safeParse({ ...e, [key]: 'private' }).success).toBe(false);
});
it('routes private inbox notices only to the matching user in an authorized workspace', async () => {
  const socket = connect(token);
  await once(socket, 'connect');
  expect(await join(socket, id)).toBe(true);
  const userId = verifyAccessToken(token).sub;
  const received = once(socket, 'notification:created');
  publish({ type: 'notification:created', workspaceId: id, userId: another });
  publish({ type: 'notification:created', workspaceId: id, userId });
  const [event] = await received;
  expect(event.userId).toBe(userId);
  expect(event.message).toBeUndefined();
  socket.disconnect();
});
it('forwards Redis only to authorized rooms, switches, leaves and revokes access', async () => {
  const a = connect(token),
    b = connect(token);
  await Promise.all([once(a, 'connect'), once(b, 'connect')]);
  expect(await join(a, foreign)).toBe(false);
  expect(await join(a, id)).toBe(true);
  expect(await join(b, id)).toBe(true);
  expect(await join(b, another)).toBe(true);
  const received: string[] = [];
  b.on('monitor:check-completed', (e) => received.push(e.workspaceId));
  const event = {
    type: 'monitor:check-completed' as const,
    monitorId: id,
    workspaceId: id,
    status: 'operational' as const,
    previousStatus: 'pending' as const,
    configVersion: 1,
    resultVersion: Date.now(),
    resultId: id,
    source: 'scheduled' as const,
    success: true,
    degraded: false,
  };
  const first = once(a, event.type);
  publish(event);
  expect((await first)[0]).toMatchObject(event);
  const second = once(b, event.type);
  publish({ ...event, workspaceId: another });
  await second;
  expect(received).toEqual([another]);
  b.emit('workspace:leave');
  await WorkspaceMemberModel.deleteOne({ workspaceId: id, userId: verifyAccessToken(token).sub });
  const revoked = once(a, 'workspace:revoked');
  publish(event);
  expect((await revoked)[0]).toBe(id);
  expect(await join(a, id)).toBe(false);
  const closed = once(a, 'disconnect');
  a.disconnect();
  await closed;
});

it('expires an established socket and rejoins using the rotated REST session', async () => {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'first@example.com', password: 'correct horse battery staple' });
  const claims = verifyAccessToken(res.body.accessToken);
  const short = jwt.sign({ sid: claims.sid }, env.jwtAccessSecret, {
    subject: claims.sub,
    issuer: env.jwtIssuer,
    audience: env.jwtAudience,
    expiresIn: 2,
  });
  const s = connect(short);
  await once(s, 'connect');
  expect(await join(s, another)).toBe(true);
  const ended = once(s, 'disconnect');
  await once(s, 'auth:expired');
  await ended;
  const refreshed = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Cookie', res.headers['set-cookie'][0].split(';')[0])
    .send({});
  expect(refreshed.status).toBe(200);
  const current = connect(refreshed.body.accessToken);
  await once(current, 'connect');
  expect(await join(current, another)).toBe(true);
});

it('shares analytics reads, isolates workspaces and refreshes the cache after monitoring events', async () => {
  let scans = 0;
  const read = (workspace: string) =>
    cachedAnalytics(workspace, '1h:scheduled:all', async () => ++scans);
  expect(await Promise.all([read(id), read(id)])).toEqual([1, 1]);
  expect(await read(id)).toBe(1);
  expect(await read(foreign)).toBe(2);
  publish({
    type: 'monitor:paused',
    monitorId: id,
    workspaceId: id,
    configVersion: 2,
    status: 'paused',
  });
  expect(await read(id)).toBe(3);
  expect(await read(foreign)).toBe(2);
});
