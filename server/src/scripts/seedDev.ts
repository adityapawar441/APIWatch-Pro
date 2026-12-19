import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectDatabase, disconnectDatabase } from '../configuration/database.js';
import { env } from '../configuration/env.js';
import {
  AlertRuleModel,
  IncidentModel,
  MetricAggregateModel,
  MonitoringLogModel,
  MonitorModel,
  StatusPageModel,
  UserModel,
  WorkspaceMemberModel,
  WorkspaceModel,
  type HttpMethod,
  type MonitorStatus,
  type WorkspaceRole,
} from '../models/index.js';

const DEMO_WORKSPACE_SLUG = 'apiwatch-demo';

interface SeedUserSpec {
  name: string;
  email: string;
  role: WorkspaceRole;
}

interface SeedMonitorSpec {
  name: string;
  description: string;
  url: string;
  method: HttpMethod;
  intervalSeconds: number;
  timeoutMs: number;
  expectedStatusCode: number;
  responseTimeThresholdMs: number;
  consecutiveFailureThreshold: number;
  status: MonitorStatus;
  baseLatencyMs: number;
  failureRate: number;
}

const DEMO_USERS: readonly SeedUserSpec[] = [
  { name: 'Aarav Sharma (Demo)', email: 'owner.demo@apiwatch.local', role: 'owner' },
  { name: 'Maya Patel (Demo)', email: 'admin.demo@apiwatch.local', role: 'admin' },
  { name: 'Liam Chen (Demo)', email: 'developer.demo@apiwatch.local', role: 'developer' },
  { name: 'Sophia Rivera (Demo)', email: 'viewer.demo@apiwatch.local', role: 'viewer' },
];

const DEMO_MONITORS: readonly SeedMonitorSpec[] = [
  {
    name: '[DEMO] Auth Service Health',
    description: 'Seeded demonstration monitor for the authentication API health endpoint.',
    url: 'https://demo-auth.apiwatch.example/health',
    method: 'GET',
    intervalSeconds: 60,
    timeoutMs: 5000,
    expectedStatusCode: 200,
    responseTimeThresholdMs: 400,
    consecutiveFailureThreshold: 3,
    status: 'operational',
    baseLatencyMs: 110,
    failureRate: 0,
  },
  {
    name: '[DEMO] Payments Gateway API',
    description: 'Seeded demonstration monitor for payment processing readiness.',
    url: 'https://demo-payments.apiwatch.example/v1/status',
    method: 'GET',
    intervalSeconds: 60,
    timeoutMs: 8000,
    expectedStatusCode: 200,
    responseTimeThresholdMs: 700,
    consecutiveFailureThreshold: 2,
    status: 'degraded',
    baseLatencyMs: 620,
    failureRate: 0.15,
  },
  {
    name: '[DEMO] Public GraphQL Endpoint',
    description: 'Seeded demonstration monitor for GraphQL query availability.',
    url: 'https://demo-api.apiwatch.example/graphql/health',
    method: 'POST',
    intervalSeconds: 120,
    timeoutMs: 10000,
    expectedStatusCode: 200,
    responseTimeThresholdMs: 800,
    consecutiveFailureThreshold: 3,
    status: 'operational',
    baseLatencyMs: 185,
    failureRate: 0,
  },
  {
    name: '[DEMO] Webhook Delivery Service',
    description: 'Seeded demonstration monitor for outbound webhook dispatch.',
    url: 'https://demo-webhooks.apiwatch.example/ping',
    method: 'GET',
    intervalSeconds: 60,
    timeoutMs: 5000,
    expectedStatusCode: 200,
    responseTimeThresholdMs: 500,
    consecutiveFailureThreshold: 3,
    status: 'down',
    baseLatencyMs: 950,
    failureRate: 0.65,
  },
  {
    name: '[DEMO] Legacy Reporting Export',
    description: 'Seeded demonstration monitor paused during maintenance.',
    url: 'https://demo-reports.apiwatch.example/v1/health',
    method: 'HEAD',
    intervalSeconds: 300,
    timeoutMs: 15000,
    expectedStatusCode: 200,
    responseTimeThresholdMs: 1500,
    consecutiveFailureThreshold: 3,
    status: 'paused',
    baseLatencyMs: 310,
    failureRate: 0,
  },
];

function hashRandomPassword(): string {
  const randomPassword = crypto.randomBytes(24).toString('base64url');
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(randomPassword, salt, 64).toString('hex');
  return `scrypt$${salt}$${derivedKey}`;
}

function deterministicJitter(seed: number, spread: number): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  const fraction = x - Math.floor(x);
  return Math.round((fraction - 0.5) * 2 * spread);
}

export function assertSafeSeedEnvironment(nodeEnv: string, mongoUri: string): void {
  if (nodeEnv === 'production') {
    throw new Error('Refusing to run development seed script when NODE_ENV=production.');
  }

  if (!mongoUri.trim()) {
    throw new Error(
      'MONGODB_URI is not configured. Set MONGODB_URI in server/.env before running the seed script.',
    );
  }
}

export interface SeedSummary {
  workspaceSlug: string;
  usersCount: number;
  monitorsCount: number;
  logsUpserted: number;
  incidentsCount: number;
  alertRulesCount: number;
}

export async function runSeed(options: { silent?: boolean } = {}): Promise<SeedSummary> {
  const log = (message: string) => {
    if (!options.silent) {
      console.log(message);
    }
  };

  const userIds = new Map<string, string>();

  // 1. Seed sample users (random scrypt password hashes; no plaintext secrets committed).
  for (const spec of DEMO_USERS) {
    const user = await UserModel.findOneAndUpdate(
      { email: spec.email },
      {
        $setOnInsert: {
          name: spec.name,
          email: spec.email,
          passwordHash: hashRandomPassword(),
          accountStatus: 'active',
          isEmailVerified: true,
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
    userIds.set(spec.role, String(user._id));
  }

  const ownerId = userIds.get('owner');
  const developerId = userIds.get('developer');
  if (!ownerId || !developerId) {
    throw new Error('Failed to create required demo users.');
  }

  // 2. Seed demo workspace.
  const workspace = await WorkspaceModel.findOneAndUpdate(
    { slug: DEMO_WORKSPACE_SLUG },
    {
      $setOnInsert: {
        name: 'APIWatch Pro Demo Workspace',
        slug: DEMO_WORKSPACE_SLUG,
        description:
          'Seeded demonstration workspace containing synthetic monitors, logs, and incidents.',
        ownerId,
        isDemo: true,
        settings: {
          timezone: 'UTC',
          defaultMonitoringIntervalSeconds: 60,
          logRetentionDays: env.monitoringLogRetentionDays,
          allowPublicStatusPages: true,
        },
      },
    },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );

  // 3. Seed workspace memberships.
  for (const spec of DEMO_USERS) {
    const userId = userIds.get(spec.role);
    if (!userId) continue;

    await WorkspaceMemberModel.findOneAndUpdate(
      { workspaceId: workspace._id, userId },
      {
        $setOnInsert: {
          workspaceId: workspace._id,
          userId,
          role: spec.role,
          joinedAt: new Date(),
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
  }

  // 4. Seed 5 sample API monitors.
  const monitorDocs = [];
  for (const spec of DEMO_MONITORS) {
    const monitor = await MonitorModel.findOneAndUpdate(
      { workspaceId: workspace._id, name: spec.name },
      {
        $setOnInsert: {
          workspaceId: workspace._id,
          createdBy: ownerId,
          name: spec.name,
          description: spec.description,
          url: spec.url,
          method: spec.method,
          intervalSeconds: spec.intervalSeconds,
          timeoutMs: spec.timeoutMs,
          expectedStatusCode: spec.expectedStatusCode,
          responseTimeThresholdMs: spec.responseTimeThresholdMs,
          consecutiveFailureThreshold: spec.consecutiveFailureThreshold,
          status: spec.status,
          isActive: spec.status !== 'paused',
          lastCheckedAt: new Date(Date.UTC(2026, 0, 1, 23, 55, 0)),
          lastResponseTimeMs: spec.baseLatencyMs,
          isDemo: true,
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
    monitorDocs.push({ spec, doc: monitor });
  }

  // 5. Seed deterministic historical monitoring logs (12 half-hour samples per monitor).
  // Align bucket timestamp to the current hour so records stay within the TTL window.
  const stableEndHourMs = Math.floor(Date.now() / 3_600_000) * 3_600_000;

  let logsUpserted = 0;

  for (let mIdx = 0; mIdx < monitorDocs.length; mIdx += 1) {
    const { spec, doc } = monitorDocs[mIdx];
    const hourBuckets = new Map<
      number,
      {
        totalChecks: number;
        successfulChecks: number;
        failedChecks: number;
        totalResponseTimeMs: number;
        minResponseTimeMs: number;
        maxResponseTimeMs: number;
      }
    >();

    for (let sample = 0; sample < 12; sample += 1) {
      const checkedAt = new Date(stableEndHourMs - (11 - sample) * 30 * 60 * 1000);
      const bucketHour = Math.floor(checkedAt.getTime() / 3_600_000) * 3_600_000;
      const executionId = `demo-seed-m${mIdx}-s${sample}`;
      const score = ((mIdx + 1) * 31 + sample * 17) % 100;
      const failed = score < spec.failureRate * 100;
      const responseTimeMs = Math.max(
        20,
        spec.baseLatencyMs + deterministicJitter(mIdx * 100 + sample, failed ? 300 : 60),
      );

      const res = await MonitoringLogModel.updateOne(
        { executionId },
        {
          $setOnInsert: {
            workspaceId: workspace._id,
            monitorId: doc._id,
            executionId,
            checkedAt,
            responseTimeMs,
            statusCode: failed ? 503 : spec.expectedStatusCode,
            success: !failed,
            errorType: failed ? 'http_error' : 'none',
            errorMessage: failed ? '[DEMO] Upstream returned HTTP 503 Service Unavailable' : null,
            responseSizeBytes: failed ? 128 : 512 + sample * 16,
            isDemo: true,
          },
        },
        { upsert: true },
      );

      if (res.upsertedCount > 0) {
        logsUpserted += 1;
      }

      const existingBucket = hourBuckets.get(bucketHour);
      if (existingBucket) {
        existingBucket.totalChecks += 1;
        existingBucket.successfulChecks += failed ? 0 : 1;
        existingBucket.failedChecks += failed ? 1 : 0;
        existingBucket.totalResponseTimeMs += responseTimeMs;
        existingBucket.minResponseTimeMs = Math.min(
          existingBucket.minResponseTimeMs,
          responseTimeMs,
        );
        existingBucket.maxResponseTimeMs = Math.max(
          existingBucket.maxResponseTimeMs,
          responseTimeMs,
        );
      } else {
        hourBuckets.set(bucketHour, {
          totalChecks: 1,
          successfulChecks: failed ? 0 : 1,
          failedChecks: failed ? 1 : 0,
          totalResponseTimeMs: responseTimeMs,
          minResponseTimeMs: responseTimeMs,
          maxResponseTimeMs: responseTimeMs,
        });
      }
    }

    for (const [bucketStartMs, bucket] of hourBuckets.entries()) {
      await MetricAggregateModel.findOneAndUpdate(
        {
          monitorId: doc._id,
          period: 'hour',
          bucketStart: new Date(bucketStartMs),
        },
        {
          $setOnInsert: {
            workspaceId: workspace._id,
            monitorId: doc._id,
            period: 'hour',
            bucketStart: new Date(bucketStartMs),
            ...bucket,
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
    }
  }

  // 6. Seed sample incidents.
  const webhookMonitor = monitorDocs[3].doc;
  const paymentsMonitor = monitorDocs[1].doc;

  const incidentSpecs = [
    {
      monitorId: webhookMonitor._id,
      title: '[DEMO] Webhook Delivery Service outage',
      description: 'Synthetic incident illustrating an active investigation.',
      severity: 'critical' as const,
      status: 'investigating' as const,
      failureReason: '[DEMO] Consecutive HTTP 503 responses detected',
      startedAt: new Date(stableEndHourMs - 2 * 3_600_000),
      resolvedAt: null,
      assignedTo: developerId,
      timeline: [
        {
          status: 'open' as const,
          message: '[DEMO] Incident automatically opened after 3 consecutive failures.',
          actorId: null,
          timestamp: new Date(stableEndHourMs - 2 * 3_600_000),
        },
        {
          status: 'investigating' as const,
          message: '[DEMO] Assigned developer is inspecting upstream webhook workers.',
          actorId: developerId,
          timestamp: new Date(stableEndHourMs - 90 * 60_000),
        },
      ],
    },
    {
      monitorId: paymentsMonitor._id,
      title: '[DEMO] Payments Gateway elevated latency',
      description: 'Synthetic resolved incident for demonstration timelines.',
      severity: 'medium' as const,
      status: 'resolved' as const,
      failureReason: '[DEMO] Response time exceeded 700ms threshold',
      startedAt: new Date(stableEndHourMs - 8 * 3_600_000),
      resolvedAt: new Date(stableEndHourMs - 7 * 3_600_000),
      assignedTo: ownerId,
      timeline: [
        {
          status: 'open' as const,
          message: '[DEMO] Elevated latency detected above configured threshold.',
          actorId: null,
          timestamp: new Date(stableEndHourMs - 8 * 3_600_000),
        },
        {
          status: 'resolved' as const,
          message: '[DEMO] Latency returned to nominal levels.',
          actorId: ownerId,
          timestamp: new Date(stableEndHourMs - 7 * 3_600_000),
        },
      ],
    },
  ];

  for (const inc of incidentSpecs) {
    const existing = await IncidentModel.findOne({
      workspaceId: workspace._id,
      title: inc.title,
    });
    if (!existing) {
      await IncidentModel.create({
        workspaceId: workspace._id,
        ...inc,
        isDemo: true,
      });
    }
  }

  // 7. Seed sample alert rules.
  const alertRuleSpecs = [
    {
      monitorId: null,
      name: '[DEMO] Workspace Downtime Alert',
      condition: 'status_down' as const,
      threshold: 1,
      channels: [{ type: 'email' as const, target: 'alerts-demo@apiwatch.local', enabled: true }],
      cooldownSeconds: 300,
    },
    {
      monitorId: paymentsMonitor._id,
      name: '[DEMO] Payments Latency Spike',
      condition: 'response_time_gt' as const,
      threshold: 700,
      channels: [{ type: 'slack' as const, target: '#demo-incidents', enabled: true }],
      cooldownSeconds: 600,
    },
    {
      monitorId: webhookMonitor._id,
      name: '[DEMO] Webhook Failure Streak',
      condition: 'consecutive_failures_gte' as const,
      threshold: 3,
      channels: [{ type: 'email' as const, target: 'oncall-demo@apiwatch.local', enabled: true }],
      cooldownSeconds: 300,
    },
  ];

  for (const rule of alertRuleSpecs) {
    await AlertRuleModel.findOneAndUpdate(
      { workspaceId: workspace._id, name: rule.name },
      {
        $setOnInsert: {
          workspaceId: workspace._id,
          ...rule,
          enabled: true,
          isDemo: true,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  }

  // 8. Seed sample public status page.
  await StatusPageModel.findOneAndUpdate(
    { slug: 'apiwatch-demo-status' },
    {
      $setOnInsert: {
        workspaceId: workspace._id,
        name: '[DEMO] APIWatch Pro Platform Status',
        slug: 'apiwatch-demo-status',
        description: 'Demonstration public status page powered by synthetic monitor records.',
        monitorIds: monitorDocs.slice(0, 4).map((item) => item.doc._id),
        publicationStatus: 'published',
        isDemo: true,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  const summary: SeedSummary = {
    workspaceSlug: workspace.slug,
    usersCount: DEMO_USERS.length,
    monitorsCount: monitorDocs.length,
    logsUpserted,
    incidentsCount: incidentSpecs.length,
    alertRulesCount: alertRuleSpecs.length,
  };

  log(`[seed] Demo seed completed safely: ${JSON.stringify(summary)}`);
  return summary;
}

async function main(): Promise<void> {
  assertSafeSeedEnvironment(env.nodeEnv, env.mongoUri);
  const status = await connectDatabase({ uri: env.mongoUri });
  if (!status.connected) {
    throw new Error('Could not establish MongoDB connection for seeding.');
  }

  try {
    await runSeed();
  } finally {
    await disconnectDatabase();
  }
}

const currentFile = fileURLToPath(import.meta.url);
const executedFile = process.argv[1] ? path.resolve(process.argv[1]) : '';

if (currentFile === executedFile) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unknown seed error';
    console.error(`[seed] Failed: ${message}`);
    process.exit(1);
  });
}
