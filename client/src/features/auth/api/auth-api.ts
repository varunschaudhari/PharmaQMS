import type { LoginRequest, LoginResponseData, RefreshRequest, UnlockSessionRequest } from '@pharmaqms/shared';
import { apiClient } from '../../../lib/api-client';

export async function loginRequest(payload: LoginRequest): Promise<LoginResponseData> {
  const response = await apiClient.post('/auth/login', payload);
  return response.data.data;
}

export async function refreshRequest(payload: RefreshRequest): Promise<LoginResponseData> {
  const response = await apiClient.post('/auth/refresh', payload);
  return response.data.data;
}

// PLT-1 (SPEC.md §5.3/§7.3): resume an idle-locked session on a remembered device.
export async function unlockSession(credential: string): Promise<void> {
  const payload: UnlockSessionRequest = { credential };
  await apiClient.post('/auth/unlock', payload);
}
