import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { auditExportQuerySchema, auditHistoryQuerySchema, type AuditExportQuery, type AuditHistoryQuery } from '@pharmaqms/shared';
import type { Response } from 'express';
import { CurrentTenant } from '../../common/decorators/current-tenant.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AuditExportService } from './audit-export.service';
import { AuditService } from './audit.service';
import { auditEventsToCsv } from './csv.util';
import { contentDisposition } from '../../common/http/content-disposition';

// PLT-2: generic per-record history + CSV export, shared by every future business module.
// No extra @RequirePermission() beyond authentication (already enforced globally) — a caller can
// only have an entityId to ask about if they reached it through that module's own view-gated
// endpoint in the first place; finer per-module authorization can layer on top later.
@Controller('audit')
export class AuditController {
  constructor(
    private readonly auditService: AuditService,
    private readonly auditExportService: AuditExportService,
  ) {}

  @Get(':entityType/:entityId/history')
  async getHistory(
    @CurrentTenant() tenantId: string,
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
    @Query(new ZodValidationPipe(auditHistoryQuerySchema)) query: AuditHistoryQuery,
  ) {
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
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
    @Query(new ZodValidationPipe(auditExportQuerySchema)) query: AuditExportQuery,
    @Res() res: Response,
  ): Promise<void> {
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
    @Param('entityType') entityType: string,
    @Query(new ZodValidationPipe(auditExportQuerySchema)) query: AuditExportQuery,
    @Res() res: Response,
  ): Promise<void> {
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
