export const INCIDENT_TYPES = [
  'api_outage',
  'http_failure',
  'timeout',
  'dns_failure',
  'tls_failure',
  'assertion_failure',
  'sustained_degradation',
  'manual',
] as const;
export type IncidentType = (typeof INCIDENT_TYPES)[number];
export const INCIDENT_STATUSES = [
  'open',
  'acknowledged',
  'investigating',
  'monitoring',
  'resolved',
  'closed',
] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];
export const INCIDENT_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];
export const transitions: Record<IncidentStatus, IncidentStatus[]> = {
  open: ['acknowledged', 'investigating', 'resolved'],
  acknowledged: ['investigating', 'monitoring', 'resolved'],
  investigating: ['monitoring', 'resolved'],
  monitoring: ['investigating', 'resolved'],
  resolved: ['closed'],
  closed: [],
};
export const incidentEvents = [
  'incident:created',
  'incident:updated',
  'incident:acknowledged',
  'incident:assigned',
  'incident:comment-added',
  'incident:resolved',
  'incident:closed',
  'incident:severity-changed',
  'incident:recovered',
] as const;
export type IncidentEvent = (typeof incidentEvents)[number];
