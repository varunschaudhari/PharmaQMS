import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { PermissionAction, PermissionModule, type AuthenticatedUser } from '@pharmaqms/shared';
import { CurrentTenant } from '../../common/decorators/current-tenant.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  createSparePartRequestSchema,
  listSparePartsQuerySchema,
  transitionSparePartStatusRequestSchema,
  updateSparePartRequestSchema,
  type CreateSparePartRequest,
  type ListSparePartsQuery,
  type TransitionSparePartStatusRequest,
  type UpdateSparePartRequest,
} from './dto/equipment.dto';
import { SparePartService } from './spare-part.service';

// EQP-12 (SPEC.md §7.3): spare-parts catalog + equipment linkage — equipment:view/edit gated,
// same permission split calibration-agency management already uses (no signature — nothing here
// is being attested).
@Controller('equipment/spare-parts')
export class SparePartController {
  constructor(private readonly sparePartService: SparePartService) {}

  @RequirePermission(PermissionModule.EQUIPMENT, PermissionAction.EDIT)
  @Post()
  async create(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createSparePartRequestSchema)) dto: CreateSparePartRequest,
  ) {
    const data = await this.sparePartService.create(tenantId, dto, { userId: user.userId, fullName: user.fullName });
    return { data };
  }

  @RequirePermission(PermissionModule.EQUIPMENT, PermissionAction.VIEW)
  @Get()
  async list(@CurrentTenant() tenantId: string, @Query(new ZodValidationPipe(listSparePartsQuerySchema)) query: ListSparePartsQuery) {
    const { items, total } = await this.sparePartService.list(tenantId, query);
    return { data: items, meta: { page: query.page, limit: query.limit, total } };
  }

  @RequirePermission(PermissionModule.EQUIPMENT, PermissionAction.VIEW)
  @Get(':id')
  async get(@CurrentTenant() tenantId: string, @Param('id') id: string) {
    const data = await this.sparePartService.get(tenantId, id);
    return { data };
  }

  @RequirePermission(PermissionModule.EQUIPMENT, PermissionAction.EDIT)
  @Patch(':id')
  async update(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateSparePartRequestSchema)) dto: UpdateSparePartRequest,
  ) {
    const { after } = await this.sparePartService.update(tenantId, id, dto, { userId: user.userId, fullName: user.fullName });
    return { data: after };
  }

  @RequirePermission(PermissionModule.EQUIPMENT, PermissionAction.EDIT)
  @Post(':id/status')
  async transitionStatus(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(transitionSparePartStatusRequestSchema)) dto: TransitionSparePartStatusRequest,
  ) {
    const { after } = await this.sparePartService.transitionStatus(tenantId, id, dto.status, { userId: user.userId, fullName: user.fullName }, dto.reason);
    return { data: after };
  }
}
