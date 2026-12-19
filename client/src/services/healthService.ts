import type { HealthCheckResponse } from '../types/health';
import { apiRequest } from './apiClient';

export function fetchHealthStatus(signal?: AbortSignal): Promise<HealthCheckResponse> {
  return apiRequest<HealthCheckResponse>('/health', { signal });
}
