import type {
  ManualCheckResult,
  MonitorDTO,
  MonitorListResponse,
  MonitorLogsResponse,
  MonitorMutationPayload,
} from '../types/monitor';
import { axiosClient } from './axiosClient';

export interface ListMonitorsParams {
  workspaceId: string;
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
  method?: string;
  tag?: string;
  sortBy?: 'name' | 'createdAt' | 'responseTime';
  sortOrder?: 'asc' | 'desc';
}

export async function listMonitorsRequest(
  params: ListMonitorsParams,
): Promise<MonitorListResponse> {
  const { data } = await axiosClient.get<MonitorListResponse>('/monitors', { params });
  return data;
}

export async function getMonitorRequest(id: string): Promise<MonitorDTO> {
  const { data } = await axiosClient.get<{ monitor: MonitorDTO }>(`/monitors/${id}`);
  return data.monitor;
}

export async function createMonitorRequest(payload: MonitorMutationPayload): Promise<MonitorDTO> {
  const { data } = await axiosClient.post<{ monitor: MonitorDTO }>('/monitors', payload);
  return data.monitor;
}

export async function updateMonitorRequest(
  id: string,
  payload: Partial<MonitorMutationPayload>,
): Promise<MonitorDTO> {
  const { data } = await axiosClient.patch<{ monitor: MonitorDTO }>(`/monitors/${id}`, payload);
  return data.monitor;
}

export async function deleteMonitorRequest(id: string): Promise<void> {
  await axiosClient.delete(`/monitors/${id}`);
}

export async function pauseMonitorRequest(id: string): Promise<MonitorDTO> {
  const { data } = await axiosClient.post<{ monitor: MonitorDTO }>(`/monitors/${id}/pause`);
  return data.monitor;
}

export async function resumeMonitorRequest(id: string): Promise<MonitorDTO> {
  const { data } = await axiosClient.post<{ monitor: MonitorDTO }>(`/monitors/${id}/resume`);
  return data.monitor;
}

export async function runManualCheckRequest(id: string): Promise<ManualCheckResult> {
  const { data } = await axiosClient.post<{ result: ManualCheckResult }>(`/monitors/${id}/check`);
  return data.result;
}

export async function listMonitorLogsRequest(
  id: string,
  page = 1,
  limit = 20,
): Promise<MonitorLogsResponse> {
  const { data } = await axiosClient.get<MonitorLogsResponse>(`/monitors/${id}/logs`, {
    params: { page, limit },
  });
  return data;
}
