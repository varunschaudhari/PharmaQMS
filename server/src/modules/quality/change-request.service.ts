import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectModel } from '@nestjs/mongoose';
import {
  AuditAction,
  CHANGE_REQUEST_CHANGED_EVENT,
  ChangeRequestStatus,
  ChangeTaskStatus,
  DocumentVersionState,
  OPEN_CHANGE_REQUEST_STATUSES,
  SignatureMeaning,
  assertChangeRequestStatusTransition,
  changeRequestWorkflowTemplateKey,
  type AddChangeLinkRequest,
  type AddChangeTaskRequest,
  type AssignChangeAssessorsRequest,
  type ChangeLinkEntityType,
  type ChangeRequestAgeingData,
  type ChangeRequestChangedEvent,
  type ChangeRequestData,
  type ClassifyChangeRiskRequest,
  type CreateChangeRequestRequest,
  type ListChangeRequestsQuery,
  type OpenChangeRequestSummaryData,
  type RecordChangeImpactRequest,
  type UpdateChangeRequestDraftRequest,
  type UpdateChangeTaskRequest,
  type VerifyChangeClosureRequest,
} from '@pharmaqms/shared';
import { Model, Types } from 'mongoose';
import type { SigningContext } from '../../common/decorators/current-signing-context.decorator';
import { FILE_STORAGE, type FileStorage } from '../../common/storage/file-storage.interface';
import { AuditService } from '../../platform/audit/audit.service';
import { User, UserDocument } from '../../platform/auth/schemas/user.schema';
import { EsignService } from '../../platform/esign/esign.service';
import { NumberingService } from '../../platform/numbering/numbering.service';
import { QrService } from '../../platform/qr/qr.service';
import { Tenant, TenantDocument } from '../../platform/tenant/schemas/tenant.schema';
import { resolveChangeImpactFunctions, resolveTenantTimezone } from '../../platform/tenant/tenant-settings.util';
import { WorkflowService, type WorkflowActor } from '../../platform/workflow/workflow.service';
import { DocumentDirectoryService } from './mirrors/document-directory.service';
import { RecordDirectoryService } from './mirrors/record-directory.service';
import { CHANGE_REQUEST_ENTITY_TYPE, CHANGE_REQUEST_NUMBERING_TYPE } from './quality-entity-types';
import {
  activeUserName,
  assertValidUpload,
  badRequest,
  calendarDatePlusDays,
  escapeRegex,
  forbidden,
  isPastDue,
  notFound,
  type QualityActor,
  type UploadedQualityFile,
} from './quality-support';
import { ChangeRequest, ChangeRequestDocument, type ChangeLink, type ChangeTask } from './schemas/change-request.schema';

const DAY_MS = 24 * 60 * 60 * 1000;
// CHG-4: tasks can be planned until implementation is submitted for closure verification.
const TASK_PLANNING_STATUSES = [ChangeRequestStatus.DRAFT, ChangeRequestStatus.IMPACT_ASSESSMENT, ChangeRequestStatus.APPROVED, ChangeRequestStatus.IMPLEMENTATION];
// CHG-1 / CHG-8: links (and requalification flags) can change until the request is approved.
const LINK_EDIT_STATUSES = [ChangeRequestStatus.DRAFT, ChangeRequestStatus.IMPACT_ASSESSMENT];
// CHG-5: a linked revision counts as implemented once it has been Effective.
const IMPLEMENTED_VERSION_STATES: string[] = [DocumentVersionState.EFFECTIVE, DocumentVersionState.SUPERSEDED];

type ChangeTaskDoc = ChangeTask & { _id: Types.ObjectId };

// CHG (SPEC.md §7.7): Draft → Impact Assessment (CHG-2, e-signed per function) → Pending Approval
// (CHG-3, PLT-4 template chosen by risk) → Approved → Implementation (CHG-4 tasks) → Pending
// Closure Verification → Closed (CHG-5, e-signed). Every change is audited (PLT-2). Documents,
// training and qualification facts come from local mirrors of those modules' events (CLAUDE.md:
// business modules never read each other's data).
@Injectable()
export class ChangeRequestService {
  constructor(
    @InjectModel(ChangeRequest.name) private readonly changeModel: Model<ChangeRequestDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Tenant.name) private readonly tenantModel: Model<TenantDocument>,
    private readonly numberingService: NumberingService,
    private readonly qrService: QrService,
    private readonly esignService: EsignService,
    private readonly workflowService: WorkflowService,
    private readonly auditService: AuditService,
    private readonly documentDirectory: DocumentDirectoryService,
    private readonly recordDirectory: RecordDirectoryService,
    private readonly eventEmitter: EventEmitter2,
    @Inject(FILE_STORAGE) private readonly fileStorage: FileStorage,
  ) {}

  // CHG-1
  async create(tenantId: string, actor: QualityActor, dto: CreateChangeRequestRequest): Promise<ChangeRequestData> {
    const links: ChangeLink[] = [];
    for (const input of dto.links) {
      if (links.some((link) => link.entityType === input.entityType && link.entityId === input.entityId)) continue;
      links.push(await this.resolveLink(tenantId, input));
    }
    const changeNumber = await this.numberingService.generateNumber(tenantId, CHANGE_REQUEST_NUMBERING_TYPE);
    const change = await this.changeModel.create({
      tenantId,
      changeNumber,
      title: dto.title,
      description: dto.description,
      justification: dto.justification,
      changeType: dto.changeType,
      duration: dto.duration,
      proposedImplementationDate: new Date(dto.proposedImplementationDate),
      initiatorUserId: actor.userId,
      initiatorName: actor.fullName,
      status: ChangeRequestStatus.DRAFT,
      links,
    });
    await this.audit(tenantId, actor, change, AuditAction.CREATE, null, this.coreSnapshot(change));
    this.publish(change);
    return this.toData(tenantId, change);
  }

  async updateDraft(tenantId: string, id: string, actor: QualityActor, dto: UpdateChangeRequestDraftRequest): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    if (change.status !== ChangeRequestStatus.DRAFT) throw badRequest('Only a draft change request can be edited.');
    const before = this.coreSnapshot(change);
    if (dto.title !== undefined) change.title = dto.title;
    if (dto.description !== undefined) change.description = dto.description;
    if (dto.justification !== undefined) change.justification = dto.justification;
    if (dto.changeType !== undefined) change.changeType = dto.changeType;
    if (dto.duration !== undefined) change.duration = dto.duration;
    if (dto.proposedImplementationDate !== undefined) change.proposedImplementationDate = new Date(dto.proposedImplementationDate);
    await change.save();
    await this.audit(tenantId, actor, change, AuditAction.UPDATE, before, this.coreSnapshot(change));
    this.publish(change);
    return this.toData(tenantId, change);
  }

  // CHG-1 / CHG-8
  async addLink(tenantId: string, id: string, actor: QualityActor, dto: AddChangeLinkRequest): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    this.assertLinksEditable(change);
    if (change.links.some((link) => link.entityType === dto.entityType && link.entityId === dto.entityId)) throw badRequest('This record is already linked.');
    const link = await this.resolveLink(tenantId, dto);
    change.links.push(link);
    await change.save();
    await this.audit(tenantId, actor, change, AuditAction.CHANGE_LINK_ADDED, null, linkSnapshot(link));
    return this.toData(tenantId, change);
  }

  async updateLink(
    tenantId: string,
    id: string,
    actor: QualityActor,
    entityType: ChangeLinkEntityType,
    entityId: string,
    requalificationRequired: boolean,
  ): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    this.assertLinksEditable(change);
    const link = change.links.find((entry) => entry.entityType === entityType && entry.entityId === entityId);
    if (!link) throw notFound('Link not found.');
    if (link.entityType !== 'Equipment' && requalificationRequired) throw badRequest('Requalification applies to equipment only.');
    const before = linkSnapshot(link);
    link.requalificationRequired = requalificationRequired;
    change.markModified('links');
    await change.save();
    await this.audit(tenantId, actor, change, AuditAction.CHANGE_LINK_UPDATED, before, linkSnapshot(link));
    return this.toData(tenantId, change);
  }

  async removeLink(tenantId: string, id: string, actor: QualityActor, entityType: ChangeLinkEntityType, entityId: string): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    this.assertLinksEditable(change);
    const link = change.links.find((entry) => entry.entityType === entityType && entry.entityId === entityId);
    if (!link) throw notFound('Link not found.');
    change.links = change.links.filter((entry) => entry !== link);
    await change.save();
    await this.audit(tenantId, actor, change, AuditAction.CHANGE_LINK_REMOVED, linkSnapshot(link), { removed: true });
    return this.toData(tenantId, change);
  }

  // Iron Rule 3: a draft that was never submitted is Cancelled, never deleted.
  async cancel(tenantId: string, id: string, actor: QualityActor, reason: string): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    await this.transition(tenantId, actor, change, ChangeRequestStatus.CANCELLED, reason);
    return this.toData(tenantId, change);
  }

  // CHG-2: Draft → Impact Assessment, with one assessment row per configured function.
  async submitForAssessment(tenantId: string, id: string, actor: QualityActor): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    this.assertTransition(change.status, ChangeRequestStatus.IMPACT_ASSESSMENT);
    const functions = resolveChangeImpactFunctions(await this.tenantModel.findById(tenantId));
    change.impactAssessments = functions.map((name) => ({
      _id: new Types.ObjectId(),
      function: name,
      assessorUserId: null,
      assessorName: null,
      impact: null,
      notes: null,
      assessedAt: null,
    })) as unknown as ChangeRequestDocument['impactAssessments'];
    await this.transition(tenantId, actor, change, ChangeRequestStatus.IMPACT_ASSESSMENT, null);
    return this.toData(tenantId, change);
  }

  // CHG-2: QA assigns one assessor per function (until that function is signed).
  async assignAssessors(tenantId: string, id: string, actor: QualityActor, dto: AssignChangeAssessorsRequest): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    if (change.status !== ChangeRequestStatus.IMPACT_ASSESSMENT) throw badRequest('Assessors are assigned during impact assessment.');
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const assignment of dto.assignments) {
      const row = change.impactAssessments.find((entry) => entry._id.toString() === assignment.assessmentId);
      if (!row) throw notFound('Impact assessment not found.');
      if (row.assessedAt) throw badRequest(`The ${row.function} assessment is already signed.`);
      const name = await activeUserName(this.userModel, tenantId, assignment.assessorUserId, 'assessor');
      before[row.function] = row.assessorName;
      row.assessorUserId = assignment.assessorUserId;
      row.assessorName = name;
      after[row.function] = name;
    }
    await change.save();
    await this.audit(tenantId, actor, change, AuditAction.CHANGE_ASSESSORS_ASSIGNED, before, after);
    return this.toData(tenantId, change);
  }

  // CHG-2 / Iron Rule 4: the assigned assessor signs their function's yes/no impact ("Reviewed by").
  async recordImpact(tenantId: string, id: string, assessmentId: string, signer: SigningContext, dto: RecordChangeImpactRequest): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    if (change.status !== ChangeRequestStatus.IMPACT_ASSESSMENT) throw badRequest('Impact is recorded during impact assessment.');
    const row = change.impactAssessments.find((entry) => entry._id.toString() === assessmentId);
    if (!row) throw notFound('Impact assessment not found.');
    if (row.assessorUserId !== signer.userId) throw forbidden(`Only the assessor assigned to ${row.function} can sign its assessment.`);
    if (row.assessedAt) throw badRequest('This assessment is already signed.');

    await this.esignService.createSignature({
      tenantId,
      userId: signer.userId,
      userFullName: signer.fullName,
      meaning: SignatureMeaning.REVIEWED_BY,
      entityType: CHANGE_REQUEST_ENTITY_TYPE,
      entityId: id,
      entitySnapshot: { changeNumber: change.changeNumber, function: row.function, impact: dto.impact, notes: dto.notes },
      reason: null,
    });
    row.impact = dto.impact;
    row.notes = dto.notes;
    row.assessedAt = new Date();
    await change.save();
    await this.audit(tenantId, { userId: signer.userId, fullName: signer.fullName }, change, AuditAction.CHANGE_IMPACT_ASSESSED, null, {
      function: row.function,
      impact: dto.impact,
      notes: dto.notes,
    });
    return this.toData(tenantId, change);
  }

  // CHG-2 / CHG-3: minor or major, with rationale; decides which approval steps apply.
  async classifyRisk(tenantId: string, id: string, actor: QualityActor, dto: ClassifyChangeRiskRequest): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    if (change.status !== ChangeRequestStatus.IMPACT_ASSESSMENT) throw badRequest('Risk is classified during impact assessment.');
    const before = { risk: change.riskClassification, rationale: change.riskRationale };
    change.riskClassification = dto.risk;
    change.riskRationale = dto.rationale;
    await change.save();
    await this.audit(tenantId, actor, change, AuditAction.CHANGE_RISK_CLASSIFIED, before, { risk: dto.risk, rationale: dto.rationale });
    return this.toData(tenantId, change);
  }

  // CHG-3: every function signed and risk set → the PLT-4 template for that risk.
  async submitForApproval(tenantId: string, id: string, actor: WorkflowActor): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    this.assertTransition(change.status, ChangeRequestStatus.PENDING_APPROVAL);
    const unsigned = change.impactAssessments.filter((row) => !row.assessedAt).map((row) => row.function);
    if (unsigned.length) throw badRequest(`Impact assessments still to be signed: ${unsigned.join(', ')}.`);
    if (!change.riskClassification) throw badRequest('Classify the risk before submitting for approval.');

    await this.workflowService.submit(tenantId, CHANGE_REQUEST_ENTITY_TYPE, id, actor, {
      templateEntityType: changeRequestWorkflowTemplateKey(change.riskClassification),
    });
    await this.transition(tenantId, actor, change, ChangeRequestStatus.PENDING_APPROVAL, null);
    return this.toData(tenantId, change);
  }

  // CHG-3: applied by ChangeRequestWorkflowBinding inside the approve/reject request. A request that
  // is not pending approval is refused (never silently skipped).
  async applyApprovalOutcome(tenantId: string, id: string, outcome: 'approved' | 'rejected', actor: QualityActor, comment: string | null): Promise<void> {
    const change = await this.findOrThrow(tenantId, id);
    if (change.status !== ChangeRequestStatus.PENDING_APPROVAL) throw badRequest(`${change.changeNumber} is not pending approval.`);
    if (outcome === 'approved') {
      change.approvedAt = new Date();
      change.rejectionComment = null;
      await this.transition(tenantId, actor, change, ChangeRequestStatus.APPROVED, comment);
    } else {
      change.rejectionComment = comment;
      await this.transition(tenantId, actor, change, ChangeRequestStatus.REJECTED, comment);
    }
  }

  // CHG-3: the initiator revises a rejected request (back to Draft; assessments are redone).
  async revise(tenantId: string, id: string, actor: QualityActor): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    await this.transition(tenantId, actor, change, ChangeRequestStatus.DRAFT, null);
    return this.toData(tenantId, change);
  }

  // CHG-4: tasks
  async addTask(tenantId: string, id: string, actor: QualityActor, dto: AddChangeTaskRequest): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    if (!TASK_PLANNING_STATUSES.includes(change.status)) throw badRequest('Tasks can no longer be added to this change request.');
    const ownerName = await activeUserName(this.userModel, tenantId, dto.ownerUserId, 'task owner');
    change.tasks.push({
      _id: new Types.ObjectId(),
      description: dto.description,
      ownerUserId: dto.ownerUserId,
      ownerName,
      dueDate: new Date(dto.dueDate),
      status: ChangeTaskStatus.OPEN,
      evidenceFileKey: null,
      evidenceFileName: null,
      evidenceContentType: null,
      completionNote: null,
      completedAt: null,
      completedByName: null,
    });
    await change.save();
    await this.audit(tenantId, actor, change, AuditAction.CHANGE_TASK_ADDED, null, taskSnapshot(change.tasks[change.tasks.length - 1]));
    return this.toData(tenantId, change);
  }

  async updateTask(tenantId: string, id: string, taskId: string, actor: QualityActor, dto: UpdateChangeTaskRequest): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    if (!TASK_PLANNING_STATUSES.includes(change.status)) throw badRequest('Tasks can no longer be changed on this change request.');
    const task = this.taskOrThrow(change, taskId);
    if (task.status !== ChangeTaskStatus.OPEN) throw badRequest('A completed task cannot be changed.');
    const before = taskSnapshot(task);
    if (dto.ownerUserId !== undefined) {
      task.ownerName = await activeUserName(this.userModel, tenantId, dto.ownerUserId, 'task owner');
      task.ownerUserId = dto.ownerUserId;
    }
    if (dto.description !== undefined) task.description = dto.description;
    if (dto.dueDate !== undefined) task.dueDate = new Date(dto.dueDate);
    await change.save();
    await this.audit(tenantId, actor, change, AuditAction.CHANGE_TASK_UPDATED, before, taskSnapshot(task));
    return this.toData(tenantId, change);
  }

  // Tasks are removable only before approval (afterwards they are part of the approved plan).
  async removeTask(tenantId: string, id: string, taskId: string, actor: QualityActor): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    if (!LINK_EDIT_STATUSES.includes(change.status)) throw badRequest('Tasks can only be removed before approval.');
    const task = this.taskOrThrow(change, taskId);
    const before = taskSnapshot(task);
    change.tasks.pull(task._id);
    await change.save();
    await this.audit(tenantId, actor, change, AuditAction.CHANGE_TASK_REMOVED, before, { removed: true });
    return this.toData(tenantId, change);
  }

  async startImplementation(tenantId: string, id: string, actor: QualityActor): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    await this.transition(tenantId, actor, change, ChangeRequestStatus.IMPLEMENTATION, null);
    return this.toData(tenantId, change);
  }

  // CHG-4: the task owner attaches evidence, then completes the task with a note.
  async uploadTaskEvidence(tenantId: string, id: string, taskId: string, actor: QualityActor, upload: UploadedQualityFile | undefined): Promise<ChangeRequestData> {
    const file = assertValidUpload(upload);
    const change = await this.findOrThrow(tenantId, id);
    const task = this.openTaskForOwner(change, taskId, actor.userId);
    const fileKey = `quality/${tenantId}/change-requests/${id}/tasks/${taskId}/${Date.now()}-${file.originalname}`;
    await this.fileStorage.put(fileKey, file.buffer, file.mimetype);
    const before = { evidenceFileName: task.evidenceFileName };
    task.evidenceFileKey = fileKey;
    task.evidenceFileName = file.originalname;
    task.evidenceContentType = file.mimetype;
    await change.save();
    await this.audit(tenantId, actor, change, AuditAction.CHANGE_TASK_UPDATED, before, { taskId, evidenceFileName: file.originalname });
    return this.toData(tenantId, change);
  }

  async getTaskEvidence(tenantId: string, id: string, taskId: string): Promise<{ buffer: Buffer; contentType: string; fileName: string }> {
    const change = await this.findOrThrow(tenantId, id);
    const task = this.taskOrThrow(change, taskId);
    if (!task.evidenceFileKey || !task.evidenceFileName) throw notFound('No evidence has been attached to this task.');
    const stored = await this.fileStorage.get(task.evidenceFileKey);
    return { buffer: stored.buffer, contentType: stored.contentType, fileName: task.evidenceFileName };
  }

  async completeTask(tenantId: string, id: string, taskId: string, actor: QualityActor, completionNote: string): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    const task = this.openTaskForOwner(change, taskId, actor.userId);
    if (!task.evidenceFileKey) throw badRequest('Attach evidence before completing the task.');
    const before = taskSnapshot(task);
    task.status = ChangeTaskStatus.COMPLETED;
    task.completionNote = completionNote;
    task.completedAt = new Date();
    task.completedByName = actor.fullName;
    await change.save();
    await this.audit(tenantId, actor, change, AuditAction.CHANGE_TASK_COMPLETED, before, taskSnapshot(task));
    return this.toData(tenantId, change);
  }

  // CHG-4: every task complete → Pending Closure Verification.
  async submitForClosure(tenantId: string, id: string, actor: QualityActor): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    this.assertTransition(change.status, ChangeRequestStatus.PENDING_CLOSURE_VERIFICATION);
    const open = change.tasks.filter((task) => task.status !== ChangeTaskStatus.COMPLETED);
    if (open.length) throw badRequest(`Complete every task before closure: ${open.map((task) => task.description).join('; ')}.`);
    await this.transition(tenantId, actor, change, ChangeRequestStatus.PENDING_CLOSURE_VERIFICATION, null);
    return this.toData(tenantId, change);
  }

  // CHG-5 / CHG-8 / Iron Rule 4: QA verifies and closes with an e-signature ("Verified by").
  async verifyClosure(tenantId: string, id: string, signer: SigningContext, dto: VerifyChangeClosureRequest): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    this.assertTransition(change.status, ChangeRequestStatus.CLOSED);
    const problems = await this.closureProblems(tenantId, change);
    if (problems.length) throw badRequest(`The change cannot be closed yet: ${problems.join(' ')}`);

    await this.esignService.createSignature({
      tenantId,
      userId: signer.userId,
      userFullName: signer.fullName,
      meaning: SignatureMeaning.VERIFIED_BY,
      entityType: CHANGE_REQUEST_ENTITY_TYPE,
      entityId: id,
      entitySnapshot: {
        changeNumber: change.changeNumber,
        tasks: change.tasks.map((task) => ({ description: task.description, completedAt: task.completedAt?.toISOString() ?? null })),
        comment: dto.comment ?? null,
      },
      reason: null,
    });
    const actor = { userId: signer.userId, fullName: signer.fullName };
    change.closedAt = new Date();
    await this.audit(tenantId, actor, change, AuditAction.CHANGE_CLOSURE_VERIFIED, null, { comment: dto.comment ?? null });
    await this.transition(tenantId, actor, change, ChangeRequestStatus.CLOSED, dto.comment || null);
    return this.toData(tenantId, change);
  }

  async returnToImplementation(tenantId: string, id: string, actor: QualityActor, reason: string): Promise<ChangeRequestData> {
    const change = await this.findOrThrow(tenantId, id);
    if (change.status !== ChangeRequestStatus.PENDING_CLOSURE_VERIFICATION) throw badRequest('Only a change awaiting closure verification can be returned.');
    await this.transition(tenantId, actor, change, ChangeRequestStatus.IMPLEMENTATION, reason);
    return this.toData(tenantId, change);
  }

  async get(tenantId: string, id: string): Promise<ChangeRequestData> {
    return this.toData(tenantId, await this.findOrThrow(tenantId, id));
  }

  async list(tenantId: string, query: ListChangeRequestsQuery): Promise<{ items: ChangeRequestData[]; total: number }> {
    const filter = this.buildFilter(tenantId, query);
    const [docs, total] = await Promise.all([
      this.changeModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit),
      this.changeModel.countDocuments(filter),
    ]);
    return { items: await this.toDataMany(tenantId, docs), total };
  }

  // CHG-9: the full filtered register (export) — capped for sanity.
  async listAll(tenantId: string, query: Omit<ListChangeRequestsQuery, 'page' | 'limit'>): Promise<ChangeRequestData[]> {
    const docs = await this.changeModel.find(this.buildFilter(tenantId, query)).sort({ createdAt: -1 }).limit(5000);
    return this.toDataMany(tenantId, docs);
  }

  // CHG-9: counts by status and ageing of open requests (days since raised).
  async ageing(tenantId: string, query: Omit<ListChangeRequestsQuery, 'page' | 'limit'>, now: Date = new Date()): Promise<ChangeRequestAgeingData> {
    const docs = await this.changeModel.find(this.buildFilter(tenantId, query), { status: 1, createdAt: 1 });
    const byStatus: Record<string, number> = {};
    const buckets: ChangeRequestAgeingData['ageing'] = [
      { bucket: '0-30', count: 0 },
      { bucket: '31-60', count: 0 },
      { bucket: '61-90', count: 0 },
      { bucket: '>90', count: 0 },
    ];
    let open = 0;
    for (const doc of docs) {
      byStatus[doc.status] = (byStatus[doc.status] ?? 0) + 1;
      if (!OPEN_CHANGE_REQUEST_STATUSES.includes(doc.status)) continue;
      open += 1;
      const createdAt = (doc as unknown as { createdAt: Date }).createdAt;
      const days = Math.floor((now.getTime() - createdAt.getTime()) / DAY_MS);
      buckets[days <= 30 ? 0 : days <= 60 ? 1 : days <= 90 ? 2 : 3].count += 1;
    }
    return { total: docs.length, open, closed: byStatus[ChangeRequestStatus.CLOSED] ?? 0, byStatus, ageing: buckets };
  }

  // CHG-8: open change requests linked to one record — the "change in progress" banner.
  async listOpenForEntity(tenantId: string, entityType: ChangeLinkEntityType, entityId: string): Promise<OpenChangeRequestSummaryData[]> {
    const docs = await this.changeModel
      .find({ tenantId, status: { $in: OPEN_CHANGE_REQUEST_STATUSES }, links: { $elemMatch: { entityType, entityId } } }, { changeNumber: 1, title: 1, status: 1 })
      .sort({ createdAt: -1 });
    return docs.map((doc) => ({ id: doc._id.toString(), changeNumber: doc.changeNumber, title: doc.title, status: doc.status }));
  }

  // Requests a user raised, assesses or owns a task on — visible without change_control:view.
  async listAssigned(tenantId: string, userId: string): Promise<ChangeRequestData[]> {
    const docs = await this.changeModel
      .find({
        tenantId,
        status: { $ne: ChangeRequestStatus.CANCELLED },
        $or: [{ initiatorUserId: userId }, { 'impactAssessments.assessorUserId': userId }, { 'tasks.ownerUserId': userId }],
      })
      .sort({ createdAt: -1 })
      .limit(200);
    return this.toDataMany(tenantId, docs);
  }

  // CHG-4 scanner: requests with open tasks.
  async listWithOpenTasks(tenantId: string): Promise<ChangeRequestDocument[]> {
    return this.changeModel.find({
      tenantId,
      status: { $in: TASK_PLANNING_STATUSES },
      tasks: { $elemMatch: { status: ChangeTaskStatus.OPEN } },
    });
  }

  // CAPA-7: change requests for display on a CAPA document-revision action.
  async numbersByIds(tenantId: string, ids: string[]): Promise<Map<string, string>> {
    const valid = ids.filter((value) => Types.ObjectId.isValid(value));
    if (valid.length === 0) return new Map();
    const docs = await this.changeModel.find({ tenantId, _id: { $in: valid } }, { changeNumber: 1 });
    return new Map(docs.map((doc) => [doc._id.toString(), doc.changeNumber]));
  }

  async findOrThrow(tenantId: string, id: string): Promise<ChangeRequestDocument> {
    const change = await this.changeModel.findOne({ _id: id, tenantId });
    if (!change) throw notFound('Change request not found.');
    return change;
  }

  // ------------------------------------------------------------------------------------ helpers

  // CHG-4 / CHG-5 / CHG-8: what still stands between this change and closure.
  private async closureProblems(tenantId: string, change: ChangeRequestDocument): Promise<string[]> {
    const problems: string[] = [];
    const openTasks = change.tasks.filter((task) => task.status !== ChangeTaskStatus.COMPLETED);
    if (openTasks.length) problems.push(`${openTasks.length} task(s) are not complete.`);

    const revisions = await this.documentDirectory.findForChangeRequest(tenantId, change._id.toString());
    const notEffective = revisions.filter((revision) => !IMPLEMENTED_VERSION_STATES.includes(revision.state));
    if (notEffective.length) {
      problems.push(`Linked document revisions are not Effective: ${notEffective.map((r) => `${r.docNumber} v${r.versionLabel} (${r.state.replace(/_/g, ' ')})`).join(', ')}.`);
    }

    const requalification = await this.requalificationStatus(tenantId, change);
    const missing = change.links.filter((link) => link.requalificationRequired && !requalification.get(link.entityId));
    if (missing.length) problems.push(`Requalification after approval is still needed for: ${missing.map((link) => link.entityCode).join(', ')}.`);
    return problems;
  }

  // CHG-8: per equipment link that needs it, the date of a passing qualification performed on or
  // after the approval day (tenant calendar), if any.
  private async requalificationStatus(tenantId: string, change: ChangeRequestDocument): Promise<Map<string, Date | null>> {
    const result = new Map<string, Date | null>();
    const flagged = change.links.filter((link) => link.requalificationRequired);
    if (!change.approvedAt || flagged.length === 0) return result;
    const tenant = await this.tenantModel.findById(tenantId);
    const approvalDay = calendarDatePlusDays(change.approvedAt, resolveTenantTimezone(tenant), 0);
    for (const link of flagged) {
      result.set(link.entityId, await this.recordDirectory.passingQualificationSince(tenantId, link.entityId, approvalDay));
    }
    return result;
  }

  private async resolveLink(tenantId: string, input: AddChangeLinkRequest): Promise<ChangeLink> {
    if (input.entityType === 'Document') {
      const versions = await this.documentDirectory.findForDocument(tenantId, input.entityId);
      const latest = versions[versions.length - 1];
      if (!latest) throw badRequest('The linked document was not found.');
      return { entityType: 'Document', entityId: input.entityId, entityCode: latest.docNumber, entityName: latest.title, requalificationRequired: false };
    }
    const qr = await this.qrService.findForEntity(tenantId, input.entityType, input.entityId);
    if (!qr) throw badRequest(`The linked ${input.entityType === 'MaterialLot' ? 'material lot' : input.entityType.toLowerCase()} was not found.`);
    return {
      entityType: input.entityType,
      entityId: input.entityId,
      entityCode: qr.entityCode,
      entityName: qr.entityName,
      requalificationRequired: input.entityType === 'Equipment' ? input.requalificationRequired : false,
    };
  }

  private assertLinksEditable(change: ChangeRequestDocument): void {
    if (!LINK_EDIT_STATUSES.includes(change.status)) throw badRequest('Links can only be changed before approval.');
  }

  private taskOrThrow(change: ChangeRequestDocument, taskId: string): ChangeTaskDoc {
    const task = change.tasks.find((entry) => entry._id.toString() === taskId);
    if (!task) throw notFound('Task not found.');
    return task;
  }

  private openTaskForOwner(change: ChangeRequestDocument, taskId: string, userId: string): ChangeTaskDoc {
    if (change.status !== ChangeRequestStatus.IMPLEMENTATION) throw badRequest('Tasks are completed during implementation.');
    const task = this.taskOrThrow(change, taskId);
    if (task.ownerUserId !== userId) throw forbidden('Only the task owner can do this.');
    if (task.status !== ChangeTaskStatus.OPEN) throw badRequest('This task is already completed.');
    return task;
  }

  private buildFilter(tenantId: string, query: Omit<ListChangeRequestsQuery, 'page' | 'limit'>): Record<string, unknown> {
    const filter: Record<string, unknown> = { tenantId };
    if (query.status) filter.status = query.status;
    if (query.changeType) filter.changeType = query.changeType;
    if (query.risk) filter.riskClassification = query.risk;
    if (query.search) {
      const pattern = escapeRegex(query.search);
      filter.$or = [{ changeNumber: { $regex: pattern, $options: 'i' } }, { title: { $regex: pattern, $options: 'i' } }];
    }
    return filter;
  }

  private assertTransition(from: ChangeRequestStatus, to: ChangeRequestStatus): void {
    try {
      assertChangeRequestStatusTransition(from, to);
    } catch (error) {
      throw badRequest(error instanceof Error ? error.message : 'Invalid change request status transition.');
    }
  }

  private async transition(tenantId: string, actor: QualityActor, change: ChangeRequestDocument, to: ChangeRequestStatus, reason: string | null): Promise<void> {
    this.assertTransition(change.status, to);
    const from = change.status;
    change.status = to;
    await change.save();
    await this.audit(tenantId, actor, change, AuditAction.STATUS_CHANGE, { status: from }, { status: to }, reason);
    this.publish(change);
  }

  // CHG-6: Documents mirrors each change request's number, title and status.
  private publish(change: ChangeRequestDocument): void {
    this.eventEmitter.emit(CHANGE_REQUEST_CHANGED_EVENT, toChangeRequestChangedEvent(change));
  }

  // PLT-6 repair (daily scheduled task): Documents keeps a local copy of change requests (CHG-6
  // gate and link list), fed by events that are not retried when a handler fails. Re-sends every
  // request's current state, one at a time; Documents only upserts.
  async republishChangeRequests(tenantId: string): Promise<number> {
    let sent = 0;
    for await (const change of this.changeModel.find({ tenantId }).cursor()) {
      await this.eventEmitter.emitAsync(CHANGE_REQUEST_CHANGED_EVENT, toChangeRequestChangedEvent(change));
      sent += 1;
    }
    return sent;
  }

  private async audit(
    tenantId: string,
    actor: QualityActor,
    change: ChangeRequestDocument,
    action: AuditAction,
    before: Record<string, unknown> | null,
    after: Record<string, unknown>,
    reason: string | null = null,
  ): Promise<void> {
    await this.auditService.record({
      tenantId,
      actor,
      entityType: CHANGE_REQUEST_ENTITY_TYPE,
      entityId: change._id.toString(),
      action,
      before,
      after,
      reason,
    });
  }

  private coreSnapshot(change: ChangeRequestDocument): Record<string, unknown> {
    return {
      changeNumber: change.changeNumber,
      title: change.title,
      description: change.description,
      justification: change.justification,
      changeType: change.changeType,
      duration: change.duration,
      proposedImplementationDate: change.proposedImplementationDate.toISOString(),
      status: change.status,
      links: change.links.map((link) => `${link.entityType}:${link.entityCode}`),
    };
  }

  private async toDataMany(tenantId: string, docs: ChangeRequestDocument[]): Promise<ChangeRequestData[]> {
    return Promise.all(docs.map((doc) => this.toData(tenantId, doc)));
  }

  private async toData(tenantId: string, doc: ChangeRequestDocument): Promise<ChangeRequestData> {
    const now = new Date();
    const revisions = await this.documentDirectory.findForChangeRequest(tenantId, doc._id.toString());
    const training = await this.recordDirectory.trainingCounts(tenantId, revisions.map((revision) => revision.versionId));
    const requalification = await this.requalificationStatus(tenantId, doc);
    return {
      id: doc._id.toString(),
      tenantId: doc.tenantId.toString(),
      changeNumber: doc.changeNumber,
      title: doc.title,
      description: doc.description,
      justification: doc.justification,
      changeType: doc.changeType,
      duration: doc.duration,
      proposedImplementationDate: doc.proposedImplementationDate.toISOString(),
      initiatorUserId: doc.initiatorUserId,
      initiatorName: doc.initiatorName,
      status: doc.status,
      links: doc.links.map((link) => ({
        entityType: link.entityType,
        entityId: link.entityId,
        entityCode: link.entityCode,
        entityName: link.entityName,
        requalificationRequired: link.requalificationRequired,
        requalifiedOn: requalification.get(link.entityId)?.toISOString() ?? null,
      })),
      impactAssessments: doc.impactAssessments.map((row) => ({
        id: row._id.toString(),
        function: row.function,
        assessorUserId: row.assessorUserId,
        assessorName: row.assessorName,
        impact: row.impact,
        notes: row.notes,
        assessedAt: row.assessedAt ? row.assessedAt.toISOString() : null,
      })),
      riskClassification: doc.riskClassification,
      riskRationale: doc.riskRationale,
      tasks: doc.tasks.map((task) => ({
        id: task._id.toString(),
        description: task.description,
        ownerUserId: task.ownerUserId,
        ownerName: task.ownerName,
        dueDate: task.dueDate.toISOString(),
        status: task.status,
        evidenceFileName: task.evidenceFileName,
        evidenceContentType: task.evidenceContentType,
        completionNote: task.completionNote,
        completedAt: task.completedAt ? task.completedAt.toISOString() : null,
        completedByName: task.completedByName,
        isOverdue: task.status === ChangeTaskStatus.OPEN && TASK_PLANNING_STATUSES.includes(doc.status) && isPastDue(task.dueDate, now),
      })),
      documentRevisions: revisions.map((revision) => ({
        versionId: revision.versionId,
        documentId: revision.documentId,
        docNumber: revision.docNumber,
        title: revision.title,
        versionLabel: revision.versionLabel,
        state: revision.state,
        training: training.get(revision.versionId) ?? { assigned: 0, completed: 0 },
      })),
      approvedAt: doc.approvedAt ? doc.approvedAt.toISOString() : null,
      rejectionComment: doc.rejectionComment,
      closedAt: doc.closedAt ? doc.closedAt.toISOString() : null,
      createdAt: (doc as unknown as { createdAt: Date }).createdAt.toISOString(),
    };
  }
}

function linkSnapshot(link: ChangeLink): Record<string, unknown> {
  return { entityType: link.entityType, entityCode: link.entityCode, requalificationRequired: link.requalificationRequired };
}

function taskSnapshot(task: ChangeTaskDoc): Record<string, unknown> {
  return {
    taskId: task._id.toString(),
    description: task.description,
    ownerUserId: task.ownerUserId,
    dueDate: task.dueDate.toISOString(),
    status: task.status,
    evidenceFileName: task.evidenceFileName,
    completionNote: task.completionNote,
  };
}

function toChangeRequestChangedEvent(change: ChangeRequestDocument): ChangeRequestChangedEvent {
  return {
    tenantId: change.tenantId.toString(),
    changeRequestId: change._id.toString(),
    changeNumber: change.changeNumber,
    title: change.title,
    status: change.status,
  };
}
