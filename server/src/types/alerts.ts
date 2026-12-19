import { z } from 'zod';
import { INCIDENT_SEVERITIES } from './incidents.js';
export const events = [
  'outage',
  'recovery',
  'latency',
  'degradation',
  'anomaly',
  'incident_created',
  'escalated',
  'assigned',
  'incident_resolved',
  'error_rate',
  'availability',
  'certificate',
] as const;
export const channels = ['in_app', 'email', 'slack', 'webhook'] as const;
export const states = [
  'pending',
  'queued',
  'processing',
  'sent',
  'failed',
  'retrying',
  'suppressed',
  'cancelled',
] as const;
export type Trigger = (typeof events)[number];
export type Channel = (typeof channels)[number];
export const titles: Record<Trigger | 'test' | 'report', string> = {
  outage: 'API unavailable',
  recovery: 'Service recovered',
  latency: 'Response time exceeded',
  degradation: 'Sustained degradation',
  anomaly: 'Statistical anomaly',
  incident_created: 'Incident created',
  escalated: 'Severity escalated',
  assigned: 'Incident assigned',
  incident_resolved: 'Incident resolved',
  error_rate: 'Elevated error rate',
  availability: 'Availability below target',
  certificate: 'Certificate expiry',
  report: 'Scheduled report',
  test: 'Test notification',
};
export const id = z.string().regex(/^[a-f0-9]{24}$/);
const ids = z
  .array(id)
  .max(30)
  .refine((a) => new Set(a).size === a.length);
export const severity = z.enum(INCIDENT_SEVERITIES);
export const ruleFields = z.strictObject({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).default(''),
  monitorId: id.nullable().default(null),
  triggerType: z.enum(events),
  threshold: z.number().min(0).max(100000).default(0),
  evaluationWindow: z.int().min(60).max(86400).default(900),
  consecutiveOccurrences: z.int().min(1).max(12).default(1),
  severity,
  notificationChannelIds: ids.refine((a) => a.length > 0 && a.length <= 10),
  recipientUserIds: ids.default([]),
  cooldownSeconds: z.int().min(60).max(86400).default(300),
  notifyOnRecovery: z.boolean().default(false),
  enabled: z.boolean().default(true),
});
export const ruleSchema = ruleFields
  .refine(
    (r) =>
      !['error_rate', 'availability'].includes(r.triggerType) ||
      (r.threshold > 0 && r.threshold <= 100),
    'Enter a percentage above 0 and up to 100',
  )
  .refine((r) => r.triggerType !== 'latency' || r.threshold > 0, 'Enter a positive latency')
  .refine(
    (r) =>
      ['latency', 'error_rate', 'availability', 'anomaly'].includes(r.triggerType) ||
      r.consecutiveOccurrences === 1,
    'Incident triggers follow monitor confirmation',
  )
  .refine(
    (r) =>
      !r.notifyOnRecovery || ['outage', 'degradation', 'incident_created'].includes(r.triggerType),
    'Recovery requires an opening event',
  );
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const preferences = z.strictObject({
  email: z.boolean().default(true),
  in_app: z.boolean().default(true),
  incidents: z.boolean().default(true),
  anomalies: z.boolean().default(true),
  recovery: z.boolean().default(true),
  minimum: severity.default('low'),
  monitorIds: ids.default([]),
  timezone: z
    .string()
    .max(80)
    .refine((t) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: t });
        return true;
      } catch {
        return false;
      }
    }, 'Invalid timezone')
    .default('UTC'),
  quiet: z.boolean().default(false),
  start: time.default('22:00'),
  end: time.default('07:00'),
  criticalOverride: z.boolean().default(false),
});
export type Preferences = z.infer<typeof preferences>;
export type Notice = {
  workspaceId: string;
  eventId: string;
  eventType: Trigger | 'test' | 'report';
  reportId?: string;
  severity: (typeof INCIDENT_SEVERITIES)[number];
  monitorId?: string;
  monitorName?: string;
  incidentId?: string;
  incidentNumber?: string;
  anomalyId?: string;
  status: string;
  timestamp: string;
  responseTimeMs?: number;
  category?: string;
  failures?: number;
  measuredPercent?: number;
};
