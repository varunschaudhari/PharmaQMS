import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { AuditEventData } from '@pharmaqms/shared';
import { Model } from 'mongoose';
import { REPORT_LETTERHEAD_PDF_OPTIONS } from '../../common/pdf/pdf-letterhead';
import { PdfRenderService } from '../../common/pdf/pdf-render.service';
import { Tenant, TenantDocument } from '../tenant/schemas/tenant.schema';
import { resolveTenantTimezone } from '../tenant/tenant-settings.util';
import { auditTrailHtml } from './audit-trail-html';

// PLT-2 (SPEC.md §5.1): renders an already-fetched, tenant-scoped list of audit events as a PDF.
// Read-only — never touches the auditEvents collection itself (Iron Rule 2).
@Injectable()
export class AuditExportService {
  constructor(
    private readonly pdfRenderService: PdfRenderService,
    @InjectModel(Tenant.name) private readonly tenantModel: Model<TenantDocument>,
  ) {}

  async renderPdf(tenantId: string, title: string, subtitle: string, events: AuditEventData[]): Promise<Buffer> {
    const timeZone = resolveTenantTimezone(await this.tenantModel.findById(tenantId));
    const html = auditTrailHtml({ title, subtitle, events, timeZone });
    return this.pdfRenderService.render(html, { preferCSSPageSize: true, ...REPORT_LETTERHEAD_PDF_OPTIONS });
  }
}
