import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { API_BASE_URL } from './apiClient';
import { clearAuthSession, setAuthSession } from '../store/authSlice';
import { store } from '../store';
import type { ApiErrorPayload, AuthResponse } from '../types/auth';

interface RetriableConfig extends InternalAxiosRequestConfig {
  _retry?: boolean;
}

const SKIP_REFRESH_PATHS = [
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/logout',
  '/auth/forgot-password',
  '/auth/reset-password',
];

export const axiosClient = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    // Custom CSRF defense header verified by backend on cookie-authenticated endpoints.
    'X-Requested-With': 'APIWatchPro',
  },
});

let inFlightRefresh: Promise<string | null> | null = null;

/**
 * Executes at most ONE concurrent refresh request. Subsequent 401 callers await the
 * same promise so refresh token rotation never triggers false reuse detection.
 */
export async function refreshAccessTokenOnce(): Promise<string | null> {
  if (inFlightRefresh) {
    return inFlightRefresh;
  }

  const previousToken = store.getState().auth.accessToken;
  inFlightRefresh = (async () => {
    try {
      const response = await axios.post<AuthResponse>(
        `${API_BASE_URL}/auth/refresh`,
        {},
        {
          withCredentials: true,
          headers: {
            Accept: 'application/json',
            'X-Requested-With': 'APIWatchPro',
          },
        },
      );

      if (store.getState().auth.accessToken !== previousToken) return null;
      store.dispatch(setAuthSession(response.data));
      return response.data.accessToken;
    } catch {
      if (store.getState().auth.accessToken !== previousToken) return null;
      store.dispatch(clearAuthSession({ expired: true }));
      return null;
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

axiosClient.interceptors.request.use((config) => {
  const token = store.getState().auth.accessToken;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

axiosClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<ApiErrorPayload>) => {
    const originalRequest = error.config as RetriableConfig | undefined;
    const status = error.response?.status;
    const requestUrl = originalRequest?.url ?? '';

    const shouldSkip = SKIP_REFRESH_PATHS.some((path) => requestUrl.includes(path));

    if (status === 401 && originalRequest && !originalRequest._retry && !shouldSkip) {
      originalRequest._retry = true;
      const current = store.getState().auth.accessToken;
      if (!current) return Promise.reject(error);
      const newToken =
        originalRequest.headers.Authorization !== 'Bearer ' + current
          ? current
          : await refreshAccessTokenOnce();

      if (newToken) {
        originalRequest.headers.Authorization = `Bearer ${newToken}`;
        return axiosClient(originalRequest);
      }
    }

    return Promise.reject(error);
  },
);

export function extractApiErrorMessage(error: unknown, fallback = 'Something went wrong.'): string {
  if (axios.isAxiosError<ApiErrorPayload>(error)) {
    const payload = error.response?.data;
    if (payload?.message) {
      return payload.message;
    }
    if (error.message === 'Network Error') {
      return 'Unable to reach the server. Please verify the backend is running.';
    }
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}
