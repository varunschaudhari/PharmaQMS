import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { BACKGROUND_REQUEST_HEADER, type AuthenticatedUser } from '@pharmaqms/shared';
import type { Request } from 'express';
import { SessionService, type SessionCheckMode } from '../../platform/auth/session.service';
import { ALLOW_LOCKED_SESSION_KEY } from '../decorators/allow-locked-session.decorator';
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
    await this.sessionService.check(user.tenantId, user.sessionId, mode);
    return true;
  }
}
