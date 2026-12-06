import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { CurrentTenant } from '../../common/decorators/current-tenant.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '@pharmaqms/shared';
import { signatureChallengeRequestSchema, type SignatureChallengeRequest } from './dto/esign.dto';
import { EsignService } from './esign.service';

// PLT-3: there is deliberately NO general endpoint that creates a signature. Each signature is
// created inside the e-signed business action it belongs to (workflow approve, calibration verify,
// PM complete, ...), which checks that action's permission and records its audit event (Iron
// Rule 1). A general endpoint let any user attach any meaning to any record id, unaudited.
@Controller('esign')
export class EsignController {
  constructor(private readonly esignService: EsignService) {}

  // PLT-3 / Iron Rule 4: requires a valid session (global JwtAuthGuard) AND re-verifies the
  // credential right now — the session alone never grants a signing token.
  @HttpCode(HttpStatus.OK)
  @Post('challenge')
  async challenge(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(signatureChallengeRequestSchema)) dto: SignatureChallengeRequest,
  ) {
    const data = await this.esignService.challenge(user.userId, user.tenantId, user.fullName, dto.credential);
    return { data };
  }

  // No extra @RequirePermission() beyond authentication (already enforced globally) — same
  // rationale as AuditController's history endpoint: a caller can only have an entityId to ask
  // about if they reached it through that module's own view-gated endpoint in the first place,
  // and the tenant-scoped query never returns another tenant's signatures for the same entityId.
  @Get(':entityType/:entityId/signatures')
  async listSignatures(
    @CurrentTenant() tenantId: string,
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
  ) {
    const data = await this.esignService.findForEntity(tenantId, entityType, entityId);
    return { data };
  }
}
