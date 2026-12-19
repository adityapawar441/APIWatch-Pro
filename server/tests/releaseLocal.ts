import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  getFreePort,
  startTestDatabase,
  startTestRedis,
  stopChildProcess,
} from './helpers/testDatabase.js';
import { smoke } from './releaseSmoke.mjs';
const cleanup: Array<() => Promise<unknown>> = [];
try {
  process.env.NODE_ENV = 'test';
  delete process.env.TEST_MONGODB_URI;
  const db = await startTestDatabase();
  cleanup.push(db.stop);
  const redis = await startTestRedis();
  cleanup.push(redis.stop);
  const port = await getFreePort();
  const folder = await mkdtemp(join(tmpdir(), 'apiwatch-release-'));
  cleanup.push(() => rm(folder, { recursive: true, force: true }));
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(port),
    CLIENT_URL: 'http://localhost:8080',
    APP_PUBLIC_URL: 'http://localhost:8080',
    MONGODB_URI: db.uri,
    REDIS_URL: redis.url,
    JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
    MONITOR_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    REPORT_STORAGE_PATH: folder,
    SMTP_HOST: '',
    COOKIE_DOMAIN: '',
    TMP: folder,
    TEMP: folder,
    TMPDIR: folder,
  };
  for (const file of [
    'server',
    'workers/monitoringWorker',
    'workers/notificationWorker',
    'workers/reportWorker',
  ]) {
    const child = spawn(process.execPath, ['server/dist/' + file + '.js'], {
      env,
      stdio: 'inherit',
      windowsHide: true,
    });
    cleanup.push(() => stopChildProcess(child));
  }
  await smoke(port);
} finally {
  for (const close of cleanup.reverse()) await close();
}
