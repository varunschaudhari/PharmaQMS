import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { AuditAction, CredentialType, ErrorCode } from '@pharmaqms/shared';
import bcrypt from 'bcryptjs';
import { Model } from 'mongoose';
import { AppException } from '../../common/exceptions/app.exception';
import { AuditService } from '../audit/audit.service';
import { authConfig, loadAuthConfig } from './config/auth.config';
import { isLocked, lockoutSnapshot, registerFailedAttempt, type LockoutPolicy } from './lockout.util';
import { User, UserDocument } from './schemas/user.schema';

// Why the already signed-in user is re-entering a credential.
export type ReauthPurpose = 'e_signature' | 'session_unlock' | 'password_change' | 'pin_setup';

const PURPOSE_LABEL: Record<ReauthPurpose, string> = {
  e_signature: 'e-signature re-authentication',
  session_unlock: 'session unlock',
  password_change: 'password change',
  pin_setup: 'signing PIN set-up',
};

const INVALID_PASSWORD_MESSAGE: Record<ReauthPurpose, string> = {
  e_signature: 'Incorrect password.',
  session_unlock: 'Incorrect password.',
  password_change: 'Current password is incorrect.',
  pin_setup: 'Current password is incorrect.',
};

export interface ReauthOptions {
  // PLT-3 (SPEC.md §5.2): for e-signatures, the tenant decides whether the credential is the
  // password or the user's own signing PIN. Every other purpose always uses the password.
  credentialType?: CredentialType;
}

// PLT-1 / PLT-3 (SPEC.md §5.2, §5.3): verifies the credential of a user who already holds a
// session — the e-signature challenge (password or PIN), the idle-lock unlock, change-password and
// PIN set-up. Unlike a bare bcrypt compare, every failure counts toward the SAME lockout as login
// and is audited, so a held session can't be used to guess a credential without limit, and a
// locked account can't sign or unlock.
@Injectable()
export class ReauthenticationService {
  private readonly lockoutPolicy: LockoutPolicy;

  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly auditService: AuditService,
    // Optional so unit specs that load only esignConfig keep working; falls back to the exact
    // same env-derived defaults AuthService uses, never to a separate set of numbers.
    @Optional() @Inject(authConfig.KEY) config?: ConfigType<typeof authConfig>,
  ) {
    this.lockoutPolicy = (config ?? loadAuthConfig()).lockout;
  }

  async verify(tenantId: string, userId: string, credential: string, purpose: ReauthPurpose, options: ReauthOptions = {}): Promise<void> {
    const usePin = purpose === 'e_signature' && options.credentialType === CredentialType.PIN;
    const user = await this.userModel.findOne({ _id: userId, tenantId }).select(usePin ? '+pinHash' : '+passwordHash');
    if (!user) {
      throw new AppException(ErrorCode.UNAUTHENTICATED, 'User not found.', HttpStatus.UNAUTHORIZED);
    }
    const label = usePin ? 'e-signature PIN re-authentication' : PURPOSE_LABEL[purpose];

    if (isLocked(user) && user.lockedUntil) {
      await this.audit(user, AuditAction.CREDENTIAL_REAUTH_FAILED, `${label} rejected: account is locked.`);
      throw new AppException(
        ErrorCode.AUTH_ACCOUNT_LOCKED,
        `Account is locked until ${user.lockedUntil.toISOString()}.`,
        HttpStatus.FORBIDDEN,
      );
    }
    if (!user.isActive) {
      throw new AppException(ErrorCode.AUTH_ACCOUNT_INACTIVE, 'Account is inactive.', HttpStatus.UNAUTHORIZED);
    }
    if (usePin && !user.pinHash) {
      // Not a failed attempt — there is nothing to guess against yet.
      throw new AppException(
        ErrorCode.SIGNING_PIN_NOT_SET,
        'This organisation signs with a PIN, and you have not set one yet. Set your signing PIN, then sign again.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const secretHash = usePin ? (user.pinHash as string) : user.passwordHash;
    const matches = await bcrypt.compare(credential, secretHash);
    if (!matches) {
      const before = lockoutSnapshot(user);
      const justLocked = await registerFailedAttempt(user, this.lockoutPolicy);
      const after = lockoutSnapshot(user);
      await this.audit(
        user,
        justLocked ? AuditAction.ACCOUNT_LOCKED : AuditAction.CREDENTIAL_REAUTH_FAILED,
        justLocked
          ? `Account locked after ${this.lockoutPolicy.maxAttempts} consecutive failed attempts (last: ${label}).`
          : `Incorrect ${usePin ? 'PIN' : 'password'} (${label}).`,
        before,
        after,
      );
      if (justLocked) {
        throw new AppException(
          ErrorCode.AUTH_ACCOUNT_LOCKED,
          `Account locked after ${this.lockoutPolicy.maxAttempts} failed attempts.`,
          HttpStatus.FORBIDDEN,
        );
      }
      throw new AppException(
        ErrorCode.AUTH_INVALID_CREDENTIALS,
        usePin ? 'Incorrect PIN.' : INVALID_PASSWORD_MESSAGE[purpose],
        HttpStatus.UNAUTHORIZED,
      );
    }

    // A correct credential ends the run of consecutive failures, exactly as a successful login
    // does. Audited whenever it changes the lockout state, and always for a session unlock (on a
    // shared shop-floor device, "who resumed this session, when" must be attributable).
    const hadFailures = user.failedLoginAttempts > 0 || user.lockedUntil !== null;
    if (hadFailures) {
      const before = lockoutSnapshot(user);
      user.failedLoginAttempts = 0;
      user.lockedUntil = null;
      await user.save();
      await this.audit(user, AuditAction.CREDENTIAL_REAUTH_SUCCEEDED, `Correct ${usePin ? 'PIN' : 'password'} (${label}).`, before, lockoutSnapshot(user));
    } else if (purpose === 'session_unlock') {
      await this.audit(user, AuditAction.CREDENTIAL_REAUTH_SUCCEEDED, `Correct password (${label}).`);
    }
  }

  private async audit(
    user: UserDocument,
    action: AuditAction,
    reason: string,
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
}
