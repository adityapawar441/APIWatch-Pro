import { getUptime24h } from './monitoringMetricsService.js';
import mongoose, { type Types } from 'mongoose';
import { getPermissionsForRole, type Permission } from '../configuration/permissions.js';
import {
  AuditLogModel,
  IncidentModel,
  MonitorModel,
  UserModel,
  WorkspaceMemberModel,
  WorkspaceModel,
  type IWorkspace,
  type WorkspaceRole,
} from '../models/index.js';
import { AppError } from '../utilities/appError.js';
import { slugify } from '../utilities/crypto.js';
import { pickAllowedFields } from '../utilities/database.js';
import type {
  CreateWorkspaceInput,
  UpdateWorkspaceInput,
} from '../validators/workspaceValidators.js';

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  description: string;
  ownerId: string;
  role: WorkspaceRole;
  permissions: readonly Permission[];
  settings: IWorkspace['settings'];
  createdAt: Date;
  updatedAt: Date;
}

export interface WorkspaceMemberInfo {
  id: string;
  userId: string;
  name: string;
  email: string;
  avatar: string | null;
  role: WorkspaceRole;
  joinedAt: Date;
}

function toWorkspaceSummary(
  workspace: IWorkspace & { _id: Types.ObjectId },
  role: WorkspaceRole,
): WorkspaceSummary {
  return {
    id: String(workspace._id),
    name: workspace.name,
    slug: workspace.slug,
    description: workspace.description,
    ownerId: String(workspace.ownerId),
    role,
    permissions: getPermissionsForRole(role),
    settings: workspace.settings,
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
  };
}

async function resolveUniqueSlug(baseInput: string): Promise<string> {
  const base = slugify(baseInput) || 'workspace';
  const existing = await WorkspaceModel.exists({ slug: base });
  if (!existing) {
    return base;
  }

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const suffix = Math.random().toString(36).slice(2, 6);
    const candidate = `${base.slice(0, 72)}-${suffix}`;
    const taken = await WorkspaceModel.exists({ slug: candidate });
    if (!taken) {
      return candidate;
    }
  }

  return `${base.slice(0, 66)}-${Date.now().toString(36)}`;
}

function isTransactionUnsupportedError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return /Transaction numbers are only allowed on a replica set member or mongos|does not support retryable writes|transactions are not supported/i.test(
    error.message,
  );
}

export async function createWorkspace(
  ownerId: Types.ObjectId,
  input: CreateWorkspaceInput,
): Promise<WorkspaceSummary> {
  const slug = input.slug ? input.slug.trim().toLowerCase() : await resolveUniqueSlug(input.name);

  if (input.slug) {
    const existing = await WorkspaceModel.exists({ slug });
    if (existing) {
      throw new AppError('A workspace with this slug already exists', 409, {
        code: 'WORKSPACE_SLUG_TAKEN',
      });
    }
  }

  // Attempt atomic creation inside a MongoDB transaction (supported on Atlas / replica sets).
  // Fall back safely with compensating rollback when running against standalone local mongod.
  const session = await mongoose.startSession();
  try {
    let createdWorkspace: (IWorkspace & { _id: Types.ObjectId }) | null = null;

    await session.withTransaction(async () => {
      const [ws] = await WorkspaceModel.create(
        [
          {
            name: input.name,
            slug,
            description: input.description ?? '',
            ownerId,
          },
        ],
        { session },
      );

      await WorkspaceMemberModel.create(
        [
          {
            workspaceId: ws._id,
            userId: ownerId,
            role: 'owner',
            joinedAt: new Date(),
          },
        ],
        { session },
      );

      await AuditLogModel.create(
        [
          {
            workspaceId: ws._id,
            performedBy: ownerId,
            action: 'workspace.created',
            resourceType: 'workspace',
            resourceId: ws._id,
            metadata: { slug },
          },
        ],
        { session },
      );

      createdWorkspace = ws.toObject() as IWorkspace & { _id: Types.ObjectId };
    });

    if (!createdWorkspace) {
      throw new AppError('Workspace creation failed', 500);
    }

    return toWorkspaceSummary(createdWorkspace, 'owner');
  } catch (error) {
    if (!isTransactionUnsupportedError(error)) {
      throw error;
    }

    // Compensating strategy for standalone MongoDB instances without replica set transactions.
    const workspace = await WorkspaceModel.create({
      name: input.name,
      slug,
      description: input.description ?? '',
      ownerId,
    });

    try {
      await WorkspaceMemberModel.create({
        workspaceId: workspace._id,
        userId: ownerId,
        role: 'owner',
        joinedAt: new Date(),
      });
    } catch (memberError) {
      await WorkspaceModel.deleteOne({ _id: workspace._id });
      throw memberError;
    }

    await AuditLogModel.create({
      workspaceId: workspace._id,
      performedBy: ownerId,
      action: 'workspace.created',
      resourceType: 'workspace',
      resourceId: workspace._id,
      metadata: { slug },
    });

    return toWorkspaceSummary(
      workspace.toObject() as IWorkspace & { _id: Types.ObjectId },
      'owner',
    );
  } finally {
    await session.endSession();
  }
}

export async function listUserWorkspaces(userId: Types.ObjectId): Promise<WorkspaceSummary[]> {
  const memberships = await WorkspaceMemberModel.find({ userId }).sort({ joinedAt: 1 }).lean();
  if (memberships.length === 0) {
    return [];
  }

  const workspaceIds = memberships.map((m) => m.workspaceId);
  const workspaces = await WorkspaceModel.find({ _id: { $in: workspaceIds } }).lean();
  const workspaceMap = new Map(workspaces.map((w) => [String(w._id), w]));

  const summaries: WorkspaceSummary[] = [];
  for (const membership of memberships) {
    const ws = workspaceMap.get(String(membership.workspaceId));
    if (ws) {
      summaries.push(toWorkspaceSummary(ws, membership.role));
    }
  }

  return summaries;
}

export function getWorkspaceDetails(
  workspace: IWorkspace & { _id: Types.ObjectId },
  role: WorkspaceRole,
): WorkspaceSummary {
  return toWorkspaceSummary(workspace, role);
}

export async function updateWorkspace(
  workspaceId: Types.ObjectId,
  actorId: Types.ObjectId,
  role: WorkspaceRole,
  input: UpdateWorkspaceInput,
): Promise<WorkspaceSummary> {
  const allowedTopLevel = pickAllowedFields(input as Record<string, unknown>, [
    'name',
    'description',
  ]);

  const setPatch: Record<string, unknown> = { ...allowedTopLevel };

  if (input.settings) {
    const allowedSettings = pickAllowedFields(input.settings as Record<string, unknown>, [
      'timezone',
      'defaultMonitoringIntervalSeconds',
      'logRetentionDays',
      'allowPublicStatusPages',
    ]);

    for (const [key, value] of Object.entries(allowedSettings)) {
      setPatch[`settings.${key}`] = value;
    }
  }

  const updated = await WorkspaceModel.findByIdAndUpdate(
    workspaceId,
    { $set: setPatch },
    { new: true, runValidators: true },
  ).lean();

  if (!updated) {
    throw new AppError('Workspace not found', 404, { code: 'WORKSPACE_NOT_FOUND' });
  }

  await AuditLogModel.create({
    workspaceId,
    performedBy: actorId,
    action: 'workspace.updated',
    resourceType: 'workspace',
    resourceId: workspaceId,
    metadata: { updatedFields: Object.keys(setPatch) },
  });

  return toWorkspaceSummary(updated, role);
}

export async function listWorkspaceMembers(
  workspaceId: Types.ObjectId,
): Promise<WorkspaceMemberInfo[]> {
  const memberships = await WorkspaceMemberModel.find({ workspaceId }).sort({ joinedAt: 1 }).lean();

  const userIds = memberships.map((m) => m.userId);
  const users = await UserModel.find({ _id: { $in: userIds } })
    .select('name email avatar')
    .lean();
  const userMap = new Map(users.map((u) => [String(u._id), u]));

  return memberships
    .map((m) => {
      const user = userMap.get(String(m.userId));
      if (!user) return null;
      return {
        id: String(m._id),
        userId: String(m.userId),
        name: user.name,
        email: user.email,
        avatar: user.avatar,
        role: m.role,
        joinedAt: m.joinedAt,
      };
    })
    .filter((item): item is WorkspaceMemberInfo => item !== null);
}

export interface WorkspaceDashboardSummary {
  workspaceId: string;
  range: '1h' | '24h' | '7d' | '30d';
  metrics: {
    totalMonitors: number;
    operationalMonitors: number;
    overallUptimePercent: number | null;
    avgResponseTimeMs: number | null;
    activeIncidents: number;
    errorRatePercent: number | null;
  };
  statusDistribution: {
    operational: number;
    degraded: number;
    down: number;
    pending: number;
    paused: number;
  };
  hasMeasurements: boolean;
  recentMonitors: Array<{
    id: string;
    name: string;
    url: string;
    method: string;
    status: string;
    lastResponseTimeMs: number | null;
    lastCheckedAt: Date | null;
    uptimePercent: number | null;
  }>;
  recentIncidents: Array<{
    id: string;
    title: string;
    monitorName: string;
    severity: string;
    status: string;
    startedAt: Date;
  }>;
}

export async function getWorkspaceDashboardSummary(
  workspaceId: Types.ObjectId,
  range: '1h' | '24h' | '7d' | '30d' = '24h',
): Promise<WorkspaceDashboardSummary> {
  const [monitorStatusCounts, activeIncidentCount, recentMonitorsRaw, recentIncidentsRaw] =
    await Promise.all([
      MonitorModel.aggregate<{ _id: string; count: number }>([
        { $match: { workspaceId, deletedAt: null } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      IncidentModel.countDocuments({
        workspaceId,
        status: { $nin: ['resolved', 'closed'] },
      }),
      MonitorModel.find({ workspaceId, deletedAt: null })
        .sort({ updatedAt: -1 })
        .limit(8)
        .select('name url method status lastResponseTimeMs lastCheckedAt')
        .lean(),
      IncidentModel.find({ workspaceId })
        .sort({ startedAt: -1 })
        .limit(6)
        .populate<{ monitorId: { name: string } | null }>('monitorId', 'name')
        .select('title severity status startedAt monitorId')
        .lean(),
    ]);

  const statusDistribution = {
    operational: 0,
    degraded: 0,
    down: 0,
    pending: 0,
    paused: 0,
  };

  let totalMonitors = 0;
  for (const entry of monitorStatusCounts) {
    totalMonitors += entry.count;
    if (entry._id in statusDistribution) {
      statusDistribution[entry._id as keyof typeof statusDistribution] = entry.count;
    }
  }

  const uptime = await getUptime24h(workspaceId, recentMonitorsRaw);
  const measuredLatencies = recentMonitorsRaw
    .map((m) => m.lastResponseTimeMs)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const avgResponseTimeMs =
    measuredLatencies.length > 0
      ? Math.round(measuredLatencies.reduce((sum, v) => sum + v, 0) / measuredLatencies.length)
      : null;

  return {
    workspaceId: String(workspaceId),
    range,
    metrics: {
      totalMonitors,
      operationalMonitors: statusDistribution.operational,
      // Continuous uptime & error rate require recurring scheduled monitoring (Phase 6).
      overallUptimePercent: null,
      avgResponseTimeMs,
      activeIncidents: activeIncidentCount,
      errorRatePercent: null,
    },
    statusDistribution,
    hasMeasurements: measuredLatencies.length > 0,
    recentMonitors: recentMonitorsRaw.map((m) => ({
      id: String(m._id),
      name: m.name,
      url: m.url,
      method: m.method,
      status: m.status,
      lastResponseTimeMs: m.lastResponseTimeMs,
      lastCheckedAt: m.lastCheckedAt,
      uptimePercent: uptime.get(String(m._id)) ?? null,
    })),
    recentIncidents: recentIncidentsRaw.map((inc) => ({
      id: String(inc._id),
      title: inc.title,
      monitorName: inc.monitorId?.name ?? 'Unknown monitor',
      severity: inc.severity,
      status: inc.status,
      startedAt: inc.startedAt,
    })),
  };
}
