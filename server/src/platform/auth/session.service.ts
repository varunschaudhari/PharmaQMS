import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ErrorCode, type SessionPolicyClaims } from '@pharmaqms/shared';
import { randomUUID } from 'node:crypto';
import { Model } from 'mongoose';
import { AppException } from '../../common/exceptions/app.exception';
import { AuthSession, AuthSessionDocument, type SessionEndReason } from './schemas/auth-session.schema';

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
  constructor(@InjectModel(AuthSession.name) private readonly sessionModel: Model<AuthSessionDocument>) {}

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
  async check(tenantId: string, sessionId: string | undefined, mode: SessionCheckMode, now: Date = new Date()): Promise<void> {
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
