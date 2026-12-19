import { z } from 'zod';
import { INCIDENT_SEVERITIES, INCIDENT_STATUSES } from './incidents.js';
export const reportTypes = [
  'executive',
  'performance',
  'uptime',
  'sla',
  'incidents',
  'anomalies',
  'notifications',
  'logs',
  'certificates',
  'expirations',
  'renewals',
  'maintenance',
] as const;
export const names = {
  executive: 'Executive Summary',
  performance: 'API Performance',
  uptime: 'Uptime and Downtime',
  sla: 'SLA Analysis',
  incidents: 'Incident History',
  anomalies: 'Anomaly Analysis',
  notifications: 'Notification Delivery',
  logs: 'Monitoring Logs',
  certificates: 'Certificate validity',
  expirations: 'Upcoming expirations',
  renewals: 'Certificate renewals',
  maintenance: 'Scheduled maintenance',
};
export const statuses = [
  'pending',
  'processing',
  'completed',
  'failed',
  'expired',
  'cancelled',
] as const;
export const periods = ['24h', '7d', '30d', 'month', 'previous', 'custom'] as const;
export const oid = z.string().regex(/^[a-f0-9]{24}$/);
const ids = z
  .array(oid)
  .max(100)
  .refine((v) => v.length === new Set(v).size);
export const filters = z.strictObject({
  monitorStatus: z.enum(['pending', 'operational', 'degraded', 'down', 'paused']).optional(),
  severity: z.enum(INCIDENT_SEVERITIES).optional(),
  incidentStatus: z.enum(INCIDENT_STATUSES).optional(),
  anomalyType: z.enum(['latency_spike', 'sustained_degradation', 'error_rate_surge']).optional(),
  channel: z.enum(['email', 'in_app', 'slack', 'webhook']).optional(),
  target: z.number().positive().max(100).optional(),
  charts: z.boolean().default(true),
  details: z.boolean().default(true),
  summary: z.boolean().default(true),
});
export const base = z.strictObject({
  reportName: z.string().trim().min(2).max(100),
  reportType: z.enum(reportTypes),
  selectedMonitorIds: ids.default([]),
  fileFormat: z.enum(['pdf', 'csv']),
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
    }),
  filters: filters.default({ charts: true, details: true, summary: true }),
});
function compatible({ reportType: t, filters: f, fileFormat }: z.infer<typeof base>) {
  return (
    ((!f.severity && !f.incidentStatus) || t === 'incidents') &&
    (!f.anomalyType || t === 'anomalies') &&
    (!f.channel || t === 'notifications') &&
    (!f.target || ['sla', 'executive'].includes(t)) &&
    (t !== 'sla' || !!f.target) &&
    (t !== 'logs' || (fileFormat === 'csv' && f.details)) &&
    (f.summary || f.details)
  );
}
export const requestSchema = base
  .extend({
    range: z.enum(periods).default('7d'),
    startDate: z.string().max(40).optional(),
    endDate: z.string().max(40).optional(),
    requestId: z.uuid().optional(),
  })
  .refine(compatible, 'Check report filters and format');
export const scheduleSchema = base
  .extend({
    frequency: z.enum(['daily', 'weekly', 'monthly']),
    dayOfWeek: z.int().min(1).max(7).default(1),
    dayOfMonth: z.int().min(1).max(31).default(1),
    deliveryTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    recipients: ids.default([]),
    enabled: z.boolean().default(true),
  })
  .refine(compatible, 'Check report filters and format');
export type Spec = z.output<typeof base>;
export type Schedule = z.output<typeof scheduleSchema>;
export type Period = { startDate: Date; endDate: Date };
export type DataSpec = Spec & Period & { workspaceId: string; cutoff: Date };
export const reportEvents = [
  'report:queued',
  'report:processing',
  'report:progress',
  'report:completed',
  'report:failed',
  'report:expired',
  'report:schedule-updated',
  'report:cancelled',
  'report:deleted',
] as const;
