import type { NextFunction, Request, Response } from 'express';
import {
  createWorkspace,
  getWorkspaceDashboardSummary,
  getWorkspaceDetails,
  listUserWorkspaces,
  listWorkspaceMembers,
  updateWorkspace,
} from '../services/workspaceService.js';
import type {
  CreateWorkspaceInput,
  UpdateWorkspaceInput,
} from '../validators/workspaceValidators.js';

export async function create(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const workspace = await createWorkspace(req.auth!.user._id, req.body as CreateWorkspaceInput);
    res.status(201).json({ workspace });
  } catch (error) {
    next(error);
  }
}

export async function list(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const workspaces = await listUserWorkspaces(req.auth!.user._id);
    res.status(200).json({ workspaces });
  } catch (error) {
    next(error);
  }
}

export async function getById(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const ctx = req.workspaceContext!;
    const workspace = getWorkspaceDetails(ctx.workspace, ctx.role);
    res.status(200).json({ workspace });
  } catch (error) {
    next(error);
  }
}

export async function update(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const ctx = req.workspaceContext!;
    const workspace = await updateWorkspace(
      ctx.workspace._id,
      req.auth!.user._id,
      ctx.role,
      req.body as UpdateWorkspaceInput,
    );
    res.status(200).json({ workspace });
  } catch (error) {
    next(error);
  }
}

export async function listMembers(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const ctx = req.workspaceContext!;
    const members = await listWorkspaceMembers(ctx.workspace._id);
    res.status(200).json({ members });
  } catch (error) {
    next(error);
  }
}

const VALID_RANGES = new Set(['1h', '24h', '7d', '30d']);

export async function getSummary(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const ctx = req.workspaceContext!;
    const rawRange = typeof req.query.range === 'string' ? req.query.range : '24h';
    const range = (VALID_RANGES.has(rawRange) ? rawRange : '24h') as '1h' | '24h' | '7d' | '30d';
    const summary = await getWorkspaceDashboardSummary(ctx.workspace._id, range);
    res.status(200).json({ summary });
  } catch (error) {
    next(error);
  }
}
