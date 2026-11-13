import axios, { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient, SESSION_ENDED_EVENT, SESSION_LOCKED_EVENT } from './api-client';
import { setTokens } from './token-storage';

function rejectWith(config: InternalAxiosRequestConfig, status: number, code: string): Promise<never> {
  const response = { status, data: { error: { code, message: code } }, statusText: '', headers: {}, config } as AxiosResponse;
  return Promise.reject(new AxiosError(code, String(status), config, undefined, response));
}

describe('PLT-1 PLT-3 apiClient 401 handling', () => {
  const originalAdapter = apiClient.defaults.adapter;

  beforeEach(() => {
    setTokens({ accessToken: 'access-1', refreshToken: 'refresh-1' });
  });

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('PLT-3: a wrong signature password (AUTH_INVALID_CREDENTIALS) is not refreshed and replayed, so it counts once toward lockout', async () => {
    const adapter = vi.fn((config: InternalAxiosRequestConfig) => rejectWith(config, 401, 'AUTH_INVALID_CREDENTIALS'));
    apiClient.defaults.adapter = adapter;
    const refresh = vi.spyOn(axios, 'post');

    await expect(apiClient.post('/esign/challenge', { credential: 'wrong' })).rejects.toBeInstanceOf(AxiosError);

    expect(adapter).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('PLT-1 (SPEC §7.3): a server idle-lock (423 SESSION_LOCKED) raises the lock event and is not retried', async () => {
    const adapter = vi.fn((config: InternalAxiosRequestConfig) => rejectWith(config, 423, 'SESSION_LOCKED'));
    apiClient.defaults.adapter = adapter;
    const onLocked = vi.fn();
    window.addEventListener(SESSION_LOCKED_EVENT, onLocked);

    await expect(apiClient.get('/documents')).rejects.toBeInstanceOf(AxiosError);

    expect(onLocked).toHaveBeenCalledTimes(1);
    expect(adapter).toHaveBeenCalledTimes(1);
    window.removeEventListener(SESSION_LOCKED_EVENT, onLocked);
  });

  it('PLT-1 (SPEC §5.3): an ended session (SESSION_EXPIRED) raises the session-ended event instead of trying to refresh', async () => {
    apiClient.defaults.adapter = vi.fn((config: InternalAxiosRequestConfig) => rejectWith(config, 401, 'SESSION_EXPIRED'));
    const refresh = vi.spyOn(axios, 'post');
    const onEnded = vi.fn();
    window.addEventListener(SESSION_ENDED_EVENT, onEnded);

    await expect(apiClient.get('/documents')).rejects.toBeInstanceOf(AxiosError);

    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
    window.removeEventListener(SESSION_ENDED_EVENT, onEnded);
  });

  it('PLT-1: an expired session (UNAUTHENTICATED) is still refreshed and the request retried once', async () => {
    let calls = 0;
    apiClient.defaults.adapter = vi.fn((config: InternalAxiosRequestConfig) => {
      calls += 1;
      if (calls === 1) return rejectWith(config, 401, 'UNAUTHENTICATED');
      return Promise.resolve({ status: 200, data: { data: 'ok' }, statusText: 'OK', headers: {}, config } as AxiosResponse);
    });
    vi.spyOn(axios, 'post').mockResolvedValue({ data: { data: { tokens: { accessToken: 'access-2', refreshToken: 'refresh-2' } } } });

    const response = await apiClient.get('/documents');

    expect(response.data).toEqual({ data: 'ok' });
    expect(calls).toBe(2);
  });
});
