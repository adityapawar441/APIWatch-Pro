import { z } from 'zod';
import { env } from './env.js';
function number(name: string, fallback: number, min: number, max: number) {
  return z.coerce
    .number()
    .int()
    .min(min)
    .max(max)
    .parse(process.env[name] ?? fallback);
}
export const config = {
  timeout: number('NOTIFICATION_REQUEST_TIMEOUT_MS', 10000, 1000, 30000),
  concurrency: number('NOTIFICATION_WORKER_CONCURRENCY', 4, 1, 32),
  retries: number('NOTIFICATION_MAX_RETRIES', 3, 0, 6),
  cooldown: number('NOTIFICATION_DEFAULT_COOLDOWN_SECONDS', 300, 60, 86400),
  origin: z
    .url({ protocol: /^https?$/ })
    .refine((value) => {
      const url = new URL(value);
      return !url.username && !url.password;
    }, 'Public URL must exclude credentials')
    .parse(process.env.APP_PUBLIC_URL || env.clientUrl.split(',')[0]),
};
if (process.env.SMTP_SECURE && !/^(true|false)$/i.test(process.env.SMTP_SECURE))
  throw Error('Invalid SMTP_SECURE');
export function emailConfigured() {
  return Boolean(
    env.smtpHost &&
    env.smtpUser &&
    env.smtpPass &&
    z.email().safeParse(env.emailFrom).success &&
    env.emailFrom !== 'no-reply@apiwatch.local',
  );
}
