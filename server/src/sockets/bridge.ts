import { invalidateAnalytics } from '../services/analyticsCache.js';
import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { getSharedRedisClient } from '../configuration/redis.js';
import { eventSchema, type MonitoringEvent } from './contract.js';

const channel = 'apiwatch:monitoring:v1';
type Input<T> = T extends MonitoringEvent ? Omit<T, 'eventId' | 'timestamp'> : never;

export function makeEvent(input: Input<MonitoringEvent>) {
  return eventSchema.safeParse({
    ...input,
    eventId: randomUUID(),
    timestamp: new Date().toISOString(),
  }).data;
}

// A notification failure must never cause BullMQ to retry a persisted check.
export function publish(input: Input<MonitoringEvent>) {
  const event = makeEvent(input);
  if (!event) {
    console.warn({ event: 'invalid_monitoring_event' });
    return;
  }
  if (event.type.startsWith('monitor:') && event.type !== 'monitor:status-changed')
    invalidateAnalytics(event.workspaceId);
  const redis = getSharedRedisClient();
  if (redis?.status !== 'ready') return;
  void redis
    .publish(channel, JSON.stringify(event))
    .catch(() => console.warn({ event: 'publish_failed', type: event.type }));
}

export function subscribe(
  redis: Redis,
  receive: (event: MonitoringEvent) => void,
  ready: (live: boolean) => void,
) {
  const sub = redis.duplicate({ lazyConnect: true, autoResubscribe: false });
  sub.on('error', () => ready(false));
  sub.on('close', () => ready(false));
  sub.on('ready', () => {
    void sub
      .subscribe(channel)
      .then(() => ready(true))
      .catch(() => {
        ready(false);
        sub.disconnect(true);
      });
  });
  sub.on('message', (topic, raw) => {
    if (topic !== channel || raw.length > 2048) return;
    try {
      const parsed = eventSchema.safeParse(JSON.parse(raw));
      if (parsed.success) receive(parsed.data);
    } catch {
      console.warn({ event: 'invalid_pubsub_message' });
    }
  });
  void sub.connect().catch(() => ready(false));
  return () => sub.disconnect();
}
