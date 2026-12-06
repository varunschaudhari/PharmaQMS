import { Body, Controller, Get, Param, Patch, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { PermissionAction, PermissionModule, type AuthenticatedUser, type DeviationData } from '@pharmaqms/shared';
import type { Response } from 'express';
import { CurrentSigningContext, type SigningContext } from '../../common/decorators/current-signing-context.decorator';
import { CurrentTenant } from '../../common/decorators/current-tenant.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { SignatureGuard } from '../../common/guards/signature.guard';
import { contentDisposition } from '../../common/http/content-disposition';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { DeviationService } from './deviation.service';
import {
  addDeviationAddendumRequestSchema,
  cancelDeviationRequestSchema,
  createDeviationRequestSchema,
  exportDeviationsQuerySchema,
  extendDeviationDueDateRequestSchema,
  linkDeviationCapaRequestSchema,
  listDeviationsQuerySchema,
  triageDeviationRequestSchema,
  updateDeviationDraftRequestSchema,
  updateDeviationInvestigationRequestSchema,
  type AddDeviationAddendumRequest,
  type CancelDeviationRequest,
  type CreateDeviationRequest,
  type ExportDeviationsQuery,
  type ExtendDeviationDueDateRequest,
  type LinkDeviationCapaRequest,
  type ListDeviationsQuery,
  type TriageDeviationRequest,
  type UpdateDeviationDraftRequest,
  type UpdateDeviationInvestigationRequest,
} from './dto/quality.dto';
import { forbidden, type UploadedQualityFile } from './quality-support';
import { QualityReportService } from './quality-report.service';

const can = (user: AuthenticatedUser, action: PermissionAction): boolean => user.permissions.includes(`${PermissionModule.DEVIATIONS}:${action}`);
const actorOf = (user: AuthenticatedUser) => ({ userId: user.userId, fullName: user.fullName });

// DEV (SPEC.md §7.5). Reporting is open to every signed-in user (DEV-1/2: anyone on the floor can
// report); the reporter keeps access to their own report and the assigned investigator to theirs.
// Register, triage, closure and extensions are permission-gated; triage is e-signed (Iron Rule 4).
@Controller('quality/deviations')
export class DeviationsController {
  constructor(
    private readonly deviationService: DeviationService,
    private readonly reportService: QualityReportService,
  ) {}

  // DEV-1 / DEV-2 / DEV-8
  @Post()
  async create(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createDeviationRequestSchema)) dto: CreateDeviationRequest,
  ) {
    return { data: await this.deviationService.create(tenantId, actorOf(user), dto) };
  }

  @RequirePermission(PermissionModule.DEVIATIONS, PermissionAction.VIEW)
  @Get()
  async list(@CurrentTenant() tenantId: string, @Query(new ZodValidationPipe(listDeviationsQuerySchema)) query: ListDeviationsQuery) {
    const { items, total } = await this.deviationService.list(tenantId, query);
    return { data: items, meta: { total, page: query.page, limit: query.limit } };
  }

  // DEV-1 / DEV-4: my reports and investigations.
  @Get('assigned')
  async listAssigned(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser) {
    return { data: await this.deviationService.listAssigned(tenantId, user.userId) };
  }

  // DEV-9
  @RequirePermission(PermissionModule.DEVIATIONS, PermissionAction.VIEW)
  @Get('trend')
  async trend(@CurrentTenant() tenantId: string, @Query(new ZodValidationPipe(listDeviationsQuerySchema)) query: ListDeviationsQuery) {
    return { data: await this.deviationService.trend(tenantId, query) };
  }

  // DEV-9
  @RequirePermission(PermissionModule.DEVIATIONS, PermissionAction.VIEW)
  @Get('export')
  async export(
    @CurrentTenant() tenantId: string,
    @Query(new ZodValidationPipe(exportDeviationsQuerySchema)) query: ExportDeviationsQuery,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.reportService.exportDeviations(tenantId, query);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', contentDisposition('attachment', file.fileName));
    res.send(file.body);
  }

  @Get(':id')
  async get(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    const deviation = await this.deviationService.get(tenantId, id);
    this.assertCanView(user, deviation);
    return { data: deviation };
  }

  // DEV (SPEC.md §7.5): the printable record with its signature manifest — for whoever may view it.
  @Get(':id/record.pdf')
  async recordPdf(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Res() res: Response): Promise<void> {
    const deviation = await this.deviationService.get(tenantId, id);
    this.assertCanView(user, deviation);
    const file = await this.reportService.deviationRecordPdf(tenantId, deviation);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', contentDisposition('attachment', file.fileName));
    res.send(file.body);
  }

  @Patch(':id')
  async updateDraft(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateDeviationDraftRequestSchema)) dto: UpdateDeviationDraftRequest,
  ) {
    await this.assertReporterOrEditor(tenantId, user, id);
    return { data: await this.deviationService.updateDraft(tenantId, id, actorOf(user), dto) };
  }

  @Post(':id/log')
  async log(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.assertReporterOrEditor(tenantId, user, id);
    return { data: await this.deviationService.log(tenantId, id, actorOf(user)) };
  }

  @Post(':id/cancel')
  async cancel(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cancelDeviationRequestSchema)) dto: CancelDeviationRequest,
  ) {
    await this.assertReporterOrEditor(tenantId, user, id);
    return { data: await this.deviationService.cancel(tenantId, id, actorOf(user), dto.reason) };
  }

  // DEV-3 / Iron Rule 4: triage IS an e-signature ("Reviewed by").
  @RequirePermission(PermissionModule.DEVIATIONS, PermissionAction.APPROVE)
  @UseGuards(SignatureGuard)
  @Post(':id/triage')
  async triage(
    @CurrentTenant() tenantId: string,
    @CurrentSigningContext() signer: SigningContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(triageDeviationRequestSchema)) dto: TriageDeviationRequest,
  ) {
    return { data: await this.deviationService.triage(tenantId, id, signer, dto) };
  }

  // DEV-4
  @Patch(':id/investigation')
  async updateInvestigation(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateDeviationInvestigationRequestSchema)) dto: UpdateDeviationInvestigationRequest,
  ) {
    await this.assertInvestigatorOrEditor(tenantId, user, id);
    return { data: await this.deviationService.updateInvestigation(tenantId, id, actorOf(user), dto) };
  }

  // DEV-4
  @UseInterceptors(FileInterceptor('file'))
  @Post(':id/attachments')
  async addAttachment(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @UploadedFile() file: UploadedQualityFile | undefined,
  ) {
    await this.assertInvestigatorOrEditor(tenantId, user, id);
    return { data: await this.deviationService.addAttachment(tenantId, id, actorOf(user), file) };
  }

  @Get(':id/attachments/:attachmentId')
  async downloadAttachment(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
    @Res() res: Response,
  ): Promise<void> {
    this.assertCanView(user, await this.deviationService.get(tenantId, id));
    const file = await this.deviationService.getAttachment(tenantId, id, attachmentId);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', contentDisposition('inline', file.fileName));
    res.send(file.buffer);
  }

  // DEV-7: extensions need QA approval permission and a reason.
  @RequirePermission(PermissionModule.DEVIATIONS, PermissionAction.APPROVE)
  @Post(':id/due-date')
  async extendDueDate(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(extendDeviationDueDateRequestSchema)) dto: ExtendDeviationDueDateRequest,
  ) {
    return { data: await this.deviationService.extendDueDate(tenantId, id, actorOf(user), dto) };
  }

  // DEV-5: link an existing CAPA (raising a new one goes through POST /quality/capas).
  @RequirePermission(PermissionModule.DEVIATIONS, PermissionAction.EDIT)
  @Post(':id/capas')
  async linkCapa(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(linkDeviationCapaRequestSchema)) dto: LinkDeviationCapaRequest,
  ) {
    return { data: await this.deviationService.linkCapa(tenantId, id, actorOf(user), dto.capaId, dto.requiredForClosure) };
  }

  // DEV-6: hand the investigation to the QA closure workflow.
  @Post(':id/submit-closure')
  async submitForClosure(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.assertInvestigatorOrEditor(tenantId, user, id);
    return { data: await this.deviationService.submitForClosure(tenantId, id, { ...actorOf(user), roleId: user.roleId }) };
  }

  // DEV-6
  @RequirePermission(PermissionModule.DEVIATIONS, PermissionAction.EDIT)
  @Post(':id/addenda')
  async addAddendum(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(addDeviationAddendumRequestSchema)) dto: AddDeviationAddendumRequest,
  ) {
    return { data: await this.deviationService.addAddendum(tenantId, id, actorOf(user), dto.text) };
  }

  private assertCanView(user: AuthenticatedUser, deviation: DeviationData): void {
    if (can(user, PermissionAction.VIEW) || deviation.reportedByUserId === user.userId || deviation.investigatorUserId === user.userId) return;
    throw forbidden('You do not have permission to view this deviation.');
  }

  private async assertReporterOrEditor(tenantId: string, user: AuthenticatedUser, id: string): Promise<void> {
    if (can(user, PermissionAction.EDIT)) return;
    const deviation = await this.deviationService.get(tenantId, id);
    if (deviation.reportedByUserId !== user.userId) throw forbidden('Only the reporter or a deviation editor can change this draft.');
  }

  private async assertInvestigatorOrEditor(tenantId: string, user: AuthenticatedUser, id: string): Promise<void> {
    if (can(user, PermissionAction.EDIT)) return;
    const deviation = await this.deviationService.get(tenantId, id);
    if (deviation.investigatorUserId !== user.userId) throw forbidden('Only the assigned investigator or a deviation editor can do this.');
  }
}
