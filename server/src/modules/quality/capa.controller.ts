import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { PermissionAction, PermissionModule, type AuthenticatedUser, type CapaData } from '@pharmaqms/shared';
import type { Response } from 'express';
import { CurrentSigningContext, type SigningContext } from '../../common/decorators/current-signing-context.decorator';
import { CurrentTenant } from '../../common/decorators/current-tenant.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { SignatureGuard } from '../../common/guards/signature.guard';
import { contentDisposition } from '../../common/http/content-disposition';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { CapaService } from './capa.service';
import {
  addCapaActionRequestSchema,
  cancelCapaRequestSchema,
  completeCapaActionRequestSchema,
  createCapaRequestSchema,
  exportCapasQuerySchema,
  extendCapaDueDateRequestSchema,
  linkCapaActionRevisionRequestSchema,
  listCapasQuerySchema,
  recordCapaEffectivenessRequestSchema,
  updateCapaActionRequestSchema,
  updateCapaDraftRequestSchema,
  type AddCapaActionRequest,
  type CancelCapaRequest,
  type CompleteCapaActionRequest,
  type CreateCapaRequest,
  type ExportCapasQuery,
  type ExtendCapaDueDateRequest,
  type LinkCapaActionRevisionRequest,
  type ListCapasQuery,
  type RecordCapaEffectivenessRequest,
  type UpdateCapaActionRequest,
  type UpdateCapaDraftRequest,
} from './dto/quality.dto';
import { forbidden, type UploadedQualityFile } from './quality-support';
import { QualityReportService } from './quality-report.service';

const actorOf = (user: AuthenticatedUser) => ({ userId: user.userId, fullName: user.fullName });

// CAPA (SPEC.md §7.6). Plan authoring is capa:create/edit; plan approval runs through PLT-4
// (CAPA-3); action evidence and completion belong to each action's owner (CAPA-2, e-signed);
// the effectiveness verdict and due-date extensions need capa:approve (CAPA-4/5).
@Controller('quality/capas')
export class CapaController {
  constructor(
    private readonly capaService: CapaService,
    private readonly reportService: QualityReportService,
  ) {}

  // CAPA-1 (and DEV-5 "raise a CAPA")
  @RequirePermission(PermissionModule.CAPA, PermissionAction.CREATE)
  @Post()
  async create(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Body(new ZodValidationPipe(createCapaRequestSchema)) dto: CreateCapaRequest) {
    return { data: await this.capaService.create(tenantId, actorOf(user), dto) };
  }

  @RequirePermission(PermissionModule.CAPA, PermissionAction.VIEW)
  @Get()
  async list(@CurrentTenant() tenantId: string, @Query(new ZodValidationPipe(listCapasQuerySchema)) query: ListCapasQuery) {
    const { items, total } = await this.capaService.list(tenantId, query);
    return { data: items, meta: { total, page: query.page, limit: query.limit } };
  }

  // CAPA-2: CAPAs I own or hold an action on.
  @Get('assigned')
  async listAssigned(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser) {
    return { data: await this.capaService.listAssigned(tenantId, user.userId) };
  }

  // CAPA-8
  @RequirePermission(PermissionModule.CAPA, PermissionAction.VIEW)
  @Get('metrics')
  async metrics(@CurrentTenant() tenantId: string, @Query(new ZodValidationPipe(listCapasQuerySchema)) query: ListCapasQuery) {
    return { data: await this.capaService.metrics(tenantId, query) };
  }

  // CAPA-8
  @RequirePermission(PermissionModule.CAPA, PermissionAction.VIEW)
  @Get('export')
  async export(@CurrentTenant() tenantId: string, @Query(new ZodValidationPipe(exportCapasQuerySchema)) query: ExportCapasQuery, @Res() res: Response): Promise<void> {
    const file = await this.reportService.exportCapas(tenantId, query);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', contentDisposition('attachment', file.fileName));
    res.send(file.body);
  }

  @Get(':id')
  async get(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    const capa = await this.capaService.get(tenantId, id);
    assertCanView(user, capa);
    return { data: capa };
  }

  // CAPA (SPEC.md §7.6): the printable record with its signature manifest — for whoever may view it.
  @Get(':id/record.pdf')
  async recordPdf(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Res() res: Response): Promise<void> {
    const capa = await this.capaService.get(tenantId, id);
    assertCanView(user, capa);
    const file = await this.reportService.capaRecordPdf(tenantId, capa);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', contentDisposition('attachment', file.fileName));
    res.send(file.body);
  }

  @RequirePermission(PermissionModule.CAPA, PermissionAction.EDIT)
  @Patch(':id')
  async updateDraft(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateCapaDraftRequestSchema)) dto: UpdateCapaDraftRequest,
  ) {
    return { data: await this.capaService.updateDraft(tenantId, id, actorOf(user), dto) };
  }

  // CAPA-2: plan lines (draft only).
  @RequirePermission(PermissionModule.CAPA, PermissionAction.EDIT)
  @Post(':id/actions')
  async addAction(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(addCapaActionRequestSchema)) dto: AddCapaActionRequest,
  ) {
    return { data: await this.capaService.addAction(tenantId, id, actorOf(user), dto) };
  }

  @RequirePermission(PermissionModule.CAPA, PermissionAction.EDIT)
  @Patch(':id/actions/:actionId')
  async updateAction(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('actionId') actionId: string,
    @Body(new ZodValidationPipe(updateCapaActionRequestSchema)) dto: UpdateCapaActionRequest,
  ) {
    return { data: await this.capaService.updateAction(tenantId, id, actionId, actorOf(user), dto) };
  }

  @RequirePermission(PermissionModule.CAPA, PermissionAction.EDIT)
  @Delete(':id/actions/:actionId')
  async removeAction(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Param('actionId') actionId: string) {
    return { data: await this.capaService.removeAction(tenantId, id, actionId, actorOf(user)) };
  }

  @RequirePermission(PermissionModule.CAPA, PermissionAction.EDIT)
  @Post(':id/cancel')
  async cancel(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cancelCapaRequestSchema)) dto: CancelCapaRequest,
  ) {
    return { data: await this.capaService.cancel(tenantId, id, actorOf(user), dto.reason) };
  }

  // CAPA-3
  @RequirePermission(PermissionModule.CAPA, PermissionAction.EDIT)
  @Post(':id/submit')
  async submitPlan(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return { data: await this.capaService.submitPlan(tenantId, id, { ...actorOf(user), roleId: user.roleId }) };
  }

  // CAPA-2: evidence first (multipart), then the signed completion below — SignatureGuard runs
  // before multer, so the two can't share one request. The owner check is in the service.
  @UseInterceptors(FileInterceptor('file'))
  @Post(':id/actions/:actionId/evidence')
  async uploadEvidence(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('actionId') actionId: string,
    @UploadedFile() file: UploadedQualityFile | undefined,
  ) {
    return { data: await this.capaService.uploadActionEvidence(tenantId, id, actionId, actorOf(user), file) };
  }

  @Get(':id/actions/:actionId/evidence')
  async downloadEvidence(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('actionId') actionId: string,
    @Res() res: Response,
  ): Promise<void> {
    assertCanView(user, await this.capaService.get(tenantId, id));
    const file = await this.capaService.getActionEvidence(tenantId, id, actionId);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', contentDisposition('inline', file.fileName));
    res.send(file.buffer);
  }

  // CAPA-7: link the revision that implements a document-revision action (owner or CAPA editor).
  @Post(':id/actions/:actionId/revision')
  async linkRevision(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('actionId') actionId: string,
    @Body(new ZodValidationPipe(linkCapaActionRevisionRequestSchema)) dto: LinkCapaActionRevisionRequest,
  ) {
    const canEditAny = user.permissions.includes(`${PermissionModule.CAPA}:${PermissionAction.EDIT}`);
    return { data: await this.capaService.linkActionRevision(tenantId, id, actionId, actorOf(user), dto.versionId, canEditAny) };
  }

  // CAPA-2 / Iron Rule 4: completion IS an e-signature by the action owner.
  @UseGuards(SignatureGuard)
  @Post(':id/actions/:actionId/complete')
  async completeAction(
    @CurrentTenant() tenantId: string,
    @CurrentSigningContext() signer: SigningContext,
    @Param('id') id: string,
    @Param('actionId') actionId: string,
    @Body(new ZodValidationPipe(completeCapaActionRequestSchema)) dto: CompleteCapaActionRequest,
  ) {
    return { data: await this.capaService.completeAction(tenantId, id, actionId, signer, dto) };
  }

  // CAPA-4 / Iron Rule 4: the effectiveness verdict IS an e-signature ("Verified by").
  @RequirePermission(PermissionModule.CAPA, PermissionAction.APPROVE)
  @UseGuards(SignatureGuard)
  @Post(':id/effectiveness')
  async recordEffectiveness(
    @CurrentTenant() tenantId: string,
    @CurrentSigningContext() signer: SigningContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(recordCapaEffectivenessRequestSchema)) dto: RecordCapaEffectivenessRequest,
  ) {
    return { data: await this.capaService.recordEffectiveness(tenantId, id, signer, dto) };
  }

  // CAPA-5
  @RequirePermission(PermissionModule.CAPA, PermissionAction.APPROVE)
  @Post(':id/due-date')
  async extendDueDate(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(extendCapaDueDateRequestSchema)) dto: ExtendCapaDueDateRequest,
  ) {
    return { data: await this.capaService.extendDueDate(tenantId, id, actorOf(user), dto) };
  }
}

function assertCanView(user: AuthenticatedUser, capa: CapaData): void {
  if (user.permissions.includes(`${PermissionModule.CAPA}:${PermissionAction.VIEW}`)) return;
  if (capa.ownerUserId === user.userId || capa.actions.some((action) => action.ownerUserId === user.userId)) return;
  throw forbidden('You do not have permission to view this CAPA.');
}
