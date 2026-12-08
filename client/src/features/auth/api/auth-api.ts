import type {
  ChangePasswordRequest,
  LoginRequest,
  LoginResponseData,
  RefreshRequest,
  SetSigningPinRequest,
  SigningPinStatusData,
  UnlockSessionRequest,
} from '@pharmaqms/shared';
import { apiClient } from '../../../lib/api-client';

export async function loginRequest(payload: LoginRequest): Promise<LoginResponseData> {
  const response = await apiClient.post('/auth/login', payload);
  return response.data.data;
}

export async function refreshRequest(payload: RefreshRequest): Promise<LoginResponseData> {
  const response = await apiClient.post('/auth/refresh', payload);
  return response.data.data;
}

// PLT-1 (SPEC.md §5.3): change one's own password (also how an expired or temporary one is replaced).
export async function changePasswordRequest(payload: ChangePasswordRequest): Promise<void> {
  await apiClient.post('/auth/change-password', payload);
}

// PLT-1 (SPEC.md §5.3/§7.3): resume an idle-locked session on a remembered device.
export async function unlockSession(credential: string): Promise<void> {
  const payload: UnlockSessionRequest = { credential };
  await apiClient.post('/auth/unlock', payload);
}

// PLT-3 (SPEC.md §5.2): the signed-in user's own signing PIN.
export async function fetchSigningPinStatus(): Promise<SigningPinStatusData> {
  const response = await apiClient.get('/auth/signing-pin');
  return response.data.data;
}

export async function setSigningPin(payload: SetSigningPinRequest): Promise<SigningPinStatusData> {
  const response = await apiClient.post('/auth/signing-pin', payload);
  return response.data.data;
}

// PLT-1 (SPEC.md §5.3): real user activity that made no API call (reading, scrolling) — keeps the
// server-side session from idling out while someone is genuinely working.
export async function sendHeartbeat(): Promise<void> {
  try {
    await apiClient.post('/auth/heartbeat');
  } catch {
    // A locked/ended session is handled by the api-client session events.
  }
}

// PLT-1: end this session on the server (best effort — the client signs out locally regardless).
export async function logoutRequest(): Promise<void> {
  try {
    await apiClient.post('/auth/logout');
  } catch {
    // Already expired / offline: nothing more to end.
  }
}
