import type { PermissionKey } from '../enums/permission';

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
}

export interface LoginResponseData {
  tokens: AuthTokens;
  user: AuthenticatedUser;
  mustChangePassword: boolean;
}
