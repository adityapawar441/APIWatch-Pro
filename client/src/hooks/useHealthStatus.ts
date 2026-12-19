import { useEffect, useState } from 'react';
import { fetchHealthStatus } from '../services/healthService';
import type { HealthCheckResponse } from '../types/health';

export interface HealthState {
  loading: boolean;
  connected: boolean;
  data: HealthCheckResponse | null;
  error: string | null;
}

export function useHealthStatus(): HealthState {
  const [state, setState] = useState<HealthState>({
    loading: true,
    connected: false,
    data: null,
    error: null,
  });

  useEffect(() => {
    const controller = new AbortController();

    async function checkHealth() {
      try {
        const data = await fetchHealthStatus(controller.signal);
        setState({
          loading: false,
          connected: true,
          data,
          error: null,
        });
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        const message = err instanceof Error ? err.message : 'Unable to reach backend API';
        setState({
          loading: false,
          connected: false,
          data: null,
          error: message,
        });
      }
    }

    void checkHealth();

    return () => {
      controller.abort();
    };
  }, []);

  return state;
}
