import type { WorkspaceMemberInfo, WorkspaceSummary } from '../types/auth';
import { axiosClient } from './axiosClient';

export interface CreateWorkspacePayload {
  name: string;
  description?: string;
  slug?: string;
}

export interface UpdateWorkspacePayload {
  name?: string;
  description?: string;
}

export async function createWorkspaceRequest(
  payload: CreateWorkspacePayload,
): Promise<WorkspaceSummary> {
  const { data } = await axiosClient.post<{ workspace: WorkspaceSummary }>('/workspaces', payload);
  return data.workspace;
}

export async function listWorkspacesRequest(): Promise<WorkspaceSummary[]> {
  const { data } = await axiosClient.get<{ workspaces: WorkspaceSummary[] }>('/workspaces');
  return data.workspaces;
}

export async function getWorkspaceRequest(id: string): Promise<WorkspaceSummary> {
  const { data } = await axiosClient.get<{ workspace: WorkspaceSummary }>(`/workspaces/${id}`);
  return data.workspace;
}

export async function updateWorkspaceRequest(
  id: string,
  payload: UpdateWorkspacePayload,
): Promise<WorkspaceSummary> {
  const { data } = await axiosClient.patch<{ workspace: WorkspaceSummary }>(
    `/workspaces/${id}`,
    payload,
  );
  return data.workspace;
}

export async function listWorkspaceMembersRequest(id: string): Promise<WorkspaceMemberInfo[]> {
  const { data } = await axiosClient.get<{ members: WorkspaceMemberInfo[] }>(
    `/workspaces/${id}/members`,
  );
  return data.members;
}
