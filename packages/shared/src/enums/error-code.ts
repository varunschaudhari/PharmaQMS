// Stable, machine-readable error codes. The global exception filter shapes every
// error response as { error: { code, message } } — never a raw stack trace.
export enum ErrorCode {
  VALIDATION_ERROR = 'VALIDATION_ERROR',
  UNAUTHENTICATED = 'UNAUTHENTICATED',
  PERMISSION_DENIED = 'PERMISSION_DENIED',
  AUTH_INVALID_CREDENTIALS = 'AUTH_INVALID_CREDENTIALS',
  AUTH_ACCOUNT_LOCKED = 'AUTH_ACCOUNT_LOCKED',
  AUTH_ACCOUNT_INACTIVE = 'AUTH_ACCOUNT_INACTIVE',
  AUTH_INVALID_REFRESH_TOKEN = 'AUTH_INVALID_REFRESH_TOKEN',
  NOT_FOUND = 'NOT_FOUND',
  INTERNAL_ERROR = 'INTERNAL_ERROR',
  // A uniqueness rule was violated (e.g. a role name already used in this tenant).
  CONFLICT = 'CONFLICT',
  // PLT-3: the tenant signs with PINs but this user has not set one yet.
  SIGNING_PIN_NOT_SET = 'SIGNING_PIN_NOT_SET',
  // PLT-1 (SPEC.md §5.3): the session ended (idle timeout, sign-out, or no server session).
  SESSION_EXPIRED = 'SESSION_EXPIRED',
  // PLT-1 (SPEC.md §5.3): the password has expired or was set by an administrator; everything except
  // changing it (and signing out) is refused until it is changed.
  PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED',
  // PLT-1 (SPEC.md §7.3): a remembered device's session is idle-locked until POST /auth/unlock.
  SESSION_LOCKED = 'SESSION_LOCKED',
}
