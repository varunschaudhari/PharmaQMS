import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import {
  AuditAction,
  ErrorCode,
  buildPasswordComplexitySchema,
  type AccessTokenPayload,
  type AuthTokens,
  type AuthenticatedUser,
  type LoginRequest,
  type LoginResponseData,
  type RefreshRequest,
  type RefreshTokenPayload,
} from '@pharmaqms/shared';
import bcrypt from 'bcryptjs';
import { Model } from 'mongoose';
import type { AuditPayload } from '../../common/decorators/audited.decorator';
import { AppException } from '../../common/exceptions/app.exception';
import { AuditService } from '../audit/audit.service';
import { Tenant, TenantDocument } from '../tenant/schemas/tenant.schema';
import { defaultSignatureCredentialType } from '../esign/config/esign.config';
import {
  resolveJwtTtlSettings,
  resolveSessionPolicy,
  resolveSignatureCredentialType,
  resolveTenantTimezone,
} from '../tenant/tenant-settings.util';
import { authConfig } from './config/auth.config';
import { isLocked, lockoutSnapshot, registerFailedAttempt } from './lockout.util';
import { isPasswordExpired } from './password-policy.util';
import { ReauthenticationService } from './reauthentication.service';
import { SessionService } from './session.service';
import { Role, RoleDocument } from './schemas/role.schema';
import { User, UserDocument } from './schemas/user.schema';

const BCRYPT_SALT_ROUNDS = 10;

export interface ChangePasswordResult {
  audit: AuditPayload;
}

@Injectable()
export class AuthService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Role.name) private readonly roleModel: Model<RoleDocument>,
    @InjectModel(Tenant.name) private readonly tenantModel: Model<TenantDocument>,
    private readonly jwtService: JwtService,
    private readonly auditService: AuditService,
    private readonly reauthenticationService: ReauthenticationService,
    private readonly sessionService: SessionService,
    @Inject(authConfig.KEY) private readonly config: ConfigType<typeof authConfig>,
  ) {}

  async login(dto: LoginRequest): Promise<LoginResponseData> {
    // PLT-1: tenantId comes from the request body only at this unauthenticated boundary —
    // there is no prior session to derive it from (see schemas/auth.ts comment).
    const user = await this.userModel
      .findOne({ tenantId: dto.tenantId, email: dto.email.toLowerCase() })
      .select('+passwordHash');

    if (!user) {
      // Do not reveal whether the email exists — and there is no entity to attach an audit
      // event to, so none is written for this case.
      throw new AppException(ErrorCode.AUTH_INVALID_CREDENTIALS, 'Invalid email or password.', HttpStatus.UNAUTHORIZED);
    }

    // PLT-2: login/lockout events are audited via direct AuditService calls, not the
    // @Audited()/AuditTrailInterceptor pattern — that pattern derives actor/tenant from an
    // authenticated request context, which doesn't exist yet at this pre-auth boundary, and a
    // success-only interceptor can't observe these failure-path branches anyway.
    if (isLocked(user) && user.lockedUntil) {
      await this.auditLoginOutcome(user, AuditAction.LOGIN_FAILURE, 'Login rejected: account is locked.');
      throw new AppException(
        ErrorCode.AUTH_ACCOUNT_LOCKED,
        `Account is locked until ${user.lockedUntil.toISOString()}.`,
        HttpStatus.FORBIDDEN,
      );
    }

    const passwordMatches = await bcrypt.compare(dto.password, user.passwordHash);
    if (!passwordMatches) {
      const before = lockoutSnapshot(user);
      const justLocked = await registerFailedAttempt(user, this.config.lockout);
      const after = lockoutSnapshot(user);
      await this.auditService.record({
        tenantId: user.tenantId.toString(),
        actor: { userId: user._id.toString(), fullName: user.fullName },
        entityType: 'User',
        entityId: user._id.toString(),
        action: justLocked ? AuditAction.ACCOUNT_LOCKED : AuditAction.LOGIN_FAILURE,
        before,
        after,
        reason: justLocked
          ? `Account locked after ${this.config.lockout.maxAttempts} consecutive failed login attempts.`
          : 'Invalid password.',
      });
      throw new AppException(ErrorCode.AUTH_INVALID_CREDENTIALS, 'Invalid email or password.', HttpStatus.UNAUTHORIZED);
    }

    // PLT-1 (SPEC.md §5.3): only after the password checks out is a deactivated account named, so
    // a guess never learns whether an account exists. The refused sign-in is audited.
    if (!user.isActive) {
      await this.auditLoginOutcome(user, AuditAction.LOGIN_FAILURE, 'Login rejected: account is inactive.');
      throw new AppException(ErrorCode.AUTH_ACCOUNT_INACTIVE, 'Account is inactive.', HttpStatus.UNAUTHORIZED);
    }

    const before = lockoutSnapshot(user);
    user.failedLoginAttempts = 0;
    user.lockedUntil = null;
    await user.save();
    const after = lockoutSnapshot(user);
    await this.auditLoginOutcome(user, AuditAction.LOGIN_SUCCESS, null, before, after);

    const role = await this.findRoleOrThrow(user);
    const mustChangePassword = this.passwordChangeRequired(user);
    const tokens = await this.issueTokens(user, role, dto.rememberDevice ?? false, undefined, mustChangePassword);

    return { tokens, user: this.toAuthenticatedUser(user, role), mustChangePassword };
  }

  async refresh(dto: RefreshRequest): Promise<LoginResponseData> {
    let payload: RefreshTokenPayload;
    try {
      payload = this.jwtService.verify<RefreshTokenPayload>(dto.refreshToken, {
        secret: this.config.jwt.refreshSecret,
      });
      if (payload.type !== 'refresh') {
        throw new Error('Not a refresh token');
      }
    } catch {
      throw new AppException(
        ErrorCode.AUTH_INVALID_REFRESH_TOKEN,
        'Invalid or expired refresh token.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const user = await this.userModel.findOne({ _id: payload.sub, tenantId: payload.tenantId });
    if (!user || user.tokenVersion !== payload.tokenVersion) {
      // Already rotated (reused refresh token) or the user no longer exists.
      throw new AppException(
        ErrorCode.AUTH_INVALID_REFRESH_TOKEN,
        'Refresh token has already been used or revoked.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    this.assertNotLocked(user);

    // PLT-1 (SPEC §5.3): a refresh can never revive an ended or idle-expired session.
    const tenantForPolicy = await this.tenantModel.findById(user.tenantId);
    await this.sessionService.assertRefreshable(
      user.tenantId.toString(),
      payload.sid,
      resolveSessionPolicy(tenantForPolicy, payload.remembered),
    );

    const role = await this.findRoleOrThrow(user);

    // Refresh rotation: bump tokenVersion so the presented refresh token can never be reused.
    user.tokenVersion += 1;
    await user.save();

    const mustChangePassword = this.passwordChangeRequired(user);
    const tokens = await this.issueTokens(user, role, payload.remembered, payload.sid, mustChangePassword);

    return { tokens, user: this.toAuthenticatedUser(user, role), mustChangePassword };
  }

  // PLT-1 (added for PLT-2): re-authenticates with the current password, applies the tenant's
  // live password policy, and bumps tokenVersion so every outstanding session must re-login.
  // Returns an audit payload for the controller to hand to @Audited()/AuditTrailInterceptor —
  // unlike login/lockout, this endpoint runs on an authenticated request, so the standard
  // declarative pattern applies.
  async changePassword(
    userId: string,
    tenantId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<ChangePasswordResult> {
    // PLT-1 (SPEC.md §5.3): the current-password check is a re-authentication like any other —
    // a wrong guess counts toward lockout and is audited, so this endpoint can't be used to guess
    // the password without limit.
    await this.reauthenticationService.verify(tenantId, userId, currentPassword, 'password_change');

    const user = await this.userModel.findOne({ _id: userId, tenantId }).select('+passwordHash');
    if (!user) {
      throw new AppException(ErrorCode.UNAUTHENTICATED, 'User not found.', HttpStatus.UNAUTHORIZED);
    }

    const complexity = buildPasswordComplexitySchema(this.config.passwordPolicy).safeParse(newPassword);
    if (!complexity.success) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        complexity.error.issues.map((issue) => issue.message).join('; '),
        HttpStatus.BAD_REQUEST,
      );
    }

    // PLT-1 (SPEC.md §5.3): an expired or temporary password must actually be replaced.
    if (await bcrypt.compare(newPassword, user.passwordHash)) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Choose a password different from your current one.', HttpStatus.BAD_REQUEST);
    }

    // Deliberately minimal, hand-built snapshots — never diff a raw User document here, so a
    // passwordHash value can never end up in the audit trail (see audit-diff.util's own
    // defense-in-depth ignore-list too).
    const before = { passwordChangedAt: user.passwordChangedAt.toISOString(), mustChangePassword: user.mustChangePassword };
    user.passwordHash = await AuthService.hashPassword(newPassword);
    user.passwordChangedAt = new Date();
    user.mustChangePassword = false;
    user.tokenVersion += 1;
    await user.save();
    const after = { passwordChangedAt: user.passwordChangedAt.toISOString(), mustChangePassword: false };

    return {
      audit: { entityId: user._id.toString(), before, after, reason: null },
    };
  }

  // PLT-1 (SPEC.md §5.3): a temporary password set by an administrator, or an expired one.
  private passwordChangeRequired(user: UserDocument): boolean {
    return user.mustChangePassword || isPasswordExpired(user.passwordChangedAt, this.config.passwordPolicy.expiryDays);
  }

  private assertNotLocked(user: UserDocument): void {
    if (isLocked(user) && user.lockedUntil) {
      throw new AppException(
        ErrorCode.AUTH_ACCOUNT_LOCKED,
        `Account is locked until ${user.lockedUntil.toISOString()}.`,
        HttpStatus.FORBIDDEN,
      );
    }
  }

  private async auditLoginOutcome(
    user: UserDocument,
    action: AuditAction,
    reason: string | null,
    before?: Record<string, unknown>,
    after?: Record<string, unknown>,
  ): Promise<void> {
    await this.auditService.record({
      tenantId: user.tenantId.toString(),
      actor: { userId: user._id.toString(), fullName: user.fullName },
      entityType: 'User',
      entityId: user._id.toString(),
      action,
      before,
      after,
      reason,
    });
  }

  private async findRoleOrThrow(user: UserDocument): Promise<RoleDocument> {
    const role = await this.roleModel.findOne({ _id: user.roleId, tenantId: user.tenantId });
    if (!role) {
      throw new AppException(ErrorCode.AUTH_INVALID_CREDENTIALS, 'User role is not configured.', HttpStatus.FORBIDDEN);
    }
    return role;
  }

  // PLT-1: `sessionId` is the server-side session being refreshed; omitted at login, where a new
  // session is started with the tenant's current idle policy.
  private async issueTokens(
    user: UserDocument,
    role: RoleDocument,
    remembered: boolean,
    sessionId?: string,
    passwordChangeRequired = false,
  ): Promise<AuthTokens> {
    // PLT-8: session-timeout (JWT TTL) settings are tenant-configurable; falls back to the
    // platform defaults when the tenant has no document yet (e.g. not-yet-provisioned tenants
    // used in tests that predate PLT-8).
    const tenant = await this.tenantModel.findById(user.tenantId);
    const jwtTtl = resolveJwtTtlSettings(tenant, {
      accessTtl: this.config.jwt.accessTtl,
      refreshTtlDefault: this.config.jwt.refreshTtlDefault,
      refreshTtlRemembered: this.config.jwt.refreshTtlRemembered,
    });

    const sessionPolicy = resolveSessionPolicy(tenant, remembered);
    const sid = sessionId ?? (await this.sessionService.start(user.tenantId.toString(), user._id.toString(), sessionPolicy));

    const accessPayload: AccessTokenPayload = {
      sub: user._id.toString(),
      tenantId: user.tenantId.toString(),
      roleId: role._id.toString(),
      email: user.email,
      fullName: user.fullName,
      permissions: role.permissions,
      isPlatformAdmin: user.isPlatformAdmin,
      type: 'access',
      tz: resolveTenantTimezone(tenant),
      session: sessionPolicy,
      sid,
      signatureCredential: resolveSignatureCredentialType(tenant, defaultSignatureCredentialType()),
      pcr: passwordChangeRequired,
    };
    const refreshPayload: RefreshTokenPayload = {
      sub: user._id.toString(),
      tenantId: user.tenantId.toString(),
      tokenVersion: user.tokenVersion,
      remembered,
      sid,
      type: 'refresh',
    };
    const refreshTtl = remembered ? jwtTtl.refreshTtlRemembered : jwtTtl.refreshTtlDefault;

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(accessPayload, {
        secret: this.config.jwt.accessSecret,
        expiresIn: jwtTtl.accessTtl,
      }),
      this.jwtService.signAsync(refreshPayload, { secret: this.config.jwt.refreshSecret, expiresIn: refreshTtl }),
    ]);

    return { accessToken, refreshToken };
  }

  private toAuthenticatedUser(user: UserDocument, role: RoleDocument): AuthenticatedUser {
    return {
      userId: user._id.toString(),
      tenantId: user.tenantId.toString(),
      roleId: role._id.toString(),
      email: user.email,
      fullName: user.fullName,
      permissions: role.permissions,
      isPlatformAdmin: user.isPlatformAdmin,
    };
  }

  static hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, BCRYPT_SALT_ROUNDS);
  }
}
