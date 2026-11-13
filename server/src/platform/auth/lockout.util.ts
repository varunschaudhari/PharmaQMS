import type { UserDocument } from './schemas/user.schema';

// PLT-1 (SPEC.md §5.3): the one account-lockout implementation, shared by login (AuthService) and
// re-authentication (ReauthenticationService) so both count toward the SAME consecutive-failure
// limit — two copies of lockout logic could silently drift apart.
export interface LockoutPolicy {
  maxAttempts: number;
  durationMinutes: number;
}

export interface LockoutSnapshot {
  failedLoginAttempts: number;
  lockedUntil: string | null;
  // Lets a snapshot be passed straight into AuditService.record()'s before/after records.
  [key: string]: unknown;
}

export function lockoutSnapshot(user: UserDocument): LockoutSnapshot {
  return {
    failedLoginAttempts: user.failedLoginAttempts,
    lockedUntil: user.lockedUntil ? user.lockedUntil.toISOString() : null,
  };
}

export function isLocked(user: UserDocument, now: number = Date.now()): boolean {
  return Boolean(user.lockedUntil && user.lockedUntil.getTime() > now);
}

// Increments the consecutive-failure counter and locks the account once the limit is reached.
// Returns true when THIS failure set a new lock. Compares the lock timestamp itself rather than
// "was lockedUntil null before" — an EXPIRED lock leaves its old date in place until the next
// successful sign-in, so a null check would misreport a re-lock as a plain failure.
export async function registerFailedAttempt(user: UserDocument, policy: LockoutPolicy): Promise<boolean> {
  const previousLock = user.lockedUntil ? user.lockedUntil.getTime() : null;
  user.failedLoginAttempts += 1;
  if (user.failedLoginAttempts >= policy.maxAttempts) {
    user.lockedUntil = new Date(Date.now() + policy.durationMinutes * 60_000);
    // Invalidate any outstanding refresh tokens once an account is locked.
    user.tokenVersion += 1;
  }
  await user.save();
  return user.lockedUntil !== null && user.lockedUntil.getTime() !== previousLock;
}
