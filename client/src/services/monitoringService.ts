import type { DateRangeOption } from '../types/dashboard';
import type {
  MonitorMetricsResponse,
  MonitorScheduleInfo,
  MonitoringHealthResponse,
  MonitoringSummaryResponse,
} from '../types/monitoring';
import { axiosClient } from './axiosClient';

export async function fetchMonitoringHealth(
  workspaceId: string,
): Promise<MonitoringHealthResponse> {
  const { data } = await axiosClient.get<MonitoringHealthResponse>('/monitoring/health', {
    params: { workspaceId },
  });
  return data;
}

export async function fetchMonitoringSummary(
  workspaceId: string,
  range: DateRangeOption,
): Promise<MonitoringSummaryResponse> {
  const { data } = await axiosClient.get<{ summary: MonitoringSummaryResponse }>(
    '/monitoring/summary',
    { params: { workspaceId, range } },
  );
  return data.summary;
}

export async function fetchMonitorSchedule(monitorId: string): Promise<MonitorScheduleInfo> {
  const { data } = await axiosClient.get<{ schedule: MonitorScheduleInfo }>(
    `/monitors/${monitorId}/schedule`,
  );
  return data.schedule;
}

export async function fetchMonitorMetrics(
  monitorId: string,
  range: DateRangeOption = '24h',
): Promise<MonitorMetricsResponse> {
  const { data } = await axiosClient.get<{ metrics: MonitorMetricsResponse }>(
    `/monitors/${monitorId}/metrics`,
    { params: { range } },
  );
  return data.metrics;
}
