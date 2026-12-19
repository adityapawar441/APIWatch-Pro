import { Redis, type RedisOptions } from 'ioredis';
import { env } from './env.js';

export type RedisConnectionState =
  'connected' | 'connecting' | 'disconnected' | 'not_configured' | 'error';

export interface RedisStatus {
  status: RedisConnectionState;
  connected: boolean;
}

let sharedProducerClient: Redis | null = null;
let sharedState: RedisConnectionState = env.redisUrl ? 'disconnected' : 'not_configured';
let configuredUrl = env.redisUrl;

export function sanitizeRedisErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'Unknown Redis error';
  }
  return error.message
    .replace(/rediss?:\/\/[^\s]+/gi, '[REDACTED_REDIS_URL]')
    .replace(/(password|pwd|auth)=[^&\s]+/gi, '$1=[REDACTED]');
}

export function buildRedisOptions(url: string, role: 'producer' | 'worker'): RedisOptions {
  const isTls = url.toLowerCase().startsWith('rediss://');

  const options: RedisOptions = {
    lazyConnect: true,
    enableReadyCheck: true,
    // BullMQ workers require `maxRetriesPerRequest: null` for blocking commands.
    maxRetriesPerRequest: role === 'worker' ? null : 3,
    retryStrategy: (times) => {
      if (role === 'producer' && times > 5) {
        return Math.min(times * 1000, 15_000);
      }
      return Math.min(times * 250, 5_000);
    },
    ...(isTls ? { tls: { rejectUnauthorized: true } } : {}),
  };

  return options;
}

export function createRedisConnection(role: 'producer' | 'worker', urlOverride?: string): Redis {
  const targetUrl = (urlOverride ?? env.redisUrl).trim();
  if (!targetUrl) {
    throw new Error('REDIS_URL is not configured');
  }

  const client = new Redis(targetUrl, buildRedisOptions(targetUrl, role));
  client.on('error', (error) => {
    console.error(`[redis:${role}] Connection error: ${sanitizeRedisErrorMessage(error)}`);
  });
  return client;
}

export function getSharedRedisClient(): Redis | null {
  return sharedProducerClient;
}

export async function connectRedis(
  options: { url?: string; silent?: boolean } = {},
): Promise<RedisStatus> {
  const targetUrl = (options.url ?? env.redisUrl).trim();
  configuredUrl = targetUrl;

  if (!targetUrl) {
    sharedState = 'not_configured';
    if (!options.silent) {
      console.warn(
        '[redis] REDIS_URL is not configured. Automated background scheduling is disabled until Redis is connected.',
      );
    }
    return getRedisStatus();
  }

  if (sharedProducerClient && sharedProducerClient.status === 'ready') {
    sharedState = 'connected';
    return getRedisStatus();
  }

  if (!sharedProducerClient) {
    const client = new Redis(targetUrl, buildRedisOptions(targetUrl, 'producer'));

    client.on('connecting', () => {
      sharedState = 'connecting';
    });
    client.on('ready', () => {
      sharedState = 'connected';
    });
    client.on('close', () => {
      sharedState = configuredUrl ? 'disconnected' : 'not_configured';
    });
    client.on('error', (error) => {
      sharedState = 'error';
      if (!options.silent) {
        console.error(`[redis] Connection error: ${sanitizeRedisErrorMessage(error)}`);
      }
    });

    sharedProducerClient = client;
  }

  sharedState = 'connecting';

  try {
    if (sharedProducerClient.status === 'wait') {
      await sharedProducerClient.connect();
    }
    await sharedProducerClient.ping();
    sharedState = 'connected';
    if (!options.silent) {
      console.log('[redis] Redis connection established.');
    }
  } catch (error) {
    sharedState = 'error';
    if (!options.silent) {
      console.error(`[redis] Failed to connect to Redis: ${sanitizeRedisErrorMessage(error)}`);
    }
  }

  return getRedisStatus();
}

export async function disconnectRedis(): Promise<void> {
  if (!sharedProducerClient) {
    sharedState = configuredUrl ? 'disconnected' : 'not_configured';
    return;
  }

  const client = sharedProducerClient;
  sharedProducerClient = null;

  try {
    if (client.status === 'ready' || client.status === 'connect') {
      await client.quit();
    } else {
      client.disconnect();
    }
  } catch {
    client.disconnect();
  } finally {
    sharedState = configuredUrl ? 'disconnected' : 'not_configured';
  }
}

export function getRedisStatus(): RedisStatus {
  if (!configuredUrl) {
    return { status: 'not_configured', connected: false };
  }

  if (sharedProducerClient?.status === 'ready') {
    return { status: 'connected', connected: true };
  }

  if (
    sharedProducerClient?.status === 'connecting' ||
    sharedProducerClient?.status === 'reconnecting'
  ) {
    return { status: 'connecting', connected: false };
  }

  if (sharedState === 'error') {
    return { status: 'error', connected: false };
  }

  return { status: 'disconnected', connected: false };
}

export async function pingRedis(): Promise<boolean> {
  if (!sharedProducerClient || sharedProducerClient.status !== 'ready') {
    return false;
  }
  try {
    const res = await sharedProducerClient.ping();
    return res === 'PONG';
  } catch {
    return false;
  }
}
