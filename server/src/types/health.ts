import type { RedisStatus } from '../configuration/redis.js';

export type DatabaseConnectionState =
  'connected' | 'connecting' | 'disconnected' | 'not_configured' | 'error';

export interface DatabaseStatus {
  status: DatabaseConnectionState;
  connected: boolean;
}

export interface HealthCheckResponse {
  service: string;
  status: 'ok' | 'degraded';
  timestamp: string;
  environment: string;
  uptimeSeconds: number;
  database: DatabaseStatus;
  redis: RedisStatus;
}
