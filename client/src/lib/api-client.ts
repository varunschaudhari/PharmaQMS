import axios, { type AxiosRequestConfig } from 'axios';
import { clearTokens, getAccessToken, getRefreshToken, setTokens } from './token-storage';

const AUTH_ENDPOINTS = ['/auth/login', '/auth/refresh'];

// PLT-1 / PLT-3: a 401 carrying one of these codes means "the credential you just typed is wrong"
// (e-signature challenge, session unlock, change password) — an answer, not an expired session.
// Refreshing and replaying it would submit the same wrong password a second time and double-count
// it toward account lockout (SPEC.md §5.3).
const CREDENTIAL_ERROR_CODES = new Set(['AUTH_INVALID_CREDENTIALS', 'AUTH_ACCOUNT_LOCKED']);

// PLT-1 (SPEC.md §5.3/§7.3): the server enforces idle sessions. These events let the idle guard
// react immediately — show the lock screen, or sign out — whichever request first hears about it.
export const SESSION_LOCKED_EVENT = 'pharmaqms:session-locked';
export const SESSION_ENDED_EVENT = 'pharmaqms:session-ended';
// PLT-1 (SPEC.md §5.3): the server refuses everything until the password is changed.
export const PASSWORD_CHANGE_REQUIRED_EVENT = 'pharmaqms:password-change-required';

function errorCodeOf(error: unknown): string | undefined {
  const code = (error as { response?: { data?: { error?: { code?: unknown } } } }).response?.data?.error?.code;
  return typeof code === 'string' ? code : undefined;
}

export const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api/v1',
});

apiClient.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

interface RetryableRequestConfig extends AxiosRequestConfig {
  _retry?: boolean;
}

// Shared across concurrent 401s so a burst of requests triggers exactly one refresh call.
let refreshPromise: Promise<string> | null = null;

apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config as RetryableRequestConfig | undefined;
    const isAuthEndpoint = AUTH_ENDPOINTS.some((path) => originalRequest?.url?.includes(path));

    const code = errorCodeOf(error);
    if (code === 'SESSION_LOCKED') {
      window.dispatchEvent(new Event(SESSION_LOCKED_EVENT));
      return Promise.reject(error);
    }
    if (code === 'SESSION_EXPIRED' || code === 'AUTH_ACCOUNT_INACTIVE') {
      // An ended session (or a deactivated account) can't be refreshed back to life — sign out.
      window.dispatchEvent(new Event(SESSION_ENDED_EVENT));
      return Promise.reject(error);
    }
    if (code === 'PASSWORD_CHANGE_REQUIRED') {
      window.dispatchEvent(new Event(PASSWORD_CHANGE_REQUIRED_EVENT));
      return Promise.reject(error);
    }
    const isCredentialError = CREDENTIAL_ERROR_CODES.has(code ?? '');

    if (error.response?.status !== 401 || !originalRequest || originalRequest._retry || isAuthEndpoint || isCredentialError) {
      return Promise.reject(error);
    }

    const refreshToken = getRefreshToken();
    if (!refreshToken) {
      clearTokens();
      return Promise.reject(error);
    }

    originalRequest._retry = true;

    try {
      if (!refreshPromise) {
        refreshPromise = axios
          .post(`${apiClient.defaults.baseURL}/auth/refresh`, { refreshToken })
          .then((response) => {
            const tokens = response.data.data.tokens;
            setTokens(tokens);
            return tokens.accessToken as string;
          })
          .finally(() => {
            refreshPromise = null;
          });
      }
      const newAccessToken = await refreshPromise;
      originalRequest.headers = { ...originalRequest.headers, Authorization: `Bearer ${newAccessToken}` };
      return apiClient(originalRequest);
    } catch (refreshError) {
      clearTokens();
      // The session can't continue (ended, idle-expired, or revoked) — let the UI sign out.
      window.dispatchEvent(new Event(SESSION_ENDED_EVENT));
      return Promise.reject(refreshError);
    }
  },
);
