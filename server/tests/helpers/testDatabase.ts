import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import {
  connectDatabase,
  disconnectDatabase,
  resetDatabaseStateForTests,
} from '../../src/configuration/database.js';

export interface TestDatabaseHandle {
  uri: string;
  source: 'env' | 'ephemeral-mongod';
  stop: () => Promise<void>;
}

const DEFAULT_WINDOWS_MONGOD_ROOT = 'C:\\Program Files\\MongoDB\\Server';

function resolveMongodBinary(): string {
  if (process.env.MONGOD_BINARY && fs.existsSync(process.env.MONGOD_BINARY)) {
    return process.env.MONGOD_BINARY;
  }

  if (process.platform === 'win32' && fs.existsSync(DEFAULT_WINDOWS_MONGOD_ROOT)) {
    const versions = fs
      .readdirSync(DEFAULT_WINDOWS_MONGOD_ROOT)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));

    for (const version of versions) {
      const candidate = path.join(DEFAULT_WINDOWS_MONGOD_ROOT, version, 'bin', 'mongod.exe');
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }

  return 'mongod';
}

export function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Could not allocate a free port for ephemeral mongod'));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

export function waitForPort(host: string, port: number, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;

  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.connect({ host, port });
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() >= deadline) {
          reject(new Error(`Timed out after ${timeoutMs} ms waiting for ${host}:${port}`));
          return;
        }
        setTimeout(attempt, 150);
      });
    };
    attempt();
  });
}

export function stopChildProcess(proc: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (proc.exitCode !== null || proc.killed) {
      resolve();
      return;
    }

    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      resolve();
    }, 5000);

    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });

    proc.kill('SIGTERM');
  });
}

function assertSafeTestUri(uri: string): void {
  const parsed = new URL(uri);
  const dbName = parsed.pathname.replace(/^\//, '').split('?')[0];

  if (!dbName || (!dbName.endsWith('_test') && !dbName.endsWith('-test'))) {
    throw new Error(
      `Refusing to run destructive tests against database "${dbName || '(none)'}". ` +
        'TEST_MONGODB_URI must target a dedicated test database ending in "_test" or "-test".',
    );
  }
}

export async function startTestDatabase(): Promise<TestDatabaseHandle> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run database tests when NODE_ENV=production.');
  }

  const explicitUri = (process.env.TEST_MONGODB_URI ?? '').trim();
  if (explicitUri) {
    assertSafeTestUri(explicitUri);
    const status = await connectDatabase({ uri: explicitUri, silent: true });
    if (!status.connected) {
      throw new Error('Failed to connect to TEST_MONGODB_URI.');
    }

    return {
      uri: explicitUri,
      source: 'env',
      stop: async () => {
        await disconnectDatabase();
        resetDatabaseStateForTests();
      },
    };
  }

  const port = await getFreePort();
  const dbPath = fs.mkdtempSync(path.join(os.tmpdir(), 'apiwatch-test-mongo-'));
  const mongodBin = resolveMongodBinary();

  const proc = spawn(
    mongodBin,
    ['--dbpath', dbPath, '--port', String(port), '--bind_ip', '127.0.0.1', '--quiet'],
    { stdio: 'ignore', windowsHide: true },
  );

  let startupError: Error | null = null;
  proc.once('error', (err) => {
    startupError = err;
  });

  try {
    await Promise.race([
      waitForPort('127.0.0.1', port, 25_000),
      new Promise((_, reject) =>
        proc.once('exit', (code) => reject(new Error('mongod stopped: ' + code))),
      ),
    ]);
    if (startupError) {
      throw startupError;
    }

    const uri = `mongodb://127.0.0.1:${port}/apiwatch_test`;
    const status = await connectDatabase({ uri, silent: true });
    if (!status.connected) {
      throw new Error('Failed to connect to ephemeral local mongod instance.');
    }

    return {
      uri,
      source: 'ephemeral-mongod',
      stop: async () => {
        await disconnectDatabase();
        await stopChildProcess(proc);
        fs.rmSync(dbPath, { recursive: true, force: true });
        resetDatabaseStateForTests();
      },
    };
  } catch (error) {
    await stopChildProcess(proc);
    fs.rmSync(dbPath, { recursive: true, force: true });
    resetDatabaseStateForTests();
    throw error;
  }
}

export async function clearTestDatabase(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) return;
  const collections = await db.collections();
  for (const collection of collections) {
    await collection.deleteMany({});
  }
}

export async function startTestRedis() {
  const port = await getFreePort();
  const proc = spawn(
    'redis-server',
    ['--bind', '127.0.0.1', '--port', String(port), '--save', '', '--appendonly', 'no'],
    { stdio: 'ignore', windowsHide: true },
  );
  try {
    await Promise.race([
      waitForPort('127.0.0.1', port),
      new Promise((_, reject) => {
        proc.once('error', reject);
        proc.once('exit', () => reject(new Error('Test Redis stopped during startup')));
      }),
    ]);
    return { url: 'redis://127.0.0.1:' + port, stop: () => stopChildProcess(proc) };
  } catch (error) {
    await stopChildProcess(proc);
    throw error;
  }
}
