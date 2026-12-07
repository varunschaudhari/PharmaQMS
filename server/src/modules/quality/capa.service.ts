import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectModel } from '@nestjs/mongoose';
import {
  AuditAction,
  CLOSED_CAPA_STATUSES,
  CapaActionKind,
  CapaActionStatus,
  DocumentVersionState,
  RETRAINING_REQUESTED_EVENT,
  type RetrainingRequestedEvent,
  CapaStatus,
  DeviationStatus,
  EffectivenessOutcome,
  SignatureMeaning,
  assertCapaStatusTransition,
  type AddCapaActionRequest,
  type CapaData,
  type CapaMetricsData,
  type CompleteCapaActionRequest,
  type CreateCapaRequest,
  type ExtendCapaDueDateRequest,
  type ListCapasQuery,
  type RecordCapaEffectivenessRequest,
  type UpdateCapaActionRequest,
  type UpdateCapaDraftRequest,
} from '@pharmaqms/shared';
import { Model, Types } from 'mongoose';
import type { SigningContext } from '../../common/decorators/current-signing-context.decorator';
import { FILE_STORAGE, type FileStorage } from '../../common/storage/file-storage.interface';
import { AuditService } from '../../platform/audit/audit.service';
import { User, UserDocument } from '../../platform/auth/schemas/user.schema';
import { EsignService } from '../../platform/esign/esign.service';
import { NumberingService } from '../../platform/numbering/numbering.service';
import { Department, DepartmentDocument } from '../../platform/tenant/schemas/department.schema';
import { Tenant, TenantDocument } from '../../platform/tenant/schemas/tenant.schema';
import { resolveTenantTimezone } from '../../platform/tenant/tenant-settings.util';
import { WorkflowService, type WorkflowActor } from '../../platform/workflow/workflow.service';
import { CAPA_ENTITY_TYPE, CAPA_NUMBERING_TYPE, DEVIATION_ENTITY_TYPE } from './quality-entity-types';
import {
  activeUserName,
  assertValidUpload,
  badRequest,
  calendarDatePlusDays,
  departmentCodeOrThrow,
  escapeRegex,
  forbidden,
  isPastDue,
  notFound,
  type QualityActor,
  type UploadedQualityFile,
} from './quality-support';
import { ChangeRequestService } from './change-request.service';
import { DocumentDirectoryService } from './mirrors/document-directory.service';
import { RecordDirectoryService } from './mirrors/record-directory.service';
import { Capa, CapaAction, CapaDocument } from './schemas/capa.schema';
import { Role, RoleDocument } from '../../platform/auth/schemas/role.schema';
import { Deviation, DeviationDocument } from './schemas/deviation.schema';

const DAY_MS = 24 * 60 * 60 * 1000;
// Statuses in which a CAPA is "live" for overdue tracking (CAPA-5).
const ACTIVE_STATUSES = [CapaStatus.PENDING_PLAN_APPROVAL, CapaStatus.IN_PROGRESS, CapaStatus.PENDING_EFFECTIVENESS_CHECK];
// A follow-up CAPA (CAPA-4, "not effective") gets a placeholder target date the owner revises
// while the follow-up is still a draft.
const FOLLOW_UP_TARGET_DAYS = 30;

type CapaActionDoc = CapaAction & { _id: Types.ObjectId };

// CAPA (SPEC.md §7.6): plan → PLT-4 plan approval (CAPA-3) → e-signed action completions
// (CAPA-2) → e-signed effectiveness verdict (CAPA-4). The plan is editable only as a draft; after
// approval only reasoned due-date extensions (CAPA-5) change dates. Every change is audited (PLT-2).
@Injectable()
export class CapaService {
  constructor(
    @InjectModel(Capa.name) private readonly capaModel: Model<CapaDocument>,
    @InjectModel(Deviation.name) private readonly deviationModel: Model<DeviationDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Department.name) private readonly departmentModel: Model<DepartmentDocument>,
    @InjectModel(Tenant.name) private readonly tenantModel: Model<TenantDocument>,
    private readonly numberingService: NumberingService,
    private readonly esignService: EsignService,
    private readonly workflowService: WorkflowService,
    private readonly auditService: AuditService,
    @Inject(FILE_STORAGE) private readonly fileStorage: FileStorage,
    @InjectModel(Role.name) private readonly roleModel: Model<RoleDocument>,
    private readonly documentDirectory: DocumentDirectoryService,
    private readonly recordDirectory: RecordDirectoryService,
    private readonly changeRequestService: ChangeRequestService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  // CAPA-1 (and DEV-5 "raise a CAPA" from a deviation).
  async create(tenantId: string, actor: QualityActor, dto: CreateCapaRequest): Promise<CapaData> {
    const departmentCode = dto.departmentId ? await departmentCodeOrThrow(this.departmentModel, tenantId, dto.departmentId) : undefined;
    const ownerName = await activeUserName(this.userModel, tenantId, dto.ownerUserId, 'CAPA owner');
    const deviationIds = [...new Set(dto.deviationIds)];
    const deviations = await this.openDeviationsOrThrow(tenantId, deviationIds);
    const actions = [];
    for (const action of dto.actions) actions.push(await this.buildAction(tenantId, action));

    const capaNumber = await this.numberingService.generateNumber(tenantId, CAPA_NUMBERING_TYPE, departmentCode);
    const capa = await this.capaModel.create({
      tenantId,
      capaNumber,
      title: dto.title,
      source: dto.source,
      problemStatement: dto.problemStatement,
      deviationIds,
      ownerUserId: dto.ownerUserId,
      ownerName,
      departmentId: dto.departmentId ?? null,
      targetDate: new Date(dto.targetDate),
      status: CapaStatus.DRAFT,
      actions,
      effectivenessCriteria: dto.effectivenessCriteria || null,
      effectivenessCheckDate: dto.effectivenessCheckDate ? new Date(dto.effectivenessCheckDate) : null,
    });
    await this.audit(tenantId, actor, capa, AuditAction.CREATE, null, this.planSnapshot(capa));
    await this.linkDeviations(tenantId, actor, capa, deviations, dto.requiredForClosure);
    return this.toData(tenantId, capa);
  }

  async updateDraft(tenantId: string, capaId: string, actor: QualityActor, dto: UpdateCapaDraftRequest): Promise<CapaData> {
    const capa = await this.draftOrThrow(tenantId, capaId);
    const before = this.planSnapshot(capa);
    if (dto.departmentId) await departmentCodeOrThrow(this.departmentModel, tenantId, dto.departmentId);
    if (dto.ownerUserId !== undefined) {
      capa.ownerName = await activeUserName(this.userModel, tenantId, dto.ownerUserId, 'CAPA owner');
      capa.ownerUserId = dto.ownerUserId;
    }
    if (dto.title !== undefined) capa.title = dto.title;
    if (dto.problemStatement !== undefined) capa.problemStatement = dto.problemStatement;
    if (dto.departmentId !== undefined) capa.departmentId = (dto.departmentId ?? null) as unknown as CapaDocument['departmentId'];
    if (dto.targetDate !== undefined) capa.targetDate = new Date(dto.targetDate);
    if (dto.effectivenessCriteria !== undefined) capa.effectivenessCriteria = dto.effectivenessCriteria || null;
    if (dto.effectivenessCheckDate !== undefined) capa.effectivenessCheckDate = new Date(dto.effectivenessCheckDate);
    await capa.save();
    await this.audit(tenantId, actor, capa, AuditAction.UPDATE, before, this.planSnapshot(capa));
    return this.toData(tenantId, capa);
  }

  // CAPA-2: the action plan — editable only while the CAPA is a draft.
  async addAction(tenantId: string, capaId: string, actor: QualityActor, dto: AddCapaActionRequest): Promise<CapaData> {
    const capa = await this.draftOrThrow(tenantId, capaId);
    const action = await this.buildAction(tenantId, dto);
    capa.actions.push(action);
    await capa.save();
    const added = capa.actions[capa.actions.length - 1];
    await this.audit(tenantId, actor, capa, AuditAction.CAPA_ACTION_ADDED, null, actionSnapshot(added));
    return this.toData(tenantId, capa);
  }

  async updateAction(tenantId: string, capaId: string, actionId: string, actor: QualityActor, dto: UpdateCapaActionRequest): Promise<CapaData> {
    const capa = await this.draftOrThrow(tenantId, capaId);
    const action = this.actionOrThrow(capa, actionId);
    const before = actionSnapshot(action);
    if (dto.ownerUserId !== undefined) {
      action.ownerName = await activeUserName(this.userModel, tenantId, dto.ownerUserId, 'action owner');
      action.ownerUserId = dto.ownerUserId;
    }
    if (dto.type !== undefined) action.type = dto.type;
    if (dto.description !== undefined) action.description = dto.description;
    if (dto.dueDate !== undefined) action.dueDate = new Date(dto.dueDate);
    await capa.save();
    await this.audit(tenantId, actor, capa, AuditAction.CAPA_ACTION_UPDATED, before, actionSnapshot(action));
    return this.toData(tenantId, capa);
  }

  // A plan line removed before the plan was ever submitted — audited (Iron Rule 3's draft carve-out).
  async removeAction(tenantId: string, capaId: string, actionId: string, actor: QualityActor): Promise<CapaData> {
    const capa = await this.draftOrThrow(tenantId, capaId);
    const action = this.actionOrThrow(capa, actionId);
    const before = actionSnapshot(action);
    capa.actions.pull(action._id);
    await capa.save();
    await this.audit(tenantId, actor, capa, AuditAction.CAPA_ACTION_REMOVED, before, { removed: true });
    return this.toData(tenantId, capa);
  }

  // Iron Rule 3: a draft whose plan was never submitted is Cancelled, never deleted.
  async cancel(tenantId: string, capaId: string, actor: QualityActor, reason: string): Promise<CapaData> {
    const capa = await this.findOrThrow(tenantId, capaId);
    await this.transition(tenantId, actor, capa, CapaStatus.CANCELLED, reason);
    return this.toData(tenantId, capa);
  }

  // CAPA-3 / CAPA-4: the plan goes for approval with its effectiveness criteria and check date set.
  async submitPlan(tenantId: string, capaId: string, actor: WorkflowActor): Promise<CapaData> {
    const capa = await this.findOrThrow(tenantId, capaId);
    this.assertTransition(capa.status, CapaStatus.PENDING_PLAN_APPROVAL);
    const missing: string[] = [];
    if (capa.actions.length === 0) missing.push('at least one action');
    if (!capa.effectivenessCriteria) missing.push('effectiveness criteria');
    if (!capa.effectivenessCheckDate) missing.push('effectiveness check date');
    if (missing.length) throw badRequest(`Complete the plan before submitting it for approval: ${missing.join(', ')}.`);

    await this.workflowService.submit(tenantId, CAPA_ENTITY_TYPE, capaId, actor);
    await this.transition(tenantId, actor, capa, CapaStatus.PENDING_PLAN_APPROVAL, null);
    return this.toData(tenantId, capa);
  }

  // CAPA-3: applied by CapaWorkflowBinding inside the approve/reject request. A CAPA that is not
  // pending plan approval is refused (never silently skipped).
  async applyPlanOutcome(tenantId: string, capaId: string, outcome: 'approved' | 'rejected', actor: QualityActor, comment: string | null): Promise<void> {
    const capa = await this.findOrThrow(tenantId, capaId);
    if (capa.status !== CapaStatus.PENDING_PLAN_APPROVAL) throw badRequest(`${capa.capaNumber} is not pending plan approval.`);
    await this.transition(tenantId, actor, capa, outcome === 'approved' ? CapaStatus.IN_PROGRESS : CapaStatus.DRAFT, comment);
    if (outcome === 'approved') await this.requestRetraining(tenantId, actor, capa);
  }

  // PLT-6 repair (daily scheduled task): retraining requests travel to Training as events that are
  // not retried when a handler fails. Re-sends the request of every open retraining action of an
  // in-progress CAPA, one at a time; Training ignores people already (re)assigned or trained on
  // the version since the request, so nobody is asked to retrain twice.
  async republishRetrainingRequests(tenantId: string): Promise<number> {
    let sent = 0;
    for await (const capa of this.capaModel.find({ tenantId, status: CapaStatus.IN_PROGRESS }).cursor()) {
      for (const action of capa.actions) {
        if (action.kind !== CapaActionKind.RETRAINING || action.status === CapaActionStatus.COMPLETED) continue;
        if (!action.retrainingRequestedAt || !action.retrainingVersionId || !action.documentId) continue;
        await this.eventEmitter.emitAsync(RETRAINING_REQUESTED_EVENT, toRetrainingRequestedEvent(tenantId, capa, action));
        sent += 1;
      }
    }
    return sent;
  }

  // CAPA-6: once the plan is approved, each retraining action asks Training to assign its version
  // to the chosen users plus everyone currently holding the chosen roles.
  private async requestRetraining(tenantId: string, actor: QualityActor, capa: CapaDocument): Promise<void> {
    for (const action of capa.actions) {
      if (action.kind !== CapaActionKind.RETRAINING || !action.retrainingVersionId || !action.documentId) continue;
      const byRole = action.retrainingRoleIds.length
        ? await this.userModel.find({ tenantId, isActive: true, roleId: { $in: action.retrainingRoleIds } }, { _id: 1 })
        : [];
      const targets = [...new Set([...action.retrainingUserIds, ...byRole.map((user) => user._id.toString())])];
      action.retrainingTargetUserIds = targets;
      action.retrainingRequestedAt = new Date();
      await capa.save();
      this.eventEmitter.emit(RETRAINING_REQUESTED_EVENT, toRetrainingRequestedEvent(tenantId, capa, action));
      await this.audit(tenantId, actor, capa, AuditAction.CAPA_RETRAINING_REQUESTED, null, {
        actionId: action._id.toString(),
        docNumber: action.docNumber,
        versionLabel: action.retrainingVersionLabel,
        users: targets.length,
      });
    }
  }

  // CAPA-7: the owner (or a CAPA editor) links the revision that implements a document-revision
  // action. Where the document type is under change control, the revision itself must reference
  // an approved change request before Documents lets it go for approval (CHG-6).
  async linkActionRevision(tenantId: string, capaId: string, actionId: string, actor: QualityActor, versionId: string, canEditAny: boolean): Promise<CapaData> {
    const capa = await this.findOrThrow(tenantId, capaId);
    const action = this.openActionOrThrow(capa, actionId);
    if (action.kind !== CapaActionKind.DOCUMENT_REVISION) throw badRequest('Only a document-revision action links a revision.');
    if (!canEditAny && action.ownerUserId !== actor.userId) throw forbidden('Only the action owner can link the revision.');
    const version = await this.documentDirectory.findVersion(tenantId, versionId);
    if (!version || version.documentId !== action.documentId) throw badRequest(`Choose a version of ${action.docNumber ?? 'the document'}.`);
    if ([DocumentVersionState.CANCELLED, DocumentVersionState.OBSOLETE].includes(version.state)) throw badRequest('A cancelled or obsolete version cannot be linked.');
    const before = { revisionVersionId: action.revisionVersionId };
    action.revisionVersionId = versionId;
    await capa.save();
    await this.audit(tenantId, actor, capa, AuditAction.CAPA_ACTION_REVISION_LINKED, before, {
      actionId,
      revision: `${version.docNumber} v${version.versionLabel}`,
    });
    return this.toData(tenantId, capa);
  }

  // CAPA-2: evidence is uploaded by the action owner before they e-sign the completion.
  async uploadActionEvidence(
    tenantId: string,
    capaId: string,
    actionId: string,
    actor: QualityActor,
    upload: UploadedQualityFile | undefined,
  ): Promise<CapaData> {
    const file = assertValidUpload(upload);
    const capa = await this.findOrThrow(tenantId, capaId);
    const action = this.openActionOrThrow(capa, actionId);
    if (action.ownerUserId !== actor.userId) throw forbidden('Only the action owner can attach completion evidence.');

    const fileKey = `quality/${tenantId}/capas/${capaId}/actions/${actionId}/${Date.now()}-${file.originalname}`;
    await this.fileStorage.put(fileKey, file.buffer, file.mimetype);
    const before = { evidenceFileName: action.evidenceFileName };
    action.evidenceFileKey = fileKey;
    action.evidenceFileName = file.originalname;
    action.evidenceContentType = file.mimetype;
    await capa.save();
    await this.audit(tenantId, actor, capa, AuditAction.CAPA_ACTION_UPDATED, before, {
      actionId,
      evidenceFileName: file.originalname,
    });
    return this.toData(tenantId, capa);
  }

  async getActionEvidence(tenantId: string, capaId: string, actionId: string): Promise<{ buffer: Buffer; contentType: string; fileName: string }> {
    const capa = await this.findOrThrow(tenantId, capaId);
    const action = this.actionOrThrow(capa, actionId);
    if (!action.evidenceFileKey || !action.evidenceFileName) throw notFound('No evidence has been attached to this action.');
    const stored = await this.fileStorage.get(action.evidenceFileKey);
    return { buffer: stored.buffer, contentType: stored.contentType, fileName: action.evidenceFileName };
  }

  // CAPA-2 / Iron Rule 4: the owner e-signs completion ("Action completed by"). When the last
  // action is completed the CAPA moves to Pending Effectiveness Check.
  async completeAction(tenantId: string, capaId: string, actionId: string, signer: SigningContext, dto: CompleteCapaActionRequest): Promise<CapaData> {
    const capa = await this.findOrThrow(tenantId, capaId);
    const action = this.openActionOrThrow(capa, actionId);
    if (action.ownerUserId !== signer.userId) throw forbidden('Only the action owner can sign its completion.');
    await this.assertActionReadyToComplete(tenantId, action);

    await this.esignService.createSignature({
      tenantId,
      userId: signer.userId,
      userFullName: signer.fullName,
      meaning: SignatureMeaning.ACTION_COMPLETED,
      entityType: CAPA_ENTITY_TYPE,
      entityId: capaId,
      entitySnapshot: {
        capaNumber: capa.capaNumber,
        actionId,
        type: action.type,
        kind: action.kind,
        description: action.description,
        evidenceFileName: action.evidenceFileName,
        revisionVersionId: action.revisionVersionId,
        retrainedUsers: action.retrainingTargetUserIds.length,
        completionNote: dto.completionNote,
      },
      reason: null,
    });

    const before = actionSnapshot(action);
    action.status = CapaActionStatus.COMPLETED;
    action.completionNote = dto.completionNote;
    action.completedAt = new Date();
    action.completedByName = signer.fullName;
    await capa.save();
    const actor = { userId: signer.userId, fullName: signer.fullName };
    await this.audit(tenantId, actor, capa, AuditAction.CAPA_ACTION_COMPLETED, before, actionSnapshot(action));

    if (capa.actions.every((entry) => entry.status === CapaActionStatus.COMPLETED)) {
      await this.transition(tenantId, actor, capa, CapaStatus.PENDING_EFFECTIVENESS_CHECK, null);
    }
    return this.toData(tenantId, capa);
  }

  // CAPA-2 / CAPA-6 / CAPA-7: what must be true before the owner can sign an action as completed.
  private async assertActionReadyToComplete(tenantId: string, action: CapaActionDoc): Promise<void> {
    if (action.kind === CapaActionKind.RETRAINING) {
      // CAPA-6: the training records are the evidence — everyone targeted must have retrained.
      if (!action.retrainingVersionId || !action.retrainingRequestedAt) throw badRequest('Retraining has not been requested yet.');
      const trained = await this.recordDirectory.usersTrainedSince(tenantId, action.retrainingVersionId, action.retrainingTargetUserIds, action.retrainingRequestedAt);
      const remaining = action.retrainingTargetUserIds.length - trained.size;
      if (remaining > 0) throw badRequest(`Retraining is not complete: ${remaining} of ${action.retrainingTargetUserIds.length} people have still to train.`);
      return;
    }
    if (action.kind === CapaActionKind.DOCUMENT_REVISION) {
      // CAPA-7: the linked revision must have become Effective.
      const version = action.revisionVersionId ? await this.documentDirectory.findVersion(tenantId, action.revisionVersionId) : null;
      if (!version) throw badRequest('Link the document revision before completing this action.');
      if (![DocumentVersionState.EFFECTIVE, DocumentVersionState.SUPERSEDED].includes(version.state)) {
        throw badRequest(`${version.docNumber} v${version.versionLabel} is not Effective yet (${version.state.replace(/_/g, ' ')}).`);
      }
      return;
    }
    if (!action.evidenceFileKey) throw badRequest('Attach completion evidence before signing the action as completed.');
  }

  // CAPA-4 / Iron Rule 4: QA's e-signed effectiveness verdict ("Verified by"). Not effective
  // closes this CAPA as such and raises a linked follow-up CAPA as a draft.
  async recordEffectiveness(tenantId: string, capaId: string, signer: SigningContext, dto: RecordCapaEffectivenessRequest): Promise<CapaData> {
    const capa = await this.findOrThrow(tenantId, capaId);
    const target = dto.outcome === EffectivenessOutcome.EFFECTIVE ? CapaStatus.CLOSED_EFFECTIVE : CapaStatus.CLOSED_NOT_EFFECTIVE;
    this.assertTransition(capa.status, target);

    await this.esignService.createSignature({
      tenantId,
      userId: signer.userId,
      userFullName: signer.fullName,
      meaning: SignatureMeaning.VERIFIED_BY,
      entityType: CAPA_ENTITY_TYPE,
      entityId: capaId,
      entitySnapshot: {
        capaNumber: capa.capaNumber,
        effectivenessCriteria: capa.effectivenessCriteria,
        outcome: dto.outcome,
        justification: dto.justification,
      },
      reason: null,
    });

    const actor = { userId: signer.userId, fullName: signer.fullName };
    const now = new Date();
    capa.effectivenessOutcome = dto.outcome;
    capa.effectivenessJustification = dto.justification;
    capa.effectivenessCheckedByName = signer.fullName;
    capa.effectivenessCheckedAt = now;
    capa.closedAt = now;
    await this.audit(tenantId, actor, capa, AuditAction.CAPA_EFFECTIVENESS_RECORDED, null, {
      outcome: dto.outcome,
      justification: dto.justification,
    });
    await this.transition(tenantId, actor, capa, target, null);

    if (dto.outcome === EffectivenessOutcome.NOT_EFFECTIVE) {
      await this.raiseFollowUp(tenantId, actor, capa);
    }
    return this.toData(tenantId, capa);
  }

  // CAPA-5: extending a CAPA, action or effectiveness-check date needs a reason (capa:approve is
  // enforced on the route).
  async extendDueDate(tenantId: string, capaId: string, actor: QualityActor, dto: ExtendCapaDueDateRequest): Promise<CapaData> {
    const capa = await this.findOrThrow(tenantId, capaId);
    if (![CapaStatus.IN_PROGRESS, CapaStatus.PENDING_EFFECTIVENESS_CHECK].includes(capa.status)) {
      throw badRequest('Due dates can be extended only on an approved, open CAPA (edit the draft plan directly).');
    }
    const next = new Date(dto.dueDate);
    let current: Date | null;
    let field: string;
    if (dto.target === 'action') {
      const action = this.openActionOrThrow(capa, dto.actionId ?? '');
      current = action.dueDate;
      field = `action ${action._id.toString()} dueDate`;
      action.dueDate = next;
    } else if (dto.target === 'effectiveness') {
      current = capa.effectivenessCheckDate;
      field = 'effectivenessCheckDate';
      capa.effectivenessCheckDate = next;
    } else {
      current = capa.targetDate;
      field = 'targetDate';
      capa.targetDate = next;
    }
    if (current && next.getTime() <= current.getTime()) throw badRequest('The new due date must be later than the current one.');
    await capa.save();
    await this.audit(
      tenantId,
      actor,
      capa,
      AuditAction.CAPA_DUE_DATE_EXTENDED,
      { field, dueDate: current ? current.toISOString() : null },
      { field, dueDate: next.toISOString() },
      dto.reason,
    );
    return this.toData(tenantId, capa);
  }

  async get(tenantId: string, capaId: string): Promise<CapaData> {
    return this.toData(tenantId, await this.findOrThrow(tenantId, capaId));
  }

  async list(tenantId: string, query: ListCapasQuery): Promise<{ items: CapaData[]; total: number }> {
    const filter = this.buildFilter(tenantId, query);
    const [docs, total] = await Promise.all([
      this.capaModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit),
      this.capaModel.countDocuments(filter),
    ]);
    return { items: await this.toDataMany(tenantId, docs), total };
  }

  // CAPA-2: CAPAs a user owns or holds an action on — visible to them without capa:view.
  async listAssigned(tenantId: string, userId: string): Promise<CapaData[]> {
    const docs = await this.capaModel
      .find({ tenantId, status: { $ne: CapaStatus.CANCELLED }, $or: [{ ownerUserId: userId }, { 'actions.ownerUserId': userId }] })
      .sort({ createdAt: -1 })
      .limit(200);
    return this.toDataMany(tenantId, docs);
  }

  // CAPA-8: the full filtered register (export) — capped for sanity.
  async listAll(tenantId: string, query: Omit<ListCapasQuery, 'page' | 'limit'>): Promise<CapaData[]> {
    const docs = await this.capaModel.find(this.buildFilter(tenantId, query)).sort({ createdAt: -1 }).limit(5000);
    return this.toDataMany(tenantId, docs);
  }

  // CAPA-8: on-time closure %, effectiveness rate and ageing of open CAPAs.
  async metrics(tenantId: string, query: Omit<ListCapasQuery, 'page' | 'limit'>, now: Date = new Date()): Promise<CapaMetricsData> {
    const docs = await this.capaModel.find(this.buildFilter(tenantId, query), { status: 1, targetDate: 1, closedAt: 1, createdAt: 1 });
    const closed = docs.filter((doc) => CLOSED_CAPA_STATUSES.includes(doc.status));
    const open = docs.filter((doc) => !CLOSED_CAPA_STATUSES.includes(doc.status) && doc.status !== CapaStatus.CANCELLED);
    const onTime = closed.filter((doc) => doc.closedAt && doc.closedAt.getTime() < doc.targetDate.getTime() + DAY_MS);
    const effective = closed.filter((doc) => doc.status === CapaStatus.CLOSED_EFFECTIVE);
    const percent = (part: number, whole: number) => (whole === 0 ? null : Math.round((part / whole) * 1000) / 10);

    const buckets: CapaMetricsData['ageing'] = [
      { bucket: '0-30', count: 0 },
      { bucket: '31-60', count: 0 },
      { bucket: '61-90', count: 0 },
      { bucket: '>90', count: 0 },
    ];
    for (const doc of open) {
      const createdAt = (doc as unknown as { createdAt: Date }).createdAt;
      const ageDays = Math.floor((now.getTime() - createdAt.getTime()) / DAY_MS);
      const index = ageDays <= 30 ? 0 : ageDays <= 60 ? 1 : ageDays <= 90 ? 2 : 3;
      buckets[index].count += 1;
    }
    return {
      total: docs.length,
      open: open.length,
      closed: closed.length,
      onTimeClosureRate: percent(onTime.length, closed.length),
      effectivenessRate: percent(effective.length, closed.length),
      ageing: buckets,
    };
  }

  // CAPA-5: live CAPAs, for the overdue scanner.
  async listActive(tenantId: string): Promise<CapaDocument[]> {
    return this.capaModel.find({ tenantId, status: { $in: ACTIVE_STATUSES } });
  }

  async findOrThrow(tenantId: string, capaId: string): Promise<CapaDocument> {
    const capa = await this.capaModel.findOne({ _id: capaId, tenantId });
    if (!capa) throw notFound('CAPA not found.');
    return capa;
  }

  // ------------------------------------------------------------------------------------ helpers

  private async raiseFollowUp(tenantId: string, actor: QualityActor, original: CapaDocument): Promise<void> {
    const tenant = await this.tenantModel.findById(tenantId);
    const owner = await this.userModel.findOne({ _id: original.ownerUserId, tenantId });
    const ownerActive = Boolean(owner?.isActive);
    const departmentCode = original.departmentId
      ? (await this.departmentModel.findOne({ _id: original.departmentId, tenantId }))?.code
      : undefined;
    const capaNumber = await this.numberingService.generateNumber(tenantId, CAPA_NUMBERING_TYPE, departmentCode);
    const followUp = await this.capaModel.create({
      tenantId,
      capaNumber,
      title: `Follow-up to ${original.capaNumber}: ${original.title}`.slice(0, 200),
      source: original.source,
      problemStatement:
        `${original.capaNumber} was verified NOT effective: ${original.effectivenessJustification ?? ''}\n\n` +
        `Original problem statement:\n${original.problemStatement}`,
      deviationIds: original.deviationIds,
      ownerUserId: ownerActive ? original.ownerUserId : actor.userId,
      ownerName: ownerActive && owner ? owner.fullName : actor.fullName,
      departmentId: original.departmentId,
      targetDate: calendarDatePlusDays(new Date(), resolveTenantTimezone(tenant), FOLLOW_UP_TARGET_DAYS),
      status: CapaStatus.DRAFT,
      actions: [],
      predecessorCapaId: original._id.toString(),
    });
    await this.audit(tenantId, actor, followUp, AuditAction.CREATE, null, this.planSnapshot(followUp), `Raised because ${original.capaNumber} was not effective.`);

    original.followUpCapaId = followUp._id.toString();
    await original.save();

    // The follow-up takes over the original's links on deviations that are still open.
    const deviations = await this.deviationModel.find({
      tenantId,
      _id: { $in: original.deviationIds.filter((id) => Types.ObjectId.isValid(id)) },
      status: { $in: [DeviationStatus.LOGGED, DeviationStatus.UNDER_INVESTIGATION, DeviationStatus.PENDING_QA_CLOSURE] },
    });
    for (const deviation of deviations) {
      const originalLink = deviation.capaLinks.find((link) => link.capaId === original._id.toString());
      await this.linkDeviations(tenantId, actor, followUp, [deviation], originalLink?.requiredForClosure ?? true);
    }
  }

  private async linkDeviations(tenantId: string, actor: QualityActor, capa: CapaDocument, deviations: DeviationDocument[], requiredForClosure: boolean): Promise<void> {
    const capaId = capa._id.toString();
    for (const deviation of deviations) {
      if (deviation.capaLinks.some((link) => link.capaId === capaId)) continue;
      deviation.capaLinks.push({ capaId, requiredForClosure });
      await deviation.save();
      await this.auditService.record({
        tenantId,
        actor,
        entityType: DEVIATION_ENTITY_TYPE,
        entityId: deviation._id.toString(),
        action: AuditAction.DEVIATION_CAPA_LINKED,
        before: null,
        after: { capaNumber: capa.capaNumber, requiredForClosure },
        reason: null,
      });
    }
  }

  // CAPA-1: a CAPA can be raised from open deviations only (closed ones are read-only — DEV-6).
  private async openDeviationsOrThrow(tenantId: string, deviationIds: string[]): Promise<DeviationDocument[]> {
    if (deviationIds.length === 0) return [];
    if (deviationIds.some((id) => !Types.ObjectId.isValid(id))) throw badRequest('A linked deviation was not found.');
    const deviations = await this.deviationModel.find({ tenantId, _id: { $in: deviationIds } });
    if (deviations.length !== deviationIds.length) throw badRequest('A linked deviation was not found.');
    const closed = deviations.filter((deviation) => [DeviationStatus.DRAFT, DeviationStatus.CLOSED, DeviationStatus.CANCELLED].includes(deviation.status));
    if (closed.length) {
      throw badRequest(`CAPAs can only be raised from logged, open deviations: ${closed.map((d) => d.deviationNumber).join(', ')}.`);
    }
    return deviations;
  }

  private async buildAction(tenantId: string, input: AddCapaActionRequest): Promise<Omit<CapaActionDoc, '_id'> & { _id: Types.ObjectId }> {
    const ownerName = await activeUserName(this.userModel, tenantId, input.ownerUserId, 'action owner');
    const target = await this.resolveActionTarget(tenantId, input);
    return {
      _id: new Types.ObjectId(),
      type: input.type,
      kind: input.kind,
      ...target,
      retrainingTargetUserIds: [],
      retrainingRequestedAt: null,
      revisionVersionId: null,
      description: input.description,
      ownerUserId: input.ownerUserId,
      ownerName,
      dueDate: new Date(input.dueDate),
      status: CapaActionStatus.OPEN,
      evidenceFileKey: null,
      evidenceFileName: null,
      evidenceContentType: null,
      completionNote: null,
      completedAt: null,
      completedByName: null,
    };
  }

  // CAPA-6 / CAPA-7: validate and label what a retraining / document-revision action points at.
  private async resolveActionTarget(tenantId: string, input: AddCapaActionRequest): Promise<{
    documentId: string | null;
    docNumber: string | null;
    documentTitle: string | null;
    retrainingVersionId: string | null;
    retrainingVersionLabel: string | null;
    retrainingUserIds: string[];
    retrainingRoleIds: string[];
  }> {
    const none = { documentId: null, docNumber: null, documentTitle: null, retrainingVersionId: null, retrainingVersionLabel: null, retrainingUserIds: [], retrainingRoleIds: [] };
    if (input.kind === CapaActionKind.RETRAINING) {
      const version = input.documentVersionId ? await this.documentDirectory.findVersion(tenantId, input.documentVersionId) : null;
      if (!version) throw badRequest('The document version to retrain on was not found.');
      if (version.state !== DocumentVersionState.EFFECTIVE) throw badRequest('Retraining is on the current (Effective) version of a document.');
      const userIds = [...new Set(input.userIds)];
      for (const userId of userIds) await activeUserName(this.userModel, tenantId, userId, 'person to retrain');
      const roleIds = [...new Set(input.roleIds)];
      if (roleIds.some((roleId) => !Types.ObjectId.isValid(roleId)) || (await this.roleModel.countDocuments({ tenantId, _id: { $in: roleIds } })) !== roleIds.length) {
        throw badRequest('A role to retrain was not found.');
      }
      return {
        documentId: version.documentId,
        docNumber: version.docNumber,
        documentTitle: version.title,
        retrainingVersionId: version.versionId,
        retrainingVersionLabel: version.versionLabel,
        retrainingUserIds: userIds,
        retrainingRoleIds: roleIds,
      };
    }
    if (input.kind === CapaActionKind.DOCUMENT_REVISION) {
      const versions = input.documentId ? await this.documentDirectory.findForDocument(tenantId, input.documentId) : [];
      const latest = versions[versions.length - 1];
      if (!latest) throw badRequest('The document to revise was not found.');
      return { ...none, documentId: latest.documentId, docNumber: latest.docNumber, documentTitle: latest.title };
    }
    return none;
  }

  private async draftOrThrow(tenantId: string, capaId: string): Promise<CapaDocument> {
    const capa = await this.findOrThrow(tenantId, capaId);
    if (capa.status !== CapaStatus.DRAFT) throw badRequest('The CAPA plan can only be changed while it is a draft.');
    return capa;
  }

  private actionOrThrow(capa: CapaDocument, actionId: string): CapaActionDoc {
    const action = capa.actions.find((entry) => entry._id.toString() === actionId);
    if (!action) throw notFound('Action not found.');
    return action;
  }

  private openActionOrThrow(capa: CapaDocument, actionId: string): CapaActionDoc {
    if (capa.status !== CapaStatus.IN_PROGRESS) throw badRequest('Actions can only be worked on once the plan is approved and in progress.');
    const action = this.actionOrThrow(capa, actionId);
    if (action.status !== CapaActionStatus.OPEN) throw badRequest('This action is already completed.');
    return action;
  }

  private buildFilter(tenantId: string, query: Omit<ListCapasQuery, 'page' | 'limit'>): Record<string, unknown> {
    const filter: Record<string, unknown> = { tenantId };
    if (query.status) filter.status = query.status;
    if (query.source) filter.source = query.source;
    if (query.ownerUserId) filter.ownerUserId = query.ownerUserId;
    if (query.deviationId) filter.deviationIds = query.deviationId;
    const and: Array<Record<string, unknown>> = [];
    if (query.overdue) {
      const cutoff = new Date(Date.now() - DAY_MS);
      filter.status = { $in: ACTIVE_STATUSES };
      and.push({
        $or: [
          { targetDate: { $lte: cutoff } },
          { status: CapaStatus.IN_PROGRESS, actions: { $elemMatch: { status: CapaActionStatus.OPEN, dueDate: { $lte: cutoff } } } },
          { status: CapaStatus.PENDING_EFFECTIVENESS_CHECK, effectivenessCheckDate: { $lte: cutoff } },
        ],
      });
    }
    if (query.search) {
      const pattern = escapeRegex(query.search);
      and.push({ $or: [{ capaNumber: { $regex: pattern, $options: 'i' } }, { title: { $regex: pattern, $options: 'i' } }] });
    }
    if (and.length) filter.$and = and;
    return filter;
  }

  private assertTransition(from: CapaStatus, to: CapaStatus): void {
    try {
      assertCapaStatusTransition(from, to);
    } catch (error) {
      throw badRequest(error instanceof Error ? error.message : 'Invalid CAPA status transition.');
    }
  }

  private async transition(tenantId: string, actor: QualityActor, capa: CapaDocument, to: CapaStatus, reason: string | null): Promise<void> {
    this.assertTransition(capa.status, to);
    const from = capa.status;
    capa.status = to;
    await capa.save();
    await this.audit(tenantId, actor, capa, AuditAction.STATUS_CHANGE, { status: from }, { status: to }, reason);
  }

  private async audit(
    tenantId: string,
    actor: QualityActor,
    capa: CapaDocument,
    action: AuditAction,
    before: Record<string, unknown> | null,
    after: Record<string, unknown>,
    reason: string | null = null,
  ): Promise<void> {
    await this.auditService.record({
      tenantId,
      actor,
      entityType: CAPA_ENTITY_TYPE,
      entityId: capa._id.toString(),
      action,
      before,
      after,
      reason,
    });
  }

  private planSnapshot(capa: CapaDocument): Record<string, unknown> {
    return {
      capaNumber: capa.capaNumber,
      title: capa.title,
      source: capa.source,
      problemStatement: capa.problemStatement,
      deviationIds: [...capa.deviationIds],
      ownerUserId: capa.ownerUserId,
      departmentId: capa.departmentId ? capa.departmentId.toString() : null,
      targetDate: capa.targetDate.toISOString(),
      status: capa.status,
      actions: capa.actions.map((action) => actionSnapshot(action)),
      effectivenessCriteria: capa.effectivenessCriteria,
      effectivenessCheckDate: capa.effectivenessCheckDate ? capa.effectivenessCheckDate.toISOString() : null,
      predecessorCapaId: capa.predecessorCapaId,
    };
  }

  private async toDataMany(tenantId: string, docs: CapaDocument[]): Promise<CapaData[]> {
    const deviationIds = [...new Set(docs.flatMap((doc) => doc.deviationIds))].filter((id) => Types.ObjectId.isValid(id));
    const deviations = deviationIds.length ? await this.deviationModel.find({ tenantId, _id: { $in: deviationIds } }, { deviationNumber: 1 }) : [];
    const numberById = new Map(deviations.map((deviation) => [deviation._id.toString(), deviation.deviationNumber]));

    // CAPA-6 / CAPA-7 progress, from the local mirrors.
    const actions = docs.flatMap((doc) => doc.actions);
    const revisionIds = actions.map((action) => action.revisionVersionId).filter((value): value is string => Boolean(value));
    const revisions = new Map((await this.documentDirectory.findVersions(tenantId, revisionIds)).map((version) => [version.versionId, version]));
    const changeNumbers = await this.changeRequestService.numbersByIds(
      tenantId,
      [...revisions.values()].map((version) => version.changeRequestId).filter((value): value is string => Boolean(value)),
    );
    const trainedByAction = new Map<string, number>();
    for (const action of actions) {
      if (action.kind !== CapaActionKind.RETRAINING || !action.retrainingVersionId || !action.retrainingRequestedAt) continue;
      const trained = await this.recordDirectory.usersTrainedSince(tenantId, action.retrainingVersionId, action.retrainingTargetUserIds, action.retrainingRequestedAt);
      trainedByAction.set(action._id.toString(), trained.size);
    }
    return docs.map((doc) => toCapaData(doc, numberById, { revisions, changeNumbers, trainedByAction }));
  }

  private async toData(tenantId: string, doc: CapaDocument): Promise<CapaData> {
    return (await this.toDataMany(tenantId, [doc]))[0];
  }
}

function actionSnapshot(action: CapaActionDoc): Record<string, unknown> {
  return {
    actionId: action._id.toString(),
    type: action.type,
    description: action.description,
    ownerUserId: action.ownerUserId,
    dueDate: action.dueDate.toISOString(),
    status: action.status,
    evidenceFileName: action.evidenceFileName,
    completionNote: action.completionNote,
  };
}

// CAPA-5: overdue = live and past the target date, an open action past due, or an effectiveness
// check past due.
export function isCapaOverdue(doc: CapaDocument, now: Date = new Date()): boolean {
  if (!ACTIVE_STATUSES.includes(doc.status)) return false;
  if (isPastDue(doc.targetDate, now)) return true;
  if (doc.status === CapaStatus.IN_PROGRESS && doc.actions.some((action) => action.status === CapaActionStatus.OPEN && isPastDue(action.dueDate, now))) {
    return true;
  }
  return doc.status === CapaStatus.PENDING_EFFECTIVENESS_CHECK && isPastDue(doc.effectivenessCheckDate, now);
}

interface ActionProgress {
  revisions: Map<string, { versionLabel: string; state: string; changeRequestId: string | null }>;
  changeNumbers: Map<string, string>;
  trainedByAction: Map<string, number>;
}

function toCapaData(doc: CapaDocument, deviationNumberById: Map<string, string>, progress: ActionProgress): CapaData {
  const now = new Date();
  return {
    id: doc._id.toString(),
    tenantId: doc.tenantId.toString(),
    capaNumber: doc.capaNumber,
    title: doc.title,
    source: doc.source,
    problemStatement: doc.problemStatement,
    deviationIds: [...doc.deviationIds],
    deviationNumbers: doc.deviationIds.map((id) => deviationNumberById.get(id) ?? '—'),
    ownerUserId: doc.ownerUserId,
    ownerName: doc.ownerName,
    departmentId: doc.departmentId ? doc.departmentId.toString() : null,
    targetDate: doc.targetDate.toISOString(),
    status: doc.status,
    actions: doc.actions.map((action) => ({
      id: action._id.toString(),
      type: action.type,
      kind: action.kind ?? CapaActionKind.GENERAL,
      description: action.description,
      ownerUserId: action.ownerUserId,
      ownerName: action.ownerName,
      dueDate: action.dueDate.toISOString(),
      status: action.status,
      evidenceFileName: action.evidenceFileName,
      evidenceContentType: action.evidenceContentType,
      completionNote: action.completionNote,
      completedAt: action.completedAt ? action.completedAt.toISOString() : null,
      completedByName: action.completedByName,
      isOverdue: doc.status === CapaStatus.IN_PROGRESS && action.status === CapaActionStatus.OPEN && isPastDue(action.dueDate, now),
      retraining:
        action.kind === CapaActionKind.RETRAINING && action.retrainingVersionId
          ? {
              versionId: action.retrainingVersionId,
              versionLabel: action.retrainingVersionLabel ?? '',
              docNumber: action.docNumber ?? '',
              title: action.documentTitle ?? '',
              userIds: [...action.retrainingUserIds],
              roleIds: [...action.retrainingRoleIds],
              requestedAt: action.retrainingRequestedAt ? action.retrainingRequestedAt.toISOString() : null,
              total: action.retrainingTargetUserIds.length,
              trained: progress.trainedByAction.get(action._id.toString()) ?? 0,
            }
          : null,
      revision:
        action.kind === CapaActionKind.DOCUMENT_REVISION && action.documentId
          ? (() => {
              const version = action.revisionVersionId ? progress.revisions.get(action.revisionVersionId) : undefined;
              return {
                documentId: action.documentId,
                docNumber: action.docNumber ?? '',
                title: action.documentTitle ?? '',
                versionId: action.revisionVersionId,
                versionLabel: version?.versionLabel ?? null,
                state: version?.state ?? null,
                changeRequestId: version?.changeRequestId ?? null,
                changeNumber: version?.changeRequestId ? progress.changeNumbers.get(version.changeRequestId) ?? null : null,
              };
            })()
          : null,
    })),
    effectivenessCriteria: doc.effectivenessCriteria,
    effectivenessCheckDate: doc.effectivenessCheckDate ? doc.effectivenessCheckDate.toISOString() : null,
    effectivenessOutcome: doc.effectivenessOutcome,
    effectivenessJustification: doc.effectivenessJustification,
    effectivenessCheckedByName: doc.effectivenessCheckedByName,
    effectivenessCheckedAt: doc.effectivenessCheckedAt ? doc.effectivenessCheckedAt.toISOString() : null,
    predecessorCapaId: doc.predecessorCapaId,
    followUpCapaId: doc.followUpCapaId,
    closedAt: doc.closedAt ? doc.closedAt.toISOString() : null,
    isOverdue: isCapaOverdue(doc, now),
    createdAt: (doc as unknown as { createdAt: Date }).createdAt.toISOString(),
  };
}

// CAPA-6: what Training needs to (re)assign one retraining action's version.
function toRetrainingRequestedEvent(tenantId: string, capa: CapaDocument, action: CapaDocument['actions'][number]): RetrainingRequestedEvent {
  return {
    tenantId,
    documentId: action.documentId ?? '',
    docNumber: action.docNumber ?? '',
    title: action.documentTitle ?? '',
    versionId: action.retrainingVersionId ?? '',
    versionLabel: action.retrainingVersionLabel ?? '',
    userIds: [...action.retrainingTargetUserIds],
    reason: `Retraining required by ${capa.capaNumber}.`,
    requestedAt: (action.retrainingRequestedAt ?? new Date()).toISOString(),
  };
}
