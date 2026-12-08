import type { AccessTokenPayload, AuthenticatedUser } from '@pharmaqms/shared';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { PASSWORD_CHANGE_REQUIRED_EVENT } from '../../../lib/api-client';
import { decodeJwt } from '../../../lib/jwt';
import { clearSessionActivity, recordActivity } from '../../../lib/session-activity';
import { clearTokens, getAccessToken, setTokens } from '../../../lib/token-storage';
import { loginRequest } from '../api/auth-api';

interface AuthContextValue {
  user: AuthenticatedUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string, rememberDevice?: boolean) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function payloadToUser(payload: AccessTokenPayload): AuthenticatedUser {
  return {
    userId: payload.sub,
    tenantId: payload.tenantId,
    roleId: payload.roleId,
    email: payload.email,
    fullName: payload.fullName,
    permissions: payload.permissions,
    isPlatformAdmin: payload.isPlatformAdmin,
    // PLT-1 (SPEC.md §5.3): expired or temporary password — ProtectedRoute sends them to change it.
    passwordChangeRequired: payload.pcr ?? false,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const token = getAccessToken();
    if (token) {
      try {
        const payload = decodeJwt<AccessTokenPayload>(token);
        if (payload.exp && payload.exp * 1000 > Date.now()) {
          setUser(payloadToUser(payload));
        } else {
          clearTokens();
        }
      } catch {
        clearTokens();
      }
    }
    setIsLoading(false);
  }, []);

  // PLT-1: the server said the password must be changed (e.g. it expired mid-session).
  useEffect(() => {
    const onRequired = () => setUser((current) => (current ? { ...current, passwordChangeRequired: true } : current));
    window.addEventListener(PASSWORD_CHANGE_REQUIRED_EVENT, onRequired);
    return () => window.removeEventListener(PASSWORD_CHANGE_REQUIRED_EVENT, onRequired);
  }, []);

  async function login(email: string, password: string, rememberDevice = false): Promise<void> {
    // PLT-1: v1 runs single-tenant (SPEC.md §2 goal 5); tenant identification for login is
    // sourced from a build-time env var until PLT-8 adds subdomain/slug-based tenant resolution.
    const tenantId = import.meta.env.VITE_DEFAULT_TENANT_ID ?? '';
    const result = await loginRequest({ tenantId, email, password, rememberDevice });
    setTokens(result.tokens);
    // PLT-1: a fresh sign-in starts a fresh idle clock and clears any lock left by the previous
    // user of this (possibly shared) device.
    clearSessionActivity();
    recordActivity();
    setUser({ ...result.user, passwordChangeRequired: result.mustChangePassword });
  }

  function logout(): void {
    clearTokens();
    clearSessionActivity();
    setUser(null);
  }

  return (
    <AuthContext.Provider value={{ user, isAuthenticated: user !== null, isLoading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
