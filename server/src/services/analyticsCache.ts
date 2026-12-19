import { randomUUID } from 'node:crypto';
import { getSharedRedisClient } from '../configuration/redis.js';

const prefix = (workspace: string) => 'apiwatch:analytics:v2:' + workspace;
export function invalidateAnalytics(workspace: string) {
  const redis = getSharedRedisClient();
  if (redis?.status === 'ready')
    void redis.set(prefix(workspace), randomUUID(), 'EX', 120).catch(() => undefined);
}

// All readers for the same scope and generation share a cold scan. A late write
// after a worker update goes into the old generation and cannot replace fresh data.
const pending = new Map<string, Promise<unknown>>();
export async function cachedAnalytics<T>(
  workspace: string,
  scope: string,
  load: () => Promise<T>,
): Promise<T> {
  const redis = getSharedRedisClient();
  const base = prefix(workspace);
  const revision =
    redis?.status === 'ready' ? await redis.get(base).catch(() => undefined) : undefined;
  const key = [base, revision ?? 'initial', scope].join(':');
  const running = pending.get(key);
  if (running) return running as Promise<T>;
  const result = (async () => {
    if (revision !== undefined && redis) {
      const cached = await redis.get(key).catch(() => null);
      if (cached) {
        try {
          return JSON.parse(cached) as T;
        } catch {
          /* Rebuild a malformed cache entry. */
        }
      }
    }
    const data = await load();
    if (revision !== undefined && redis?.status === 'ready') {
      void redis.set(key, JSON.stringify(data), 'EX', 20).catch(() => undefined);
    }
    return data;
  })().finally(() => pending.delete(key));
  pending.set(key, result);
  return result;
}
