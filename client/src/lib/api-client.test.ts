import axios, { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from './api-client';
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
