import type { DateRangeOption, WorkspaceDashboardSummary } from '../types/dashboard';
import { axiosClient } from './axiosClient';

export async function fetchWorkspaceSummary(
  workspaceId: string,
  range: DateRangeOption,
): Promise<WorkspaceDashboardSummary> {
  const { data } = await axiosClient.get<{ summary: WorkspaceDashboardSummary }>(
    `/workspaces/${workspaceId}/summary`,
    { params: { range } },
  );
  return data.summary;
}
