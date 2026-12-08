import type { CredentialType } from '../enums/credential-type';
import type { PermissionKey } from '../enums/permission';

// PLT-3 (SPEC.md §5.2): the signed-in user's own signing-PIN status (never the PIN itself).
export interface SigningPinStatusData {
  isSet: boolean;
  setAt: string | null;
  // What this tenant's signature dialog asks for.
  signatureCredential: CredentialType;
}

// PLT-1: tenant-configurable password policy (SPEC.md §5.3). expiryDays <= 0 means "never expires".
export interface PasswordPolicy {
  minLength: number;
  requireUppercase: boolean;
  requireLowercase: boolean;
  requireNumber: boolean;
  requireSpecialChar: boolean;
  expiryDays: number;
}

export interface AccessTokenPayload {
  sub: string;
  tenantId: string;
  roleId: string;
  email: string;
  fullName: string;
  permissions: PermissionKey[];
  // PLT-8: cross-tenant platform administrator (tenant provisioning) — orthogonal to the
  // tenant-scoped permission matrix, never itself tenant-configurable.
  isPlatformAdmin: boolean;
  type: 'access';
  // Iron Rule 6 / SPEC.md §5.4: the tenant's display timezone, so the client formats every
  // instant in plant time with no extra round trip. Optional only because tokens minted before
  // this claim existed may still be in flight; clients fall back to DEFAULT_TENANT_TIMEZONE.
  tz?: string;
  // PLT-1 (SPEC.md §5.3/§7.3): this session's idle policy (see SessionPolicyClaims).
  session?: SessionPolicyClaims;
  // PLT-3 (SPEC.md §5.2): what the signature dialog asks for — the password or the user's PIN.
  signatureCredential?: CredentialType;
  // PLT-1 (SPEC.md §5.3): the server-side session this token belongs to (idle enforcement).
  sid?: string;
  // PLT-1 (SPEC.md §5.3): the password expired or is a temporary one an administrator set — the
  // client sends the user to change it. The server checks the account itself on every request.
  pcr?: boolean;
  iat?: number;
  exp?: number;
}

// PLT-1: a normal session is logged out after `idleLogoutMinutes` of inactivity; a remembered
// (registered shop-floor) device keeps its session but locks after `idleLockMinutes`, requiring
// the user's password (or "Switch user") to continue.
export interface SessionPolicyClaims {
  remembered: boolean;
  idleLogoutMinutes: number;
  idleLockMinutes: number;
}

export interface RefreshTokenPayload {
  sub: string;
  tenantId: string;
  tokenVersion: number;
  remembered: boolean;
  // PLT-1: the server-side session — a refresh can never revive an ended or idle-expired session.
  sid?: string;
  type: 'refresh';
  iat?: number;
  exp?: number;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

// Decoded, request-scoped identity attached by JwtAuthGuard (req.user) and used by @CurrentUser().
export interface AuthenticatedUser {
  userId: string;
  tenantId: string;
  roleId: string;
  email: string;
  fullName: string;
  permissions: PermissionKey[];
  isPlatformAdmin: boolean;
  // PLT-1 (SPEC.md §5.3): the server-side session id (from the access token's `sid`).
  sessionId?: string;
  // PLT-1 (SPEC.md §5.3): the password must be changed before anything else can be done.
  passwordChangeRequired?: boolean;
}

// PLT-1: requests the client makes on its own (polling) carry this header so they never count as
// user activity — otherwise an unattended screen polling for notifications would never go idle.
export const BACKGROUND_REQUEST_HEADER = 'x-pharmaqms-background';

export interface LoginResponseData {
  tokens: AuthTokens;
  user: AuthenticatedUser;
  mustChangePassword: boolean;
}
