import { z } from 'zod';
import { DateTime } from 'luxon';
import { homedir } from 'node:os';
import path from 'node:path';
import { requestSchema, type Schedule, type Period } from '../types/reports.js';
import { AppError } from '../utilities/appError.js';
import '../configuration/env.js';
const number = (key: string, d: number, min: number, max: number) =>
  z.coerce
    .number()
    .int()
    .min(min)
    .max(max)
    .parse(process.env['REPORT_' + key] ?? d);
export const settings = {
  root: path.resolve(
    process.env.REPORT_STORAGE_PATH || path.join(homedir(), '.apiwatch', 'reports'),
  ),
  retention: number('RETENTION_DAYS', 14, 1, 365),
  days: number('MAX_RANGE_DAYS', 93, 1, 366),
  bytes: number('MAX_FILE_SIZE_MB', 25, 1, 250) * 1048576,
  concurrency: number('WORKER_CONCURRENCY', 1, 1, 4),
  attachmentBytes: number('EMAIL_MAX_ATTACHMENT_MB', 0, 0, 25) * 1048576,
  retries: number('MAX_RETRIES', 2, 0, 5),
  timeout: number('GENERATION_TIMEOUT_MS', 120000, 5000, 600000),
};
export function period(start: DateTime, end: DateTime, now = new Date()): Period {
  if (
    !start.isValid ||
    !end.isValid ||
    +start >= +end ||
    +end > +now ||
    +end - +start > settings.days * 86400000 + 3600000
  )
    throw new AppError('Choose a completed range up to ' + settings.days + ' days', 400);
  return { startDate: start.toJSDate(), endDate: end.toJSDate() };
}
export function resolveDates(input: z.output<typeof requestSchema>, now = new Date()) {
  const zone = input.timezone,
    at = DateTime.fromJSDate(now, { zone });
  if (input.range === 'custom')
    return period(
      DateTime.fromISO(input.startDate ?? '', { zone }),
      DateTime.fromISO(input.endDate ?? '', { zone }),
      now,
    );
  if (input.range === 'previous')
    return period(at.startOf('month').minus({ months: 1 }), at.startOf('month'), now);
  const start =
    input.range === 'month'
      ? at.startOf('month')
      : at.minus({ hours: input.range === '24h' ? 24 : input.range === '7d' ? 168 : 720 });
  return period(start, at, now);
}
export function nextRun(s: Schedule, after = new Date()) {
  const [hour, minute] = s.deliveryTime.split(':').map(Number);
  const day = DateTime.fromJSDate(after, { zone: s.timezone }).startOf('day');
  for (let i = 0; i < 63; i++) {
    const d = day.plus({ days: i });
    if (
      (s.frequency === 'weekly' && d.weekday !== s.dayOfWeek) ||
      (s.frequency === 'monthly' && d.day !== Math.min(s.dayOfMonth, d.daysInMonth!))
    )
      continue;
    const next = d.set({ hour, minute });
    if (+next > +after) return next.toJSDate();
  }
  throw new AppError('Invalid schedule', 400);
}
export function previous(s: Schedule, due: Date) {
  const unit = s.frequency === 'weekly' ? 'week' : s.frequency === 'monthly' ? 'month' : 'day';
  const end = DateTime.fromJSDate(due, { zone: s.timezone }).startOf(unit);
  return period(end.minus({ [unit]: 1 }), end, due);
}
