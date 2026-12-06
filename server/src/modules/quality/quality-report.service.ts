import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { CapaData, ChangeRequestData, DeviationData, ExportCapasQuery, ExportChangeRequestsQuery, ExportDeviationsQuery } from '@pharmaqms/shared';
import { Model } from 'mongoose';
import { REPORT_LETTERHEAD_PDF_OPTIONS } from '../../common/pdf/pdf-letterhead';
import { PdfRenderService } from '../../common/pdf/pdf-render.service';
import { EsignService } from '../../platform/esign/esign.service';
import { Department, DepartmentDocument } from '../../platform/tenant/schemas/department.schema';
import { Tenant, TenantDocument } from '../../platform/tenant/schemas/tenant.schema';
import { resolveTenantTimezone } from '../../platform/tenant/tenant-settings.util';
import { CapaService } from './capa.service';
import { ChangeRequestService } from './change-request.service';
import { DeviationService } from './deviation.service';
import { CAPA_ENTITY_TYPE, CHANGE_REQUEST_ENTITY_TYPE, DEVIATION_ENTITY_TYPE } from './quality-entity-types';
import { capaRecordHtml, changeRequestRecordHtml, deviationRecordHtml } from './quality-record-pdf.util';
import {
  capaRegisterCsv,
  capaRegisterHtml,
  changeRegisterCsv,
  changeRegisterHtml,
  describeFilters,
  deviationRegisterCsv,
  deviationRegisterHtml,
} from './quality-register.util';

export interface QualityExportFile {
  body: Buffer | string;
  contentType: string;
  fileName: string;
}

// DEV-9 / CAPA-8 / CHG-9: register exports (CSV and PDF) over the same filters as the on-screen register.
@Injectable()
export class QualityReportService {
  constructor(
    private readonly deviationService: DeviationService,
    private readonly capaService: CapaService,
    private readonly changeService: ChangeRequestService,
    private readonly pdfRenderService: PdfRenderService,
    @InjectModel(Department.name) private readonly departmentModel: Model<DepartmentDocument>,
    @InjectModel(Tenant.name) private readonly tenantModel: Model<TenantDocument>,
    // PLT-3 / SPEC.md §5.2: each record PDF carries the record's signature manifest.
    private readonly esignService: EsignService,
  ) {}

  // DEV / CAPA / CHG (SPEC.md §7.5–7.7): one printable record with its signature manifest. The
  // caller has already loaded the record and checked the reader may see it.
  async deviationRecordPdf(tenantId: string, deviation: DeviationData): Promise<QualityExportFile> {
    const [tenant, signatures, department] = await Promise.all([
      this.tenantModel.findById(tenantId),
      this.esignService.findForEntity(tenantId, DEVIATION_ENTITY_TYPE, deviation.id),
      deviation.departmentId ? this.departmentModel.findOne({ _id: deviation.departmentId, tenantId }) : Promise.resolve(null),
    ]);
    const html = deviationRecordHtml(deviation, signatures, department?.name ?? null, resolveTenantTimezone(tenant));
    return this.recordPdf(html, deviation.deviationNumber);
  }

  async capaRecordPdf(tenantId: string, capa: CapaData): Promise<QualityExportFile> {
    const capaNumber = async (id: string | null): Promise<string | null> => {
      if (!id) return null;
      try {
        return (await this.capaService.findOrThrow(tenantId, id)).capaNumber;
      } catch {
        return null;
      }
    };
    const [tenant, signatures, department, predecessor, followUp] = await Promise.all([
      this.tenantModel.findById(tenantId),
      this.esignService.findForEntity(tenantId, CAPA_ENTITY_TYPE, capa.id),
      capa.departmentId ? this.departmentModel.findOne({ _id: capa.departmentId, tenantId }) : Promise.resolve(null),
      capaNumber(capa.predecessorCapaId),
      capaNumber(capa.followUpCapaId),
    ]);
    const html = capaRecordHtml(capa, signatures, department?.name ?? null, { predecessor, followUp }, resolveTenantTimezone(tenant));
    return this.recordPdf(html, capa.capaNumber);
  }

  async changeRequestRecordPdf(tenantId: string, change: ChangeRequestData): Promise<QualityExportFile> {
    const [tenant, signatures] = await Promise.all([
      this.tenantModel.findById(tenantId),
      this.esignService.findForEntity(tenantId, CHANGE_REQUEST_ENTITY_TYPE, change.id),
    ]);
    return this.recordPdf(changeRequestRecordHtml(change, signatures, resolveTenantTimezone(tenant)), change.changeNumber);
  }

  private async recordPdf(html: string, recordNumber: string): Promise<QualityExportFile> {
    const pdf = await this.pdfRenderService.render(html, { preferCSSPageSize: true, ...REPORT_LETTERHEAD_PDF_OPTIONS });
    return { body: pdf, contentType: 'application/pdf', fileName: `${recordNumber}.pdf` };
  }

  async exportDeviations(tenantId: string, query: ExportDeviationsQuery): Promise<QualityExportFile> {
    const { format, ...filters } = query;
    const [items, departments, tenant] = await Promise.all([
      this.deviationService.listAll(tenantId, filters),
      this.departmentModel.find({ tenantId }, { name: 1 }),
      this.tenantModel.findById(tenantId),
    ]);
    const timeZone = resolveTenantTimezone(tenant);
    const departmentNames = new Map(departments.map((department) => [department._id.toString(), department.name]));
    if (format === 'csv') {
      return { body: deviationRegisterCsv(items, departmentNames, timeZone), contentType: 'text/csv', fileName: 'deviation-register.csv' };
    }
    const trend = await this.deviationService.trend(tenantId, filters);
    const html = deviationRegisterHtml(items, trend, departmentNames, describeFilters(filters), timeZone);
    const pdf = await this.pdfRenderService.render(html, { preferCSSPageSize: true, ...REPORT_LETTERHEAD_PDF_OPTIONS });
    return { body: pdf, contentType: 'application/pdf', fileName: 'deviation-register.pdf' };
  }

  async exportCapas(tenantId: string, query: ExportCapasQuery): Promise<QualityExportFile> {
    const { format, ...filters } = query;
    const items = await this.capaService.listAll(tenantId, filters);
    if (format === 'csv') {
      return { body: capaRegisterCsv(items), contentType: 'text/csv', fileName: 'capa-register.csv' };
    }
    const [metrics, tenant] = await Promise.all([this.capaService.metrics(tenantId, filters), this.tenantModel.findById(tenantId)]);
    const html = capaRegisterHtml(items, metrics, describeFilters(filters), resolveTenantTimezone(tenant));
    const pdf = await this.pdfRenderService.render(html, { preferCSSPageSize: true, ...REPORT_LETTERHEAD_PDF_OPTIONS });
    return { body: pdf, contentType: 'application/pdf', fileName: 'capa-register.pdf' };
  }

  async exportChangeRequests(tenantId: string, query: ExportChangeRequestsQuery): Promise<QualityExportFile> {
    const { format, ...filters } = query;
    const [items, tenant] = await Promise.all([this.changeService.listAll(tenantId, filters), this.tenantModel.findById(tenantId)]);
    const timeZone = resolveTenantTimezone(tenant);
    if (format === 'csv') {
      return { body: changeRegisterCsv(items, timeZone), contentType: 'text/csv', fileName: 'change-control-register.csv' };
    }
    const ageing = await this.changeService.ageing(tenantId, filters);
    const html = changeRegisterHtml(items, ageing, describeFilters(filters), timeZone);
    const pdf = await this.pdfRenderService.render(html, { preferCSSPageSize: true, ...REPORT_LETTERHEAD_PDF_OPTIONS });
    return { body: pdf, contentType: 'application/pdf', fileName: 'change-control-register.pdf' };
  }
}
