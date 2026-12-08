import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { AuditAction, type AuthenticatedUser } from '@pharmaqms/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { PlatformAdminGuard } from '../../common/guards/platform-admin.guard';
import { AuditService } from '../audit/audit.service';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  createTenantRequestSchema,
  updateTenantSettingsRequestSchema,
  type CreateTenantRequest,
  type UpdateTenantSettingsRequest,
} from './dto/tenant.dto';
import { TenantService } from './tenant.service';

// PLT-8: tenant provisioning is platform-admin only (SPEC.md §4 "System Admin (Varun/support)")
// — a cross-tenant concern, orthogonal to any single tenant's own permission matrix.
@UseGuards(PlatformAdminGuard)
@Controller('tenants')
export class TenantController {
  constructor(
    private readonly tenantService: TenantService,
    private readonly auditService: AuditService,
  ) {}

  @Get()
  async list() {
    const data = await this.tenantService.listTenants();
    return { data };
  }

  @Get(':id')
  async findOne(@Param('id') id: string) {
    const data = await this.tenantService.findById(id);
    return { data };
  }

  // PLT-2 (Iron Rule 1): these change ANOTHER tenant, so their audit events go into that tenant's
  // own trail (where its administrators and inspectors look), not the platform administrator's.
  // That is why they record directly instead of through @Audited(), which uses the caller's tenant.
  @Post()
  async create(@CurrentUser() user: AuthenticatedUser, @Body(new ZodValidationPipe(createTenantRequestSchema)) dto: CreateTenantRequest) {
    const tenant = await this.tenantService.provisionTenant(dto);
    await this.auditService.record({
      tenantId: tenant.id,
      actor: { userId: user.userId, fullName: user.fullName },
      entityType: 'Tenant',
      entityId: tenant.id,
      action: AuditAction.CREATE,
      before: null,
      after: tenant as unknown as Record<string, unknown>,
      reason: 'Site provisioned by platform support.',
    });
    return { data: tenant };
  }

  @Patch(':id/settings')
  async updateSettings(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateTenantSettingsRequestSchema)) dto: UpdateTenantSettingsRequest,
  ) {
    const { before, after } = await this.tenantService.updateSettings(id, dto.settings);
    await this.auditService.record({
      tenantId: after.id,
      actor: { userId: user.userId, fullName: user.fullName },
      entityType: 'Tenant',
      entityId: after.id,
      action: AuditAction.UPDATE,
      before,
      after: after.settings as unknown as Record<string, unknown>,
      reason: `Platform support: ${dto.reason}`,
    });
    return { data: after };
  }
}
