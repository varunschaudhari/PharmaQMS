import { Lock } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/form-controls';
import { logoutRequest, sendHeartbeat, unlockSession } from '../features/auth/api/auth-api';
import { useAuth } from '../features/auth/context/auth-context';
import { SESSION_ENDED_EVENT, SESSION_LOCKED_EVENT } from '../lib/api-client';
import { extractErrorMessage } from '../lib/api-error';
import {
  clearSessionActivity,
  currentSessionPolicy,
  evaluateIdle,
  isSessionLocked,
  lastActivityAt,
  recordActivity,
  setSessionLocked,
} from '../lib/session-activity';

const CHECK_INTERVAL_MS = 15_000;
const ACTIVITY_THROTTLE_MS = 5_000;
// The server records activity at most once a minute, so heartbeats more often than that are waste.
const HEARTBEAT_INTERVAL_MS = 60_000;
const ACTIVITY_EVENTS = ['mousedown', 'mousemove', 'keydown', 'touchstart', 'wheel', 'scroll'] as const;

function errorCodeOf(error: unknown): string | undefined {
  const code = (error as { response?: { data?: { error?: { code?: unknown } } } }).response?.data?.error?.code;
  return typeof code === 'string' ? code : undefined;
}

// PLT-1 (SPEC.md §5.3 + §7.3): a normal session is signed out after the tenant's idle limit; a
// remembered (registered shop-floor) device keeps its session but locks, so the next person at a
// shared device can't act as the previous user. Mounted once, inside the router, for both the
// desktop and the mobile /s/ shells.
export function IdleSessionGuard() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [locked, setLocked] = useState(() => isSessionLocked());

  const signingOut = useRef(false);
  const signOut = useCallback(
    async (reason: 'idle' | 'switch' | 'locked') => {
      if (signingOut.current) return;
      signingOut.current = true;
      const target = encodeURIComponent(location.pathname + location.search);
      // PLT-1: end the server-side session BEFORE dropping the tokens (best effort — it may already
      // have ended), so a Switch user can never leave the previous user's session alive.
      await logoutRequest();
      signingOut.current = false;
      clearSessionActivity();
      logout();
      setLocked(false);
      const reasonParam = reason === 'switch' ? '' : `reason=${reason}&`;
      navigate(`/login?${reasonParam}redirect=${target}`, { replace: true });
    },
    [location.pathname, location.search, logout, navigate],
  );

  useEffect(() => {
    if (!user) return undefined;
    if (lastActivityAt() === null) recordActivity();

    let lastRecorded = 0;
    let lastHeartbeat = Date.now();
    function onActivity(): void {
      const now = Date.now();
      // While locked, activity must NOT count — only the password (or Switch user) ends a lock.
      if (isSessionLocked() || now - lastRecorded < ACTIVITY_THROTTLE_MS) return;
      lastRecorded = now;
      recordActivity(now);
      // PLT-1: tell the server, which is what actually enforces idle logout / lock.
      if (now - lastHeartbeat >= HEARTBEAT_INTERVAL_MS) {
        lastHeartbeat = now;
        void sendHeartbeat();
      }
    }

    // The server decided first (another tab, a request after sleep, …) — follow it.
    function onServerLocked(): void {
      setSessionLocked(true);
      setLocked(true);
    }
    function onServerEnded(): void {
      void signOut('idle');
    }

    function check(): void {
      const policy = currentSessionPolicy();
      if (!policy) return;
      if (isSessionLocked()) {
        setLocked(true);
        return;
      }
      const outcome = evaluateIdle(policy, lastActivityAt() ?? Date.now(), Date.now());
      if (outcome === 'lock') {
        setSessionLocked(true);
        setLocked(true);
      } else if (outcome === 'logout') {
        void signOut('idle');
      }
    }

    ACTIVITY_EVENTS.forEach((type) => window.addEventListener(type, onActivity, { passive: true }));
    document.addEventListener('visibilitychange', check);
    window.addEventListener(SESSION_LOCKED_EVENT, onServerLocked);
    window.addEventListener(SESSION_ENDED_EVENT, onServerEnded);
    const interval = window.setInterval(check, CHECK_INTERVAL_MS);
    check();
    return () => {
      ACTIVITY_EVENTS.forEach((type) => window.removeEventListener(type, onActivity));
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener(SESSION_LOCKED_EVENT, onServerLocked);
      window.removeEventListener(SESSION_ENDED_EVENT, onServerEnded);
      window.clearInterval(interval);
    };
  }, [user, signOut]);

  if (!user || !locked) return null;

  return (
    <LockScreen
      fullName={user.fullName}
      onUnlocked={() => {
        setSessionLocked(false);
        recordActivity();
        setLocked(false);
      }}
      onSwitchUser={() => void signOut('switch')}
      onAccountLocked={() => void signOut('locked')}
    />
  );
}

interface LockScreenProps {
  fullName: string;
  onUnlocked: () => void;
  onSwitchUser: () => void;
  onAccountLocked: () => void;
}

function LockScreen({ fullName, onUnlocked, onSwitchUser, onAccountLocked }: LockScreenProps) {
  const [credential, setCredential] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      await unlockSession(credential);
      onUnlocked();
    } catch (err) {
      if (errorCodeOf(err) === 'AUTH_ACCOUNT_LOCKED') {
        onAccountLocked();
        return;
      }
      setError(extractErrorMessage(err) ?? 'Unlock failed. Please try again.');
      setCredential('');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="session-locked-title"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-neutral-950/90 p-4"
    >
      <form onSubmit={handleSubmit} className="w-full max-w-sm space-y-4 rounded-lg bg-surface p-6 shadow-lg">
        <div className="flex items-center gap-2">
          <Lock className="h-5 w-5 text-neutral-500" aria-hidden="true" />
          <h2 id="session-locked-title" className="text-base font-semibold text-neutral-900">
            Session locked
          </h2>
        </div>
        <p className="text-sm text-neutral-600">
          This device was idle. Logged in as <strong>{fullName}</strong> — enter your password to continue, or switch user.
        </p>
        <div>
          <label htmlFor="unlock-credential" className="block text-sm font-medium text-neutral-700">
            Password
          </label>
          <Input
            id="unlock-credential"
            type="password"
            required
            autoFocus
            autoComplete="current-password"
            value={credential}
            onChange={(event) => setCredential(event.target.value)}
            className="mt-1"
          />
        </div>
        {error && <p className="text-sm text-danger-600">{error}</p>}
        <div className="flex justify-between gap-2">
          <Button type="button" variant="secondary" onClick={onSwitchUser} disabled={isSubmitting}>
            Switch user
          </Button>
          <Button type="submit" variant="primary" disabled={!credential} isLoading={isSubmitting}>
            Unlock
          </Button>
        </div>
      </form>
    </div>
  );
}
