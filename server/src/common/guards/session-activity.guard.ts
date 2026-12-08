import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { BACKGROUND_REQUEST_HEADER, ErrorCode, type AuthenticatedUser } from '@pharmaqms/shared';
import type { Request } from 'express';
import { SessionService, type SessionCheckMode } from '../../platform/auth/session.service';
import { ALLOW_LOCKED_SESSION_KEY } from '../decorators/allow-locked-session.decorator';
import { ALLOW_PASSWORD_CHANGE_REQUIRED_KEY } from '../decorators/allow-password-change-required.decorator';
import { AppException } from '../exceptions/app.exception';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

// PLT-1 (SPEC.md §5.3 / §7.3): runs right after JwtAuthGuard on every authenticated request and
// enforces the server-side session — idle-expired sessions are refused (401 SESSION_EXPIRED),
// idle-locked remembered devices get 423 SESSION_LOCKED until unlocked. A valid JWT alone is no
// longer enough: the browser's own idle timer is a convenience, this guard is the control.
@Injectable()
export class SessionActivityGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessionService: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) {
      return true;
    }
    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    const user = request.user;
    if (!user) {
      return true; // JwtAuthGuard already rejected anything unauthenticated.
    }

    const mode: SessionCheckMode = this.reflector.getAllAndOverride<boolean>(ALLOW_LOCKED_SESSION_KEY, targets)
      ? 'allow_locked'
      : request.headers[BACKGROUND_REQUEST_HEADER] === '1'
        ? 'background'
        : 'activity';
    const session = await this.sessionService.check(user.tenantId, user.sessionId, mode);
    // PLT-1 (SPEC.md §5.3): the account as it is now — deactivation, role and permission changes, and
    // a password changed or reset elsewhere, take effect on the very next request.
    const account = await this.sessionService.currentAccount(user.tenantId, user.userId, session);
    user.roleId = account.roleId;
    user.permissions = account.permissions;
    user.passwordChangeRequired = account.passwordChangeRequired;
    user.isPlatformAdmin = account.isPlatformAdmin;
    if (account.passwordChangeRequired && !this.reflector.getAllAndOverride<boolean>(ALLOW_PASSWORD_CHANGE_REQUIRED_KEY, targets)) {
      throw new AppException(
        ErrorCode.PASSWORD_CHANGE_REQUIRED,
        'Your password has expired or was set by an administrator. Change it to continue.',
        HttpStatus.FORBIDDEN,
      );
    }
    return true;
  }
}
