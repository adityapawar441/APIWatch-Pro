import { reportEvents } from '../types/reports.js';
import { incidentEvents, INCIDENT_SEVERITIES, INCIDENT_STATUSES } from '../types/incidents.js';
import { z } from 'zod';

const id = z.string().regex(/^[a-f0-9]{24}$/);
const status = z.enum(['pending', 'paused', 'degraded', 'down', 'operational']);
const base = z.strictObject({
  eventId: z.uuid(),
  workspaceId: id,
  timestamp: z.iso.datetime(),
});
const monitor = base.extend({
  monitorId: id,
  configVersion: z.int().positive(),
  status,
});

export const eventSchema = z.discriminatedUnion('type', [
  base.extend({
    type: z.enum([
      'ssl:checked',
      'ssl:expiring',
      'ssl:expired',
      'ssl:renewed',
      'status-page:updated',
      'maintenance:scheduled',
      'maintenance:started',
      'maintenance:completed',
    ]),
  }),
  base.extend({ type: z.enum(reportEvents), userId: id, reportId: id }),
  base.extend({
    type: z.enum(['notification:created', 'notification:read', 'notification:all-read']),
    userId: id,
  }),
  base.extend({
    type: z.enum(['notification:delivery-updated', 'alert:triggered', 'alert:suppressed']),
  }),
  base.extend({
    type: z.enum(incidentEvents),
    incidentId: id,
    monitorId: id,
    version: z.int().nonnegative(),
    severity: z.enum(INCIDENT_SEVERITIES),
    status: z.enum(INCIDENT_STATUSES),
  }),
  monitor.extend({
    type: z.enum([
      'monitor:created',
      'monitor:updated',
      'monitor:deleted',
      'monitor:paused',
      'monitor:resumed',
    ]),
  }),
  monitor.extend({
    type: z.enum(['monitor:check-completed', 'monitor:status-changed']),
    resultId: id,
    resultVersion: z.int().nonnegative(),
    previousStatus: status,
    source: z.enum(['scheduled', 'manual']),
    success: z.boolean(),
    degraded: z.boolean(),
  }),
  base.extend({ type: z.enum(['monitoring:engine-status', 'workspace:membership-changed']) }),
]);
export type MonitoringEvent = z.infer<typeof eventSchema>;
