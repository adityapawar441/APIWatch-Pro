import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

const parsedPort = Number(process.env.PORT ?? '5000');
if (!Number.isInteger(parsedPort) || parsedPort <= 0 || parsedPort > 65535) {
  throw new Error(
    `Invalid PORT value: "${process.env.PORT}". Expected an integer between 1 and 65535.`,
  );
}

const parsedRetentionDays = Number(process.env.MONITORING_LOG_RETENTION_DAYS ?? '30');
if (
  !Number.isInteger(parsedRetentionDays) ||
  parsedRetentionDays < 1 ||
  parsedRetentionDays > 3650
) {
  throw new Error(
    `Invalid MONITORING_LOG_RETENTION_DAYS value: "${process.env.MONITORING_LOG_RETENTION_DAYS}". Expected an integer between 1 and 3650.`,
  );
}

const parsedAccessTtlSeconds = Number(process.env.ACCESS_TOKEN_TTL_SECONDS ?? '900');
if (
  !Number.isInteger(parsedAccessTtlSeconds) ||
  parsedAccessTtlSeconds < 60 ||
  parsedAccessTtlSeconds > 3600
) {
  throw new Error('ACCESS_TOKEN_TTL_SECONDS must be an integer between 60 and 3600.');
}

const parsedRefreshTtlDays = Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? '7');
if (
  !Number.isInteger(parsedRefreshTtlDays) ||
  parsedRefreshTtlDays < 1 ||
  parsedRefreshTtlDays > 90
) {
  throw new Error('REFRESH_TOKEN_TTL_DAYS must be an integer between 1 and 90.');
}

const parsedResetTtlMinutes = Number(process.env.PASSWORD_RESET_TOKEN_TTL_MINUTES ?? '30');
if (
  !Number.isInteger(parsedResetTtlMinutes) ||
  parsedResetTtlMinutes < 5 ||
  parsedResetTtlMinutes > 120
) {
  throw new Error('PASSWORD_RESET_TOKEN_TTL_MINUTES must be an integer between 5 and 120.');
}

const parsedSmtpPort = Number(process.env.SMTP_PORT ?? '587');
if (!Number.isInteger(parsedSmtpPort) || parsedSmtpPort <= 0 || parsedSmtpPort > 65535) {
  throw new Error('SMTP_PORT must be a valid TCP port number.');
}

const parsedRateLimitMax = Number(process.env.AUTH_RATE_LIMIT_MAX ?? '20');
if (!Number.isInteger(parsedRateLimitMax) || parsedRateLimitMax < 5 || parsedRateLimitMax > 1000) {
  throw new Error('AUTH_RATE_LIMIT_MAX must be an integer between 5 and 1000.');
}

export type NodeEnv = 'development' | 'test' | 'production';

const rawEnv = process.env.NODE_ENV ?? 'development';
const nodeEnv: NodeEnv = rawEnv === 'production' || rawEnv === 'test' ? rawEnv : 'development';

const configuredJwtSecret = (process.env.JWT_ACCESS_SECRET ?? '').trim();

if (nodeEnv === 'production' && configuredJwtSecret.length < 32) {
  throw new Error(
    'JWT_ACCESS_SECRET must be set to a cryptographically strong secret (at least 32 characters) in production.',
  );
}

// Generate an ephemeral CSPRNG secret when running locally without a configured secret
// so no hardcoded secret is ever committed to source control.
const jwtAccessSecret =
  configuredJwtSecret.length >= 32
    ? configuredJwtSecret
    : crypto.randomBytes(48).toString('base64url');

if (nodeEnv === 'development' && configuredJwtSecret.length < 32) {
  console.warn(
    '[auth] JWT_ACCESS_SECRET is missing or shorter than 32 characters. Using an ephemeral runtime secret; sessions will reset on restart.',
  );
}

const trustProxyRaw = (process.env.TRUST_PROXY ?? 'false').trim().toLowerCase();
const trustProxy: boolean | number =
  trustProxyRaw === 'true' ? true : /^\d+$/.test(trustProxyRaw) ? Number(trustProxyRaw) : false;

const configuredEncryptionKey = (process.env.MONITOR_ENCRYPTION_KEY ?? '').trim();

function decodeEncryptionKey(raw: string): Buffer | null {
  if (!raw) return null;
  if (/^[a-fA-F0-9]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  const buf = Buffer.from(raw, 'base64');
  if (buf.length === 32) {
    return buf;
  }
  return null;
}

const decodedEncryptionKey = decodeEncryptionKey(configuredEncryptionKey);

if (nodeEnv === 'production' && !decodedEncryptionKey) {
  throw new Error(
    'MONITOR_ENCRYPTION_KEY must be set to a valid 32-byte key (64 hex chars or base64) in production.',
  );
}

const monitorEncryptionKey = decodedEncryptionKey ?? crypto.randomBytes(32);

if (nodeEnv === 'development' && !decodedEncryptionKey) {
  console.warn(
    '[security] MONITOR_ENCRYPTION_KEY is missing or invalid. Using an ephemeral runtime key; encrypted monitor secrets will not survive restart.',
  );
}

const parsedMaxResponseBytes = Number(process.env.MONITOR_MAX_RESPONSE_BYTES ?? '1048576');
if (
  !Number.isInteger(parsedMaxResponseBytes) ||
  parsedMaxResponseBytes < 1024 ||
  parsedMaxResponseBytes > 5 * 1024 * 1024
) {
  throw new Error('MONITOR_MAX_RESPONSE_BYTES must be an integer between 1024 and 5242880.');
}

const parsedManualCheckRateMax = Number(process.env.MANUAL_CHECK_RATE_LIMIT_MAX ?? '30');
if (
  !Number.isInteger(parsedManualCheckRateMax) ||
  parsedManualCheckRateMax < 1 ||
  parsedManualCheckRateMax > 1000
) {
  throw new Error('MANUAL_CHECK_RATE_LIMIT_MAX must be an integer between 1 and 1000.');
}

const parsedMaxConcurrentChecks = Number(process.env.MANUAL_CHECK_MAX_CONCURRENCY ?? '5');
if (
  !Number.isInteger(parsedMaxConcurrentChecks) ||
  parsedMaxConcurrentChecks < 1 ||
  parsedMaxConcurrentChecks > 50
) {
  throw new Error('MANUAL_CHECK_MAX_CONCURRENCY must be an integer between 1 and 50.');
}

function parseIntInRange(
  raw: string | undefined,
  defaultValue: number,
  min: number,
  max: number,
  name: string,
): number {
  const value = Number(raw ?? String(defaultValue));
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

export const env = {
  port: parsedPort,
  nodeEnv,
  mongoUri: (process.env.MONGODB_URI ?? '').trim(),
  testMongoUri: (process.env.TEST_MONGODB_URI ?? '').trim(),
  redisUrl: (process.env.REDIS_URL ?? '').trim(),
  testRedisUrl: (process.env.TEST_REDIS_URL ?? '').trim(),
  monitoringLogRetentionDays: parsedRetentionDays,
  clientUrl: (process.env.CLIENT_URL ?? 'http://localhost:5173').trim(),
  jwtAccessSecret,
  jwtIssuer: (process.env.JWT_ISSUER ?? 'apiwatch-pro-api').trim(),
  jwtAudience: (process.env.JWT_AUDIENCE ?? 'apiwatch-pro-client').trim(),
  accessTokenTtlSeconds: parsedAccessTtlSeconds,
  refreshTokenTtlDays: parsedRefreshTtlDays,
  refreshCookieName: (process.env.REFRESH_COOKIE_NAME ?? 'apiwatch_refresh').trim(),
  cookieDomain: (process.env.COOKIE_DOMAIN ?? '').trim() || undefined,
  passwordResetTokenTtlMinutes: parsedResetTtlMinutes,
  smtpHost: (process.env.SMTP_HOST ?? '').trim(),
  smtpPort: parsedSmtpPort,
  smtpSecure: (process.env.SMTP_SECURE ?? 'false').trim().toLowerCase() === 'true',
  smtpUser: (process.env.SMTP_USER ?? '').trim(),
  smtpPass: process.env.SMTP_PASSWORD || process.env.SMTP_PASS || '',
  emailFrom: (process.env.SMTP_FROM || process.env.EMAIL_FROM || 'no-reply@apiwatch.local').trim(),
  authRateLimitMax: parsedRateLimitMax,
  trustProxy,
  hasPersistentEncryptionKey: Boolean(decodedEncryptionKey),
  monitorEncryptionKey,
  monitorMaxResponseBytes: parsedMaxResponseBytes,
  manualCheckRateLimitMax: parsedManualCheckRateMax,
  manualCheckMaxConcurrency: parsedMaxConcurrentChecks,
  monitorWorkerConcurrency: parseIntInRange(
    process.env.MONITOR_WORKER_CONCURRENCY,
    5,
    1,
    50,
    'MONITOR_WORKER_CONCURRENCY',
  ),
  monitorMaxRetries: parseIntInRange(
    process.env.MONITOR_MAX_RETRIES,
    3,
    0,
    10,
    'MONITOR_MAX_RETRIES',
  ),
  monitorMinIntervalSeconds: parseIntInRange(
    process.env.MONITOR_MIN_INTERVAL_SECONDS,
    30,
    10,
    3600,
    'MONITOR_MIN_INTERVAL_SECONDS',
  ),
  monitorMaxActivePerWorkspace: parseIntInRange(
    process.env.MONITOR_MAX_ACTIVE_PER_WORKSPACE,
    50,
    1,
    1000,
    'MONITOR_MAX_ACTIVE_PER_WORKSPACE',
  ),
  monitorReconcileIntervalSeconds: parseIntInRange(
    process.env.MONITOR_RECONCILE_INTERVAL_SECONDS,
    120,
    30,
    3600,
    'MONITOR_RECONCILE_INTERVAL_SECONDS',
  ),
  monitorJobRetention: parseIntInRange(
    process.env.MONITOR_JOB_RETENTION,
    100,
    10,
    5000,
    'MONITOR_JOB_RETENTION',
  ),
  monitorPerWorkspaceConcurrency: parseIntInRange(
    process.env.MONITOR_PER_WORKSPACE_CONCURRENCY,
    5,
    1,
    50,
    'MONITOR_PER_WORKSPACE_CONCURRENCY',
  ),
  monitorPerDestinationConcurrency: parseIntInRange(
    process.env.MONITOR_PER_DESTINATION_CONCURRENCY,
    2,
    1,
    20,
    'MONITOR_PER_DESTINATION_CONCURRENCY',
  ),
  monitorLockTtlMs: parseIntInRange(
    process.env.MONITOR_LOCK_TTL_MS,
    45000,
    5000,
    300000,
    'MONITOR_LOCK_TTL_MS',
  ),
} as const;

export function getAllowedOrigins(): string[] {
  return env.clientUrl
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export function getPrimaryClientUrl(): string {
  return getAllowedOrigins()[0] ?? 'http://localhost:5173';
}
