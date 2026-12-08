import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { ErrorCode, type PermissionKey, type SessionPolicyClaims } from '@pharmaqms/shared';
import { randomUUID } from 'node:crypto';
import { Model } from 'mongoose';
import { AppException } from '../../common/exceptions/app.exception';
import { authConfig } from './config/auth.config';
import { isPasswordExpired } from './password-policy.util';
import { AuthSession, AuthSessionDocument, type SessionEndReason } from './schemas/auth-session.schema';
import { Role, RoleDocument } from './schemas/role.schema';
import { User, UserDocument } from './schemas/user.schema';

// PLT-1 (SPEC.md §5.3): the account as it is NOW, read on every request — never the snapshot in the
// access token — so deactivation, a role change or a permission change takes effect at once.
export interface CurrentAccount {
  roleId: string;
  permissions: PermissionKey[];
  passwordChangeRequired: boolean;
  // PLT-8: platform-support status is also re-read, so revoking it takes effect on the next request.
  isPlatformAdmin: boolean;
}

// Activity is written at most once a minute per session — idle limits are whole minutes, so finer
// granularity adds database writes without changing any outcome.
const ACTIVITY_WRITE_INTERVAL_MS = 60_000;

// RFC 4918 423 Locked — not in Nest's HttpStatus enum.
const HTTP_LOCKED = 423 as HttpStatus;

export type SessionCheckMode = 'activity' | 'background' | 'allow_locked';

// PLT-1 (SPEC.md §5.3 / §7.3): server-side idle-session enforcement.
//  - a normal session idle for `idleLogoutMinutes` is ENDED (401 SESSION_EXPIRED);
//  - a remembered (registered shop-floor) device idle for `idleLockMinutes` is LOCKED (423
//    SESSION_LOCKED) until the signed-in user re-enters their password (POST /auth/unlock);
//  - a refresh can never revive an ended session or an idle-expired normal session.
@Injectable()
export class SessionService {
  constructor(
    @InjectModel(AuthSession.name) private readonly sessionModel: Model<AuthSessionDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Role.name) private readonly roleModel: Model<RoleDocument>,
    @Inject(authConfig.KEY) private readonly config: ConfigType<typeof authConfig>,
  ) {}

  async start(tenantId: string, userId: string, policy: SessionPolicyClaims, now: Date = new Date()): Promise<string> {
    const sessionId = randomUUID();
    await this.sessionModel.create({
      tenantId,
      sessionId,
      userId,
      remembered: policy.remembered,
      idleLogoutMinutes: policy.idleLogoutMinutes,
      idleLockMinutes: policy.idleLockMinutes,
      lastActivityAt: now,
    });
    return sessionId;
  }

  // Per-request enforcement (SessionActivityGuard). `activity` = user-driven request (counts),
  // `background` = client polling (enforced, never counts), `allow_locked` = unlock / logout.
  async check(tenantId: string, sessionId: string | undefined, mode: SessionCheckMode, now: Date = new Date()): Promise<AuthSessionDocument> {
    const session = sessionId ? await this.sessionModel.findOne({ tenantId, sessionId }) : null;
    if (!session || session.endedAt) {
      throw sessionExpired();
    }

    const idleMs = now.getTime() - session.lastActivityAt.getTime();
    if (session.remembered) {
      if (!session.lockedAt && idleMs >= session.idleLockMinutes * 60_000) {
        session.lockedAt = now;
        await session.save();
      }
      if (session.lockedAt && mode !== 'allow_locked') {
        throw new AppException(ErrorCode.SESSION_LOCKED, 'This session is locked. Enter your password to continue.', HTTP_LOCKED);
      }
    } else if (idleMs >= session.idleLogoutMinutes * 60_000) {
      await this.endSession(session, 'idle_timeout', now);
      throw sessionExpired();
    }

    if (mode === 'activity' && idleMs >= ACTIVITY_WRITE_INTERVAL_MS && !session.lockedAt) {
      session.lastActivityAt = now;
      await session.save();
    }
    return session;
  }

  // PLT-1 (SPEC.md §5.3): re-reads the signed-in account on every request. A deactivated account,
  // or a session that began before the password was changed or reset, is ended at once; the role
  // and its permissions are the current ones, not the token's.
  async currentAccount(tenantId: string, userId: string, session: AuthSessionDocument, now: Date = new Date()): Promise<CurrentAccount> {
    const user = await this.userModel.findOne({ _id: userId, tenantId }, { isActive: 1, roleId: 1, passwordChangedAt: 1, mustChangePassword: 1, isPlatformAdmin: 1 });
    if (!user || !user.isActive) {
      await this.endSession(session, 'account_inactive', now);
      throw new AppException(ErrorCode.AUTH_ACCOUNT_INACTIVE, 'This account has been deactivated.', HttpStatus.UNAUTHORIZED);
    }
    const sessionStartedAt = (session as unknown as { createdAt?: Date }).createdAt;
    if (sessionStartedAt && user.passwordChangedAt > sessionStartedAt) {
      await this.endSession(session, 'password_changed', now);
      throw new AppException(ErrorCode.SESSION_EXPIRED, 'Your password was changed. Sign in again.', HttpStatus.UNAUTHORIZED);
    }
    const role = await this.roleModel.findOne({ _id: user.roleId, tenantId }, { permissions: 1 });
    return {
      roleId: user.roleId.toString(),
      permissions: role ? [...role.permissions] : [],
      passwordChangeRequired: user.mustChangePassword || isPasswordExpired(user.passwordChangedAt, this.config.passwordPolicy.expiryDays),
      isPlatformAdmin: user.isPlatformAdmin === true,
    };
  }

  // Refresh: the session must still be live. Re-captures the idle limits (tenant settings may have
  // changed). Not activity — a token refresh is something the client does on its own.
  async assertRefreshable(tenantId: string, sessionId: string | undefined, policy: SessionPolicyClaims, now: Date = new Date()): Promise<void> {
    const session = sessionId ? await this.sessionModel.findOne({ tenantId, sessionId }) : null;
    if (!session || session.endedAt) {
      throw sessionExpired();
    }
    if (!session.remembered && now.getTime() - session.lastActivityAt.getTime() >= session.idleLogoutMinutes * 60_000) {
      await this.endSession(session, 'idle_timeout', now);
      throw sessionExpired();
    }
    session.idleLogoutMinutes = policy.idleLogoutMinutes;
    session.idleLockMinutes = policy.idleLockMinutes;
    await session.save();
  }

  async unlock(tenantId: string, sessionId: string | undefined, now: Date = new Date()): Promise<void> {
    await this.sessionModel.updateOne({ tenantId, sessionId, endedAt: null }, { $set: { lockedAt: null, lastActivityAt: now } });
  }

  async end(tenantId: string, sessionId: string | undefined, reason: SessionEndReason, now: Date = new Date()): Promise<void> {
    if (!sessionId) return;
    await this.sessionModel.updateOne({ tenantId, sessionId, endedAt: null }, { $set: { endedAt: now, endReason: reason } });
  }

  private async endSession(session: AuthSessionDocument, reason: SessionEndReason, now: Date): Promise<void> {
    session.endedAt = now;
    session.endReason = reason;
    await session.save();
  }
}

function sessionExpired(): AppException {
  return new AppException(ErrorCode.SESSION_EXPIRED, 'Your session has ended. Please sign in again.', HttpStatus.UNAUTHORIZED);
}
