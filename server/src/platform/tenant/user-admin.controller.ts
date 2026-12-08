import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  auditHistoryQuerySchema,
  AuditAction,
  PermissionAction,
  PermissionModule,
  resetUserPasswordRequestSchema,
  type AuditHistoryQuery,
  type AuthenticatedUser,
  type ResetUserPasswordRequest,
} from '@pharmaqms/shared';
import { Audited } from '../../common/decorators/audited.decorator';
import { CurrentTenant } from '../../common/decorators/current-tenant.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  createUserRequestSchema,
  resetSigningPinRequestSchema,
  updateUserRequestSchema,
  type CreateUserRequest,
  type ResetSigningPinRequest,
  type UpdateUserRequest,
} from './dto/tenant.dto';
import { UserAdminService, type AdminActor } from './user-admin.service';

@Controller('admin/users')
export class UserAdminController {
  constructor(private readonly userAdminService: UserAdminService) {}

  @RequirePermission(PermissionModule.ADMIN, PermissionAction.VIEW)
  @Get()
  async list(
    @CurrentTenant() tenantId: string,
    @Query(new ZodValidationPipe(auditHistoryQuerySchema)) query: AuditHistoryQuery,
  ) {
    const { items, meta } = await this.userAdminService.listUsers(tenantId, query.page, query.limit);
    return { data: items, meta };
  }

  @RequirePermission(PermissionModule.ADMIN, PermissionAction.VIEW)
  @Get('roles')
  async listRoles(@CurrentTenant() tenantId: string) {
    const data = await this.userAdminService.listRoles(tenantId);
    return { data };
  }

  @RequirePermission(PermissionModule.ADMIN, PermissionAction.CREATE)
  @Audited({ entityType: 'User', action: AuditAction.CREATE })
  @Post()
  async create(
    @CurrentTenant() tenantId: string,
    @Body(new ZodValidationPipe(createUserRequestSchema)) dto: CreateUserRequest,
  ) {
    const user = await this.userAdminService.createUser({ tenantId, ...dto });
    return {
      data: user,
      audit: { entityId: user.id, before: null, after: user as unknown as Record<string, unknown> },
    };
  }

  @RequirePermission(PermissionModule.ADMIN, PermissionAction.EDIT)
  @Audited({ entityType: 'User', action: AuditAction.UPDATE })
  @Patch(':id')
  async update(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateUserRequestSchema)) dto: UpdateUserRequest,
  ) {
    const { before, after } = await this.userAdminService.updateUser(tenantId, actorOf(user), id, dto);
    return {
      data: after,
      // SPEC.md §5.1: the mandatory reason travels into the audit event.
      audit: { entityId: after.id, before, after: after as unknown as Record<string, unknown>, reason: dto.reason },
    };
  }

  // PLT-1 (SPEC.md §5.3): set a temporary password the user must change at their next sign-in;
  // audited (never the password) with the mandatory reason.
  @RequirePermission(PermissionModule.ADMIN, PermissionAction.EDIT)
  @Audited({ entityType: 'User', action: AuditAction.PASSWORD_RESET })
  @Post(':id/reset-password')
  async resetPassword(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(resetUserPasswordRequestSchema)) dto: ResetUserPasswordRequest,
  ) {
    const { before, after, user: updated } = await this.userAdminService.resetPassword(tenantId, actorOf(user), id, dto.temporaryPassword);
    return { data: updated, audit: { entityId: updated.id, before, after, reason: dto.reason } };
  }

  // PLT-3 (SPEC.md §5.2): clear a user's signing PIN; audited with the mandatory reason.
  @RequirePermission(PermissionModule.ADMIN, PermissionAction.EDIT)
  @Audited({ entityType: 'User', action: AuditAction.SIGNING_PIN_RESET })
  @Post(':id/reset-signing-pin')
  async resetSigningPin(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(resetSigningPinRequestSchema)) dto: ResetSigningPinRequest,
  ) {
    const { before, after } = await this.userAdminService.resetSigningPin(tenantId, actorOf(user), id);
    return { data: after, audit: { entityId: after.id, before, after: { pinSetAt: null }, reason: dto.reason } };
  }
}

// isPlatformAdmin here is the live value SessionActivityGuard re-read for this request (PLT-8).
function actorOf(user: AuthenticatedUser): AdminActor {
  return { userId: user.userId, isPlatformAdmin: user.isPlatformAdmin };
}
