import { Controller, Get, HttpStatus, Param, Query, Res } from '@nestjs/common';
import {
  ErrorCode,
  auditExportQuerySchema,
  auditHistoryQuerySchema,
  type AuditExportQuery,
  type AuditHistoryQuery,
  type AuthenticatedUser,
} from '@pharmaqms/shared';
import type { Response } from 'express';
import { CurrentTenant } from '../../common/decorators/current-tenant.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AppException } from '../../common/exceptions/app.exception';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AuditAccessRegistry } from './audit-access.registry';
import { AuditExportService } from './audit-export.service';
import { AuditService } from './audit.service';
import { auditEventsToCsv } from './csv.util';
import { contentDisposition } from '../../common/http/content-disposition';

// PLT-2: generic per-record history + CSV/PDF export, shared by every business module. SPEC §5.3:
// the trail holds the record's field values, so reading or exporting it needs the permission that
// lets you view that kind of record (AuditAccessRegistry; admin:view for anything unregistered).
const USER_ENTITY_TYPE = 'User';

@Controller('audit')
export class AuditController {
  constructor(
    private readonly auditService: AuditService,
    private readonly auditExportService: AuditExportService,
    private readonly accessRegistry: AuditAccessRegistry,
  ) {}

  // `entityId` is given for one record's trail: anyone may read their OWN user account's history
  // (their sign-ins, password changes); the module-wide export never has that exception.
  private assertCanRead(user: AuthenticatedUser, entityType: string, entityId?: string): void {
    if (entityType === USER_ENTITY_TYPE && entityId !== undefined && entityId === user.userId) return;
    if (!user.permissions.includes(this.accessRegistry.requiredPermission(entityType))) {
      throw new AppException(ErrorCode.PERMISSION_DENIED, 'You do not have permission to view this audit trail.', HttpStatus.FORBIDDEN);
    }
  }

  @Get(':entityType/:entityId/history')
  async getHistory(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
    @Query(new ZodValidationPipe(auditHistoryQuerySchema)) query: AuditHistoryQuery,
  ) {
    this.assertCanRead(user, entityType, entityId);
    const { items, total } = await this.auditService.findHistory(
      tenantId,
      entityType,
      entityId,
      query.page,
      query.limit,
    );
    return { data: items, meta: { page: query.page, limit: query.limit, total } };
  }

  // PLT-2 (SPEC.md §5.1): "exportable (PDF/CSV) for inspections" — ?format=pdf|csv (CSV default).
  @Get(':entityType/:entityId/history/export')
  async exportRecordHistory(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
    @Query(new ZodValidationPipe(auditExportQuerySchema)) query: AuditExportQuery,
    @Res() res: Response,
  ): Promise<void> {
    this.assertCanRead(user, entityType, entityId);
    const events = await this.auditService.findAllForRecord(tenantId, entityType, entityId);
    const baseName = safeFileName(`${entityType}-${entityId}-history`);
    if (query.format === 'pdf') {
      const pdf = await this.auditExportService.renderPdf(tenantId, `Audit Trail — ${entityType}`, `Record ${entityId}`, events);
      sendFile(res, 'application/pdf', `${baseName}.pdf`, pdf);
      return;
    }
    sendFile(res, 'text/csv', `${baseName}.csv`, auditEventsToCsv(events));
  }

  @Get(':entityType/export')
  async exportModuleHistory(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('entityType') entityType: string,
    @Query(new ZodValidationPipe(auditExportQuerySchema)) query: AuditExportQuery,
    @Res() res: Response,
  ): Promise<void> {
    this.assertCanRead(user, entityType);
    const events = await this.auditService.findAllForModule(tenantId, entityType);
    const baseName = safeFileName(`${entityType}-history`);
    if (query.format === 'pdf') {
      const pdf = await this.auditExportService.renderPdf(tenantId, `Audit Trail — ${entityType}`, 'All records of this type', events);
      sendFile(res, 'application/pdf', `${baseName}.pdf`, pdf);
      return;
    }
    sendFile(res, 'text/csv', `${baseName}.csv`, auditEventsToCsv(events));
  }
}

// Path params end up in a header — keep the filename to a safe ASCII subset.
function safeFileName(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, '_');
}

function sendFile(res: Response, contentType: string, filename: string, body: string | Buffer): void {
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', contentDisposition('attachment', filename));
  res.send(body);
}
