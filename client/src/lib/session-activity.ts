import type { AccessTokenPayload, SessionPolicyClaims } from '@pharmaqms/shared';
import { decodeJwt } from './jwt';
import { getAccessToken } from './token-storage';

// PLT-1 (SPEC.md §5.3 "session timeout configurable (shorter on shared devices)" + §7.3 "session
// persists on registered devices"): idle-session bookkeeping. Kept in localStorage so activity in
// any tab of this browser keeps the session alive, and a lock survives a page reload (otherwise a
// reload would be a trivial way past the lock screen).

const LAST_ACTIVITY_KEY = 'pharmaqms.lastActivityAt';
const LOCKED_KEY = 'pharmaqms.sessionLocked';

// Mirrors the server-side defaults (tenant schema): used only for tokens minted before the
// `session` claim existed.
const DEFAULT_POLICY: SessionPolicyClaims = { remembered: false, idleLogoutMinutes: 15, idleLockMinutes: 5 };

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage unavailable (private mode): the in-memory guard still enforces within this tab.
  }
}

export function currentSessionPolicy(): SessionPolicyClaims | null {
  const token = getAccessToken();
  if (!token) return null;
  try {
    return decodeJwt<AccessTokenPayload>(token).session ?? DEFAULT_POLICY;
  } catch {
    return null;
  }
}

export function recordActivity(now: number = Date.now()): void {
  safeSet(LAST_ACTIVITY_KEY, String(now));
}

export function lastActivityAt(): number | null {
  const raw = safeGet(LAST_ACTIVITY_KEY);
  const value = raw === null ? NaN : Number(raw);
  return Number.isFinite(value) ? value : null;
}

export function isSessionLocked(): boolean {
  return safeGet(LOCKED_KEY) === '1';
}

export function setSessionLocked(locked: boolean): void {
  safeSet(LOCKED_KEY, locked ? '1' : null);
}

export function clearSessionActivity(): void {
  safeSet(LAST_ACTIVITY_KEY, null);
  safeSet(LOCKED_KEY, null);
}

export type IdleOutcome = 'active' | 'lock' | 'logout';

// Pure decision used by the guard (and unit-tested directly): a remembered device locks, any other
// session logs out, once its own idle limit has passed.
export function evaluateIdle(policy: SessionPolicyClaims, lastActivity: number, now: number): IdleOutcome {
  const idleMs = now - lastActivity;
  if (policy.remembered) {
    return idleMs >= policy.idleLockMinutes * 60_000 ? 'lock' : 'active';
  }
  return idleMs >= policy.idleLogoutMinutes * 60_000 ? 'logout' : 'active';
}
