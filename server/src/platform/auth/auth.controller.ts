import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { AuditAction, type AuthenticatedUser } from '@pharmaqms/shared';
import { AllowLockedSession } from '../../common/decorators/allow-locked-session.decorator';
import { AllowPasswordChangeRequired } from '../../common/decorators/allow-password-change-required.decorator';
import { Audited } from '../../common/decorators/audited.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AuthService } from './auth.service';
import {
  changePasswordRequestSchema,
  loginRequestSchema,
  refreshRequestSchema,
  setSigningPinRequestSchema,
  unlockSessionRequestSchema,
  type ChangePasswordRequest,
  type LoginRequest,
  type RefreshRequest,
  type SetSigningPinRequest,
  type UnlockSessionRequest,
} from './dto/auth.dto';
import { ReauthenticationService } from './reauthentication.service';
import { SigningPinService } from './signing-pin.service';
import { SessionService } from './session.service';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly reauthenticationService: ReauthenticationService,
    private readonly signingPinService: SigningPinService,
    private readonly sessionService: SessionService,
  ) {}

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('login')
  async login(@Body(new ZodValidationPipe(loginRequestSchema)) dto: LoginRequest) {
    const data = await this.authService.login(dto);
    return { data };
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('refresh')
  async refresh(@Body(new ZodValidationPipe(refreshRequestSchema)) dto: RefreshRequest) {
    const data = await this.authService.refresh(dto);
    return { data };
  }

  // PLT-1 (added for PLT-2's requirement to audit password changes) — requires a fresh
  // current-password check, not just a valid session.
  @AllowPasswordChangeRequired()
  @Audited({ entityType: 'User', action: AuditAction.PASSWORD_CHANGED })
  @HttpCode(HttpStatus.OK)
  @Post('change-password')
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(changePasswordRequestSchema)) dto: ChangePasswordRequest,
  ) {
    const result = await this.authService.changePassword(
      user.userId,
      user.tenantId,
      dto.currentPassword,
      dto.newPassword,
    );
    return { data: { success: true }, audit: result.audit };
  }

  // PLT-3 (SPEC.md §5.2): the signed-in user's own signing-PIN status (never the PIN itself).
  @Get('signing-pin')
  async signingPinStatus(@CurrentUser() user: AuthenticatedUser) {
    const data = await this.signingPinService.status(user.tenantId, user.userId);
    return { data };
  }

  // PLT-3 (SPEC.md §5.2): set or change your own 6-digit signing PIN — requires your current
  // password (lockout-aware re-authentication); audited without the PIN value.
  @HttpCode(HttpStatus.OK)
  @Post('signing-pin')
  async setSigningPin(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(setSigningPinRequestSchema)) dto: SetSigningPinRequest,
  ) {
    const data = await this.signingPinService.setOwnPin(user.tenantId, { userId: user.userId, fullName: user.fullName }, dto.currentPassword, dto.pin);
    return { data };
  }

  // PLT-1 (SPEC.md §5.3): the client reports real user activity (typing, scrolling) that produces
  // no API call, so reading a long SOP doesn't time the session out. Counts as activity in
  // SessionActivityGuard; refused like any other request once the session is locked or ended.
  @AllowPasswordChangeRequired()
  @HttpCode(HttpStatus.OK)
  @Post('heartbeat')
  heartbeat() {
    return { data: { ok: true } };
  }

  // PLT-1: sign-out ends the server-side session, so its tokens stop working immediately.
  @AllowLockedSession()
  @AllowPasswordChangeRequired()
  @HttpCode(HttpStatus.OK)
  @Post('logout')
  async logout(@CurrentUser() user: AuthenticatedUser) {
    await this.sessionService.end(user.tenantId, user.sessionId, 'logout');
    return { data: { loggedOut: true } };
  }

  // PLT-1 (SPEC.md §5.3 + §7.3): unlock a remembered (shop-floor) device's idle-locked session.
  // Lockout-aware and audited by ReauthenticationService — every unlock is attributable, and
  // wrong passwords count toward the same lockout as login. Clears the SERVER-side lock too.
  // Allowed with a password that must be changed: otherwise a locked device whose password has
  // expired could neither unlock (password change required) nor change it (session locked).
  @AllowLockedSession()
  @AllowPasswordChangeRequired()
  @HttpCode(HttpStatus.OK)
  @Post('unlock')
  async unlock(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(unlockSessionRequestSchema)) dto: UnlockSessionRequest,
  ) {
    await this.reauthenticationService.verify(user.tenantId, user.userId, dto.credential, 'session_unlock');
    await this.sessionService.unlock(user.tenantId, user.sessionId);
    return { data: { unlocked: true } };
  }
}
