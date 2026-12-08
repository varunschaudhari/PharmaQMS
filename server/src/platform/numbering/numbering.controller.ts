import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AuditAction, PermissionAction, PermissionModule } from '@pharmaqms/shared';
import { Audited } from '../../common/decorators/audited.decorator';
import { CurrentTenant } from '../../common/decorators/current-tenant.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  createNumberingSchemeRequestSchema,
  previewNumberQuerySchema,
  updateNumberingSchemeRequestSchema,
  type CreateNumberingSchemeRequest,
  type PreviewNumberQuery,
  type UpdateNumberingSchemeRequest,
} from './dto/numbering.dto';
import { NumberingService } from './numbering.service';

@Controller('numbering')
export class NumberingController {
  constructor(private readonly numberingService: NumberingService) {}

  @RequirePermission(PermissionModule.ADMIN, PermissionAction.VIEW)
  @Get('schemes')
  async listSchemes(@CurrentTenant() tenantId: string) {
    const data = await this.numberingService.listSchemes(tenantId);
    return { data };
  }

  @RequirePermission(PermissionModule.ADMIN, PermissionAction.CREATE)
  @Audited({ entityType: 'NumberingScheme', action: AuditAction.CREATE })
  @Post('schemes')
  async createScheme(
    @CurrentTenant() tenantId: string,
    @Body(new ZodValidationPipe(createNumberingSchemeRequestSchema)) dto: CreateNumberingSchemeRequest,
  ) {
    const scheme = await this.numberingService.createScheme({ tenantId, ...dto });
    return { data: scheme, audit: { entityId: scheme.id, before: null, after: scheme as unknown as Record<string, unknown> } };
  }

  @RequirePermission(PermissionModule.ADMIN, PermissionAction.EDIT)
  @Audited({ entityType: 'NumberingScheme', action: AuditAction.UPDATE })
  @Patch('schemes/:id')
  async updateScheme(
    @CurrentTenant() tenantId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateNumberingSchemeRequestSchema)) dto: UpdateNumberingSchemeRequest,
  ) {
    const { before, after } = await this.numberingService.updateScheme(tenantId, id, dto);
    return { data: after, audit: { entityId: after.id, before, after: after as unknown as Record<string, unknown> } };
  }

  // PLT-5: shows the next number a scheme would issue without issuing it. Numbers are only ever
  // issued in-process, when a record is created (CLAUDE.md: "Entity codes come from PLT-5 — never
  // generate identifiers inline"); there is no endpoint that takes one by hand, so the sequence
  // has no gaps.
  @RequirePermission(PermissionModule.ADMIN, PermissionAction.VIEW)
  @Get('preview')
  async preview(
    @CurrentTenant() tenantId: string,
    @Query(new ZodValidationPipe(previewNumberQuerySchema)) query: PreviewNumberQuery,
  ) {
    const code = await this.numberingService.previewNextNumber(tenantId, query.entityType, query.departmentCode);
    return { data: { code } };
  }
}
