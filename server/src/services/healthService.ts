import { getDatabaseStatus } from '../configuration/database.js';
import { env } from '../configuration/env.js';
import { getRedisStatus } from '../configuration/redis.js';
import type { HealthCheckResponse } from '../types/health.js';

const SERVICE_NAME = 'APIWatch Pro API';

export function getHealthStatus(): HealthCheckResponse {
  const database = getDatabaseStatus();
  const redis = getRedisStatus();

  return {
    service: SERVICE_NAME,
    status: database.connected ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    environment: env.nodeEnv,
    uptimeSeconds: Math.floor(process.uptime()),
    database,
    redis,
  };
}
