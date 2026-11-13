import { Body, Controller, Get, HttpStatus, Patch } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  AuditAction,
  ErrorCode,
  PermissionAction,
  PermissionModule,
  updateOwnTenantSettingsRequestSchema,
  type TenantSettings,
  type UpdateOwnTenantSettingsRequest,
} from '@pharmaqms/shared';
import { Model } from 'mongoose';
import { Audited } from '../../common/decorators/audited.decorator';
import { CurrentTenant } from '../../common/decorators/current-tenant.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { AppException } from '../../common/exceptions/app.exception';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { Role, RoleDocument } from '../auth/schemas/role.schema';
import { TenantService } from './tenant.service';

// PLT-8 / DEV-3 (SPEC.md §5.3, §7.5): a tenant's own administrators view and change their site
// settings (the subset in updateOwnTenantSettingsRequestSchema — token lifetimes and notification
// providers stay with platform support). Every change is audited with the §5.1 reason.
@Controller('settings')
export class TenantSettingsController {
  constructor(
    private readonly tenantService: TenantService,
    @InjectModel(Role.name) private readonly roleModel: Model<RoleDocument>,
  ) {}

  @RequirePermission(PermissionModule.ADMIN, PermissionAction.VIEW)
  @Get()
  async get(@CurrentTenant() tenantId: string): Promise<{ data: TenantSettings }> {
    return { data: (await this.tenantService.findById(tenantId)).settings };
  }

  @RequirePermission(PermissionModule.ADMIN, PermissionAction.EDIT)
  @Audited({ entityType: 'Tenant', action: AuditAction.UPDATE })
  @Patch()
  async update(
    @CurrentTenant() tenantId: string,
    @Body(new ZodValidationPipe(updateOwnTenantSettingsRequestSchema)) dto: UpdateOwnTenantSettingsRequest,
  ) {
    // EQP-7: the maintenance role must be one of this tenant's roles (Iron Rule 5).
    if (dto.settings.maintenanceRoleId) {
      const role = await this.roleModel.findOne({ _id: dto.settings.maintenanceRoleId, tenantId });
      if (!role) throw new AppException(ErrorCode.VALIDATION_ERROR, 'The maintenance role was not found.', HttpStatus.BAD_REQUEST);
    }
    const { before, after } = await this.tenantService.updateSettings(tenantId, dto.settings);
    return {
      data: after.settings,
      audit: { entityId: tenantId, before, after: after.settings as unknown as Record<string, unknown>, reason: dto.reason },
    };
  }
}
