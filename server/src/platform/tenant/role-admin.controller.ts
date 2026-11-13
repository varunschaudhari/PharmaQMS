import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { AuditAction, PermissionAction, PermissionModule } from '@pharmaqms/shared';
import { Audited } from '../../common/decorators/audited.decorator';
import { CurrentTenant } from '../../common/decorators/current-tenant.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { createRoleRequestSchema, updateRoleRequestSchema, type CreateRoleRequest, type UpdateRoleRequest } from './dto/tenant.dto';
import { RoleAdminService } from './role-admin.service';

const ROLE_ENTITY_TYPE = 'Role';

// PLT-1 / PLT-8 (SPEC.md §5.3): the tenant's own role / permission-matrix administration. Every
// create and edit is audited (PLT-2); edits carry the mandatory SPEC §5.1 reason.
@Controller('admin/roles')
export class RoleAdminController {
  constructor(private readonly roleAdminService: RoleAdminService) {}

  @RequirePermission(PermissionModule.ADMIN, PermissionAction.VIEW)
  @Get()
  async list(@CurrentTenant() tenantId: string) {
    const data = await this.roleAdminService.list(tenantId);
    return { data };
  }

  @RequirePermission(PermissionModule.ADMIN, PermissionAction.CREATE)
  @Audited({ entityType: ROLE_ENTITY_TYPE, action: AuditAction.CREATE })
  @Post()
  async create(@CurrentTenant() tenantId: string, @Body(new ZodValidationPipe(createRoleRequestSchema)) dto: CreateRoleRequest) {
    const role = await this.roleAdminService.create(tenantId, dto);
    return {
      data: role,
      audit: { entityId: role.id, before: null, after: { name: role.name, permissions: role.permissions } },
    };
  }

  @RequirePermission(PermissionModule.ADMIN, PermissionAction.EDIT)
  @Audited({ entityType: ROLE_ENTITY_TYPE, action: AuditAction.UPDATE })
  @Patch(':id')
  async update(
    @CurrentTenant() tenantId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateRoleRequestSchema)) dto: UpdateRoleRequest,
  ) {
    const { before, after } = await this.roleAdminService.update(tenantId, id, dto);
    return {
      data: after,
      audit: { entityId: after.id, before, after: { name: after.name, permissions: after.permissions }, reason: dto.reason },
    };
  }
}
