import type { AuthResponse, MeResponse } from '../types/auth';
import { axiosClient } from './axiosClient';

export interface RegisterPayload {
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
  acceptTerms: boolean;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface ForgotPasswordPayload {
  email: string;
}

export interface ResetPasswordPayload {
  token: string;
  password: string;
  confirmPassword: string;
}

export async function registerRequest(payload: RegisterPayload): Promise<AuthResponse> {
  const { data } = await axiosClient.post<AuthResponse>('/auth/register', payload);
  return data;
}

export async function loginRequest(payload: LoginPayload): Promise<AuthResponse> {
  const { data } = await axiosClient.post<AuthResponse>('/auth/login', payload);
  return data;
}

export async function logoutRequest(): Promise<void> {
  await axiosClient.post('/auth/logout', {});
}

export async function logoutAllRequest(): Promise<void> {
  await axiosClient.post('/auth/logout-all', {});
}

export async function fetchMeRequest(): Promise<MeResponse> {
  const { data } = await axiosClient.get<MeResponse>('/auth/me');
  return data;
}

export async function forgotPasswordRequest(
  payload: ForgotPasswordPayload,
): Promise<{ message: string }> {
  const { data } = await axiosClient.post<{ message: string }>('/auth/forgot-password', payload);
  return data;
}

export async function resetPasswordRequest(
  payload: ResetPasswordPayload,
): Promise<{ message: string }> {
  const { data } = await axiosClient.post<{ message: string }>('/auth/reset-password', payload);
  return data;
}
