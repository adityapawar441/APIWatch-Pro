import crypto from 'node:crypto';
import { getSharedRedisClient } from '../configuration/redis.js';

const RELEASE_LOCK_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
else
  return 0
end
`;

const DECR_SLOT_LUA = `
local current = tonumber(redis.call("GET", KEYS[1]) or "0")
if current <= 1 then
  redis.call("DEL", KEYS[1])
  return 0
else
  return redis.call("DECR", KEYS[1])
end
`;

export interface AcquiredLock {
  key: string;
  token: string;
  release: () => Promise<void>;
}

const inMemoryLocks = new Map<string, { token: string; expiresAt: number }>();
const inMemoryCounters = new Map<string, { count: number; expiresAt: number }>();

function pruneInMemoryLock(key: string): void {
  const entry = inMemoryLocks.get(key);
  if (entry && entry.expiresAt <= Date.now()) {
    inMemoryLocks.delete(key);
  }
}

/**
 * Acquires an ownership-verified distributed lock with bounded TTL.
 * Uses Redis `SET key token PX ttl NX` when available, with an atomic Lua
 * compare-and-delete release so only the lock owner can release it.
 * Falls back cleanly to a process-local lock map when Redis is absent (tests/local fallback).
 */
export async function acquireDistributedLock(
  key: string,
  ttlMs: number,
): Promise<AcquiredLock | null> {
  const token = crypto.randomUUID();
  const redis = getSharedRedisClient();

  if (redis && redis.status === 'ready') {
    const result = await redis.set(key, token, 'PX', ttlMs, 'NX');
    if (result !== 'OK') {
      return null;
    }

    return {
      key,
      token,
      release: async () => {
        try {
          await redis.eval(RELEASE_LOCK_LUA, 1, key, token);
        } catch {
          // Lock has a bounded TTL and will expire automatically if Redis drops mid-release.
        }
      },
    };
  }

  pruneInMemoryLock(key);
  if (inMemoryLocks.has(key)) {
    return null;
  }

  inMemoryLocks.set(key, { token, expiresAt: Date.now() + ttlMs });
  return {
    key,
    token,
    release: async () => {
      const existing = inMemoryLocks.get(key);
      if (existing && existing.token === token) {
        inMemoryLocks.delete(key);
      }
    },
  };
}

/**
 * Acquires a bounded concurrency slot (used for per-workspace and per-destination limits).
 */
export async function acquireConcurrencySlot(
  key: string,
  limit: number,
  ttlMs = 60_000,
): Promise<(() => Promise<void>) | null> {
  const redis = getSharedRedisClient();

  if (redis && redis.status === 'ready') {
    const next = await redis.incr(key);
    await redis.pexpire(key, ttlMs);
    if (next > limit) {
      await redis.eval(DECR_SLOT_LUA, 1, key);
      return null;
    }

    return async () => {
      try {
        await redis.eval(DECR_SLOT_LUA, 1, key);
      } catch {
        // Bounded TTL ensures eventual cleanup on disconnect.
      }
    };
  }

  const now = Date.now();
  const existing = inMemoryCounters.get(key);
  const currentCount = existing && existing.expiresAt > now ? existing.count : 0;

  if (currentCount >= limit) {
    return null;
  }

  inMemoryCounters.set(key, { count: currentCount + 1, expiresAt: now + ttlMs });
  return async () => {
    const entry = inMemoryCounters.get(key);
    if (!entry) return;
    if (entry.count <= 1) {
      inMemoryCounters.delete(key);
    } else {
      entry.count -= 1;
    }
  };
}

export function resetInMemoryLocksForTests(): void {
  inMemoryLocks.clear();
  inMemoryCounters.clear();
}
