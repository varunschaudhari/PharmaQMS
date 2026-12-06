import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  PermissionAction,
  PermissionModule,
  addChangeLinkRequestSchema,
  addChangeTaskRequestSchema,
  assignChangeAssessorsRequestSchema,
  cancelChangeRequestRequestSchema,
  changeLinkEntityTypeSchema,
  classifyChangeRiskRequestSchema,
  completeChangeTaskRequestSchema,
  createChangeRequestRequestSchema,
  exportChangeRequestsQuerySchema,
  listChangeRequestsQuerySchema,
  openChangeRequestsForEntityQuerySchema,
  recordChangeImpactRequestSchema,
  returnChangeToImplementationRequestSchema,
  updateChangeLinkRequestSchema,
  updateChangeRequestDraftRequestSchema,
  updateChangeTaskRequestSchema,
  verifyChangeClosureRequestSchema,
  type AddChangeLinkRequest,
  type AddChangeTaskRequest,
  type AssignChangeAssessorsRequest,
  type AuthenticatedUser,
  type CancelChangeRequestRequest,
  type ChangeLinkEntityType,
  type ChangeRequestData,
  type ClassifyChangeRiskRequest,
  type CompleteChangeTaskRequest,
  type CreateChangeRequestRequest,
  type ExportChangeRequestsQuery,
  type ListChangeRequestsQuery,
  type OpenChangeRequestsForEntityQuery,
  type RecordChangeImpactRequest,
  type ReturnChangeToImplementationRequest,
  type UpdateChangeLinkRequest,
  type UpdateChangeRequestDraftRequest,
  type UpdateChangeTaskRequest,
  type VerifyChangeClosureRequest,
} from '@pharmaqms/shared';
import type { Response } from 'express';
import { CurrentSigningContext, type SigningContext } from '../../common/decorators/current-signing-context.decorator';
import { CurrentTenant } from '../../common/decorators/current-tenant.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { SignatureGuard } from '../../common/guards/signature.guard';
import { contentDisposition } from '../../common/http/content-disposition';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { ChangeRequestService } from './change-request.service';
import { badRequest, forbidden, type UploadedQualityFile } from './quality-support';
import { QualityReportService } from './quality-report.service';

const can = (user: AuthenticatedUser, action: PermissionAction): boolean => user.permissions.includes(`${PermissionModule.CHANGE_CONTROL}:${action}`);
const actorOf = (user: AuthenticatedUser) => ({ userId: user.userId, fullName: user.fullName });

function linkEntityType(value: string): ChangeLinkEntityType {
  const parsed = changeLinkEntityTypeSchema.safeParse(value);
  if (!parsed.success) throw badRequest('Unknown link type.');
  return parsed.data;
}

// CHG (SPEC.md §7.7). Raising needs change_control:create; editing drafts, links, tasks and moving
// through the lifecycle needs change_control:edit (or being the initiator); impact-assessment
// coordination (assessors, risk, submission for approval) needs change_control:review; closure
// verification needs change_control:approve. Assessors sign their own function and task owners
// complete their own tasks. Approval itself is the PLT-4 workflow.
@Controller('quality/change-requests')
export class ChangeRequestsController {
  constructor(
    private readonly changeService: ChangeRequestService,
    private readonly reportService: QualityReportService,
  ) {}

  // CHG-1
  @RequirePermission(PermissionModule.CHANGE_CONTROL, PermissionAction.CREATE)
  @Post()
  async create(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Body(new ZodValidationPipe(createChangeRequestRequestSchema)) dto: CreateChangeRequestRequest) {
    return { data: await this.changeService.create(tenantId, actorOf(user), dto) };
  }

  // CHG-9
  @RequirePermission(PermissionModule.CHANGE_CONTROL, PermissionAction.VIEW)
  @Get()
  async list(@CurrentTenant() tenantId: string, @Query(new ZodValidationPipe(listChangeRequestsQuerySchema)) query: ListChangeRequestsQuery) {
    const { items, total } = await this.changeService.list(tenantId, query);
    return { data: items, meta: { total, page: query.page, limit: query.limit } };
  }

  // Requests I raised, assess or own a task on.
  @Get('assigned')
  async listAssigned(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser) {
    return { data: await this.changeService.listAssigned(tenantId, user.userId) };
  }

  // CHG-8: the "change in progress" banner — any signed-in user who can see the record.
  @Get('open-for')
  async openFor(@CurrentTenant() tenantId: string, @Query(new ZodValidationPipe(openChangeRequestsForEntityQuerySchema)) query: OpenChangeRequestsForEntityQuery) {
    return { data: await this.changeService.listOpenForEntity(tenantId, query.entityType, query.entityId) };
  }

  // CHG-9
  @RequirePermission(PermissionModule.CHANGE_CONTROL, PermissionAction.VIEW)
  @Get('ageing')
  async ageing(@CurrentTenant() tenantId: string, @Query(new ZodValidationPipe(listChangeRequestsQuerySchema)) query: ListChangeRequestsQuery) {
    return { data: await this.changeService.ageing(tenantId, query) };
  }

  // CHG-9
  @RequirePermission(PermissionModule.CHANGE_CONTROL, PermissionAction.VIEW)
  @Get('export')
  async export(@CurrentTenant() tenantId: string, @Query(new ZodValidationPipe(exportChangeRequestsQuerySchema)) query: ExportChangeRequestsQuery, @Res() res: Response): Promise<void> {
    const file = await this.reportService.exportChangeRequests(tenantId, query);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', contentDisposition('attachment', file.fileName));
    res.send(file.body);
  }

  @Get(':id')
  async get(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    const change = await this.changeService.get(tenantId, id);
    assertCanView(user, change);
    return { data: change };
  }

  // CHG (SPEC.md §7.7): the printable record with its signature manifest — for whoever may view it.
  @Get(':id/record.pdf')
  async recordPdf(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Res() res: Response): Promise<void> {
    const change = await this.changeService.get(tenantId, id);
    assertCanView(user, change);
    const file = await this.reportService.changeRequestRecordPdf(tenantId, change);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', contentDisposition('attachment', file.fileName));
    res.send(file.body);
  }

  @Patch(':id')
  async updateDraft(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateChangeRequestDraftRequestSchema)) dto: UpdateChangeRequestDraftRequest,
  ) {
    await this.assertInitiatorOrEditor(tenantId, user, id);
    return { data: await this.changeService.updateDraft(tenantId, id, actorOf(user), dto) };
  }

  // CHG-1 / CHG-8
  @Post(':id/links')
  async addLink(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(addChangeLinkRequestSchema)) dto: AddChangeLinkRequest,
  ) {
    await this.assertInitiatorOrEditor(tenantId, user, id);
    return { data: await this.changeService.addLink(tenantId, id, actorOf(user), dto) };
  }

  @Patch(':id/links/:entityType/:entityId')
  async updateLink(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
    @Body(new ZodValidationPipe(updateChangeLinkRequestSchema)) dto: UpdateChangeLinkRequest,
  ) {
    await this.assertInitiatorOrEditor(tenantId, user, id);
    return { data: await this.changeService.updateLink(tenantId, id, actorOf(user), linkEntityType(entityType), entityId, dto.requalificationRequired) };
  }

  @Delete(':id/links/:entityType/:entityId')
  async removeLink(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
  ) {
    await this.assertInitiatorOrEditor(tenantId, user, id);
    return { data: await this.changeService.removeLink(tenantId, id, actorOf(user), linkEntityType(entityType), entityId) };
  }

  @Post(':id/cancel')
  async cancel(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(cancelChangeRequestRequestSchema)) dto: CancelChangeRequestRequest,
  ) {
    await this.assertInitiatorOrEditor(tenantId, user, id);
    return { data: await this.changeService.cancel(tenantId, id, actorOf(user), dto.reason) };
  }

  // CHG-2
  @Post(':id/submit-assessment')
  async submitForAssessment(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.assertInitiatorOrEditor(tenantId, user, id);
    return { data: await this.changeService.submitForAssessment(tenantId, id, actorOf(user)) };
  }

  @RequirePermission(PermissionModule.CHANGE_CONTROL, PermissionAction.REVIEW)
  @Post(':id/assessors')
  async assignAssessors(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(assignChangeAssessorsRequestSchema)) dto: AssignChangeAssessorsRequest,
  ) {
    return { data: await this.changeService.assignAssessors(tenantId, id, actorOf(user), dto) };
  }

  // CHG-2 / Iron Rule 4: the assigned assessor e-signs (checked in the service).
  @UseGuards(SignatureGuard)
  @Post(':id/assessments/:assessmentId')
  async recordImpact(
    @CurrentTenant() tenantId: string,
    @CurrentSigningContext() signer: SigningContext,
    @Param('id') id: string,
    @Param('assessmentId') assessmentId: string,
    @Body(new ZodValidationPipe(recordChangeImpactRequestSchema)) dto: RecordChangeImpactRequest,
  ) {
    return { data: await this.changeService.recordImpact(tenantId, id, assessmentId, signer, dto) };
  }

  @RequirePermission(PermissionModule.CHANGE_CONTROL, PermissionAction.REVIEW)
  @Post(':id/risk')
  async classifyRisk(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(classifyChangeRiskRequestSchema)) dto: ClassifyChangeRiskRequest,
  ) {
    return { data: await this.changeService.classifyRisk(tenantId, id, actorOf(user), dto) };
  }

  // CHG-3
  @RequirePermission(PermissionModule.CHANGE_CONTROL, PermissionAction.REVIEW)
  @Post(':id/submit-approval')
  async submitForApproval(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return { data: await this.changeService.submitForApproval(tenantId, id, { ...actorOf(user), roleId: user.roleId }) };
  }

  // CHG-3: the initiator revises a rejected request.
  @Post(':id/revise')
  async revise(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.assertInitiatorOrEditor(tenantId, user, id);
    return { data: await this.changeService.revise(tenantId, id, actorOf(user)) };
  }

  // CHG-4
  @RequirePermission(PermissionModule.CHANGE_CONTROL, PermissionAction.EDIT)
  @Post(':id/tasks')
  async addTask(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(addChangeTaskRequestSchema)) dto: AddChangeTaskRequest,
  ) {
    return { data: await this.changeService.addTask(tenantId, id, actorOf(user), dto) };
  }

  @RequirePermission(PermissionModule.CHANGE_CONTROL, PermissionAction.EDIT)
  @Patch(':id/tasks/:taskId')
  async updateTask(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('taskId') taskId: string,
    @Body(new ZodValidationPipe(updateChangeTaskRequestSchema)) dto: UpdateChangeTaskRequest,
  ) {
    return { data: await this.changeService.updateTask(tenantId, id, taskId, actorOf(user), dto) };
  }

  @RequirePermission(PermissionModule.CHANGE_CONTROL, PermissionAction.EDIT)
  @Delete(':id/tasks/:taskId')
  async removeTask(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Param('taskId') taskId: string) {
    return { data: await this.changeService.removeTask(tenantId, id, taskId, actorOf(user)) };
  }

  @Post(':id/start-implementation')
  async startImplementation(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.assertInitiatorOrEditor(tenantId, user, id);
    return { data: await this.changeService.startImplementation(tenantId, id, actorOf(user)) };
  }

  // CHG-4: the task owner (checked in the service).
  @UseInterceptors(FileInterceptor('file'))
  @Post(':id/tasks/:taskId/evidence')
  async uploadTaskEvidence(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('taskId') taskId: string,
    @UploadedFile() file: UploadedQualityFile | undefined,
  ) {
    return { data: await this.changeService.uploadTaskEvidence(tenantId, id, taskId, actorOf(user), file) };
  }

  @Get(':id/tasks/:taskId/evidence')
  async downloadTaskEvidence(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('taskId') taskId: string,
    @Res() res: Response,
  ): Promise<void> {
    assertCanView(user, await this.changeService.get(tenantId, id));
    const file = await this.changeService.getTaskEvidence(tenantId, id, taskId);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', contentDisposition('inline', file.fileName));
    res.send(file.buffer);
  }

  @Post(':id/tasks/:taskId/complete')
  async completeTask(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('taskId') taskId: string,
    @Body(new ZodValidationPipe(completeChangeTaskRequestSchema)) dto: CompleteChangeTaskRequest,
  ) {
    return { data: await this.changeService.completeTask(tenantId, id, taskId, actorOf(user), dto.completionNote) };
  }

  @Post(':id/submit-closure')
  async submitForClosure(@CurrentTenant() tenantId: string, @CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.assertInitiatorOrEditor(tenantId, user, id);
    return { data: await this.changeService.submitForClosure(tenantId, id, actorOf(user)) };
  }

  // CHG-5 / Iron Rule 4: closure IS an e-signature ("Verified by").
  @RequirePermission(PermissionModule.CHANGE_CONTROL, PermissionAction.APPROVE)
  @UseGuards(SignatureGuard)
  @Post(':id/verify-closure')
  async verifyClosure(
    @CurrentTenant() tenantId: string,
    @CurrentSigningContext() signer: SigningContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(verifyChangeClosureRequestSchema)) dto: VerifyChangeClosureRequest,
  ) {
    return { data: await this.changeService.verifyClosure(tenantId, id, signer, dto) };
  }

  @RequirePermission(PermissionModule.CHANGE_CONTROL, PermissionAction.APPROVE)
  @Post(':id/return-to-implementation')
  async returnToImplementation(
    @CurrentTenant() tenantId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(returnChangeToImplementationRequestSchema)) dto: ReturnChangeToImplementationRequest,
  ) {
    return { data: await this.changeService.returnToImplementation(tenantId, id, actorOf(user), dto.reason) };
  }

  private async assertInitiatorOrEditor(tenantId: string, user: AuthenticatedUser, id: string): Promise<void> {
    if (can(user, PermissionAction.EDIT)) return;
    const change = await this.changeService.findOrThrow(tenantId, id);
    if (change.initiatorUserId !== user.userId) throw forbidden('Only the initiator or a change-control editor can do this.');
  }
}

function assertCanView(user: AuthenticatedUser, change: ChangeRequestData): void {
  if (can(user, PermissionAction.VIEW)) return;
  if (change.initiatorUserId === user.userId) return;
  if (change.impactAssessments.some((row) => row.assessorUserId === user.userId)) return;
  if (change.tasks.some((task) => task.ownerUserId === user.userId)) return;
  throw forbidden('You do not have permission to view this change request.');
}
