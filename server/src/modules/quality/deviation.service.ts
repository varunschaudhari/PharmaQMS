import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  AuditAction,
  CLOSED_CAPA_STATUSES,
  CapaStatus,
  DeviationStatus,
  SignatureMeaning,
  assertDeviationStatusTransition,
  type CreateDeviationRequest,
  type DeviationData,
  type DeviationTrendData,
  type ExtendDeviationDueDateRequest,
  type ListDeviationsQuery,
  type QualityLinkEntityType,
  type TriageDeviationRequest,
  type UpdateDeviationDraftRequest,
  type UpdateDeviationInvestigationRequest,
} from '@pharmaqms/shared';
import { Model, Types } from 'mongoose';
import type { SigningContext } from '../../common/decorators/current-signing-context.decorator';
import { FILE_STORAGE, type FileStorage } from '../../common/storage/file-storage.interface';
import { AuditService } from '../../platform/audit/audit.service';
import { User, UserDocument } from '../../platform/auth/schemas/user.schema';
import { EsignService } from '../../platform/esign/esign.service';
import { NumberingService } from '../../platform/numbering/numbering.service';
import { QrService } from '../../platform/qr/qr.service';
import { Department, DepartmentDocument } from '../../platform/tenant/schemas/department.schema';
import { Tenant, TenantDocument } from '../../platform/tenant/schemas/tenant.schema';
import { resolveDeviationDueDays, resolveTenantTimezone } from '../../platform/tenant/tenant-settings.util';
import { WorkflowService, type WorkflowActor } from '../../platform/workflow/workflow.service';
import { DocumentDirectoryService, documentVersionLabel } from './mirrors/document-directory.service';
import { DEVIATION_ENTITY_TYPE, DEVIATION_NUMBERING_TYPE } from './quality-entity-types';
import {
  activeUserName,
  assertValidUpload,
  badRequest,
  calendarDatePlusDays,
  departmentCodeOrThrow,
  escapeRegex,
  isPastDue,
  notFound,
  type QualityActor,
  type UploadedQualityFile,
} from './quality-support';
import { Capa, CapaDocument } from './schemas/capa.schema';
import { Deviation, DeviationDocument, type DeviationLink } from './schemas/deviation.schema';

const OPEN_STATUSES = [DeviationStatus.LOGGED, DeviationStatus.UNDER_INVESTIGATION, DeviationStatus.PENDING_QA_CLOSURE];
const DEV_ENTITY_LINKS: Array<{ field: 'equipmentId' | 'roomId' | 'materialLotId'; entityType: QualityLinkEntityType; label: string }> = [
  { field: 'equipmentId', entityType: 'Equipment', label: 'equipment' },
  { field: 'roomId', entityType: 'Room', label: 'room' },
  { field: 'materialLotId', entityType: 'MaterialLot', label: 'material lot' },
];

// DEV (SPEC.md §7.5): the deviation lifecycle. Every change is audited (PLT-2) through
// AuditService.record(); triage is e-signed (PLT-3); closure runs through the PLT-4 workflow
// (DeviationWorkflowBinding applies the outcome inside the approval request). Links to equipment / rooms / lots are validated
// through the PLT-7 QR registry, so this module never reads another business module directly.
@Injectable()
export class DeviationService {
  constructor(
    @InjectModel(Deviation.name) private readonly deviationModel: Model<DeviationDocument>,
    @InjectModel(Capa.name) private readonly capaModel: Model<CapaDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Department.name) private readonly departmentModel: Model<DepartmentDocument>,
    @InjectModel(Tenant.name) private readonly tenantModel: Model<TenantDocument>,
    private readonly numberingService: NumberingService,
    private readonly qrService: QrService,
    private readonly esignService: EsignService,
    private readonly workflowService: WorkflowService,
    private readonly auditService: AuditService,
    @Inject(FILE_STORAGE) private readonly fileStorage: FileStorage,
    private readonly documentDirectory: DocumentDirectoryService,
  ) {}

  // DEV-1 / DEV-2 / DEV-8
  async create(tenantId: string, actor: QualityActor, dto: CreateDeviationRequest): Promise<DeviationData> {
    const departmentCode = dto.departmentId ? await departmentCodeOrThrow(this.departmentModel, tenantId, dto.departmentId) : undefined;
    const links = await this.resolveLinks(tenantId, dto);
    const documentLabel = dto.documentVersionId ? await this.documentLabelOrThrow(tenantId, dto.documentVersionId) : null;
    if (dto.calibrationRecordId && !dto.equipmentId) {
      throw badRequest('A deviation raised from a calibration record must also link its equipment.');
    }

    const deviationNumber = await this.numberingService.generateNumber(tenantId, DEVIATION_NUMBERING_TYPE, departmentCode);
    const deviation = await this.deviationModel.create({
      tenantId,
      deviationNumber,
      title: dto.title,
      description: dto.description,
      type: dto.type,
      status: dto.saveAsDraft ? DeviationStatus.DRAFT : DeviationStatus.LOGGED,
      occurredAt: new Date(dto.occurredAt),
      discoveredOn: new Date(dto.discoveredOn),
      departmentId: dto.departmentId ?? null,
      productBatchRef: dto.productBatchRef || null,
      reportedByUserId: actor.userId,
      reportedByName: actor.fullName,
      links,
      documentVersionId: dto.documentVersionId ?? null,
      documentVersionLabel: documentLabel,
      calibrationRecordId: dto.calibrationRecordId ?? null,
    });

    await this.audit(tenantId, actor, deviation, AuditAction.CREATE, null, this.coreSnapshot(deviation));
    return this.toData(tenantId, deviation);
  }

  async updateDraft(tenantId: string, deviationId: string, actor: QualityActor, dto: UpdateDeviationDraftRequest): Promise<DeviationData> {
    const deviation = await this.findOrThrow(tenantId, deviationId);
    if (deviation.status !== DeviationStatus.DRAFT) throw badRequest('Only a draft deviation can be edited.');
    const before = this.coreSnapshot(deviation);

    if (dto.departmentId !== undefined && dto.departmentId !== null) {
      await departmentCodeOrThrow(this.departmentModel, tenantId, dto.departmentId);
    }
    if (dto.equipmentId !== undefined || dto.roomId !== undefined || dto.materialLotId !== undefined) {
      const current = Object.fromEntries(deviation.links.map((link) => [link.entityType, link.entityId]));
      deviation.links = await this.resolveLinks(tenantId, {
        equipmentId: dto.equipmentId ?? current.Equipment,
        roomId: dto.roomId ?? current.Room,
        materialLotId: dto.materialLotId ?? current.MaterialLot,
      });
    }
    if (dto.title !== undefined) deviation.title = dto.title;
    if (dto.description !== undefined) deviation.description = dto.description;
    if (dto.type !== undefined) deviation.type = dto.type;
    if (dto.occurredAt !== undefined) deviation.occurredAt = new Date(dto.occurredAt);
    if (dto.discoveredOn !== undefined) deviation.discoveredOn = new Date(dto.discoveredOn);
    if (dto.departmentId !== undefined) deviation.departmentId = (dto.departmentId ?? null) as unknown as DeviationDocument['departmentId'];
    if (dto.productBatchRef !== undefined) deviation.productBatchRef = dto.productBatchRef || null;
    if (dto.documentVersionId !== undefined) {
      deviation.documentVersionLabel = dto.documentVersionId ? await this.documentLabelOrThrow(tenantId, dto.documentVersionId) : null;
      deviation.documentVersionId = dto.documentVersionId || null;
    }
    await deviation.save();

    await this.audit(tenantId, actor, deviation, AuditAction.UPDATE, before, this.coreSnapshot(deviation));
    return this.toData(tenantId, deviation);
  }

  async log(tenantId: string, deviationId: string, actor: QualityActor): Promise<DeviationData> {
    const deviation = await this.findOrThrow(tenantId, deviationId);
    await this.transition(tenantId, actor, deviation, DeviationStatus.LOGGED, null);
    return this.toData(tenantId, deviation);
  }

  // Iron Rule 3: only a draft that was never logged can be withdrawn — and it is cancelled, not deleted.
  async cancel(tenantId: string, deviationId: string, actor: QualityActor, reason: string): Promise<DeviationData> {
    const deviation = await this.findOrThrow(tenantId, deviationId);
    await this.transition(tenantId, actor, deviation, DeviationStatus.CANCELLED, reason);
    return this.toData(tenantId, deviation);
  }

  // DEV-3: e-signed QA triage ("Reviewed by"); Logged → Under Investigation.
  async triage(tenantId: string, deviationId: string, signer: SigningContext, dto: TriageDeviationRequest): Promise<DeviationData> {
    const deviation = await this.findOrThrow(tenantId, deviationId);
    this.assertTransition(deviation.status, DeviationStatus.UNDER_INVESTIGATION);
    const investigatorName = await activeUserName(this.userModel, tenantId, dto.investigatorUserId, 'investigator');

    const tenant = await this.tenantModel.findById(tenantId);
    const dueDate = dto.dueDate
      ? new Date(dto.dueDate)
      : calendarDatePlusDays(new Date(), resolveTenantTimezone(tenant), resolveDeviationDueDays(tenant, dto.classification));

    const before = this.triageSnapshot(deviation);
    await this.esignService.createSignature({
      tenantId,
      userId: signer.userId,
      userFullName: signer.fullName,
      meaning: SignatureMeaning.REVIEWED_BY,
      entityType: DEVIATION_ENTITY_TYPE,
      entityId: deviationId,
      entitySnapshot: {
        deviationNumber: deviation.deviationNumber,
        classification: dto.classification,
        immediateAction: dto.immediateAction,
        initialImpactAssessment: dto.initialImpactAssessment,
        investigatorUserId: dto.investigatorUserId,
        dueDate: dueDate.toISOString(),
      },
      reason: null,
    });

    deviation.classification = dto.classification;
    deviation.immediateAction = dto.immediateAction;
    deviation.initialImpactAssessment = dto.initialImpactAssessment;
    deviation.investigatorUserId = dto.investigatorUserId;
    deviation.investigatorName = investigatorName;
    deviation.dueDate = dueDate;
    deviation.triagedAt = new Date();
    deviation.status = DeviationStatus.UNDER_INVESTIGATION;
    await deviation.save();

    const actor = { userId: signer.userId, fullName: signer.fullName };
    await this.audit(tenantId, actor, deviation, AuditAction.DEVIATION_TRIAGED, { ...before, status: DeviationStatus.LOGGED }, {
      ...this.triageSnapshot(deviation),
      status: deviation.status,
    });
    return this.toData(tenantId, deviation);
  }

  // DEV-4
  async updateInvestigation(tenantId: string, deviationId: string, actor: QualityActor, dto: UpdateDeviationInvestigationRequest): Promise<DeviationData> {
    const deviation = await this.findOrThrow(tenantId, deviationId);
    if (deviation.status !== DeviationStatus.UNDER_INVESTIGATION) {
      throw badRequest('Investigation details can only be changed while the deviation is under investigation.');
    }
    const before = this.investigationSnapshot(deviation);
    if (dto.rootCauseMethod !== undefined) deviation.rootCauseMethod = dto.rootCauseMethod;
    if (dto.rootCauseAnalysis !== undefined) deviation.rootCauseAnalysis = dto.rootCauseAnalysis || null;
    if (dto.rootCauseCategory !== undefined) deviation.rootCauseCategory = dto.rootCauseCategory;
    if (dto.productImpactAssessment !== undefined) deviation.productImpactAssessment = dto.productImpactAssessment || null;
    await deviation.save();
    await this.audit(tenantId, actor, deviation, AuditAction.UPDATE, before, this.investigationSnapshot(deviation));
    return this.toData(tenantId, deviation);
  }

  // DEV-4: evidence files. Never removable once attached (Iron Rule 3).
  async addAttachment(tenantId: string, deviationId: string, actor: QualityActor, upload: UploadedQualityFile | undefined): Promise<DeviationData> {
    const file = assertValidUpload(upload);
    const deviation = await this.findOrThrow(tenantId, deviationId);
    if ([DeviationStatus.CLOSED, DeviationStatus.CANCELLED].includes(deviation.status)) {
      throw badRequest('Attachments cannot be added to a closed or cancelled deviation — add an addendum instead.');
    }
    const attachmentId = new Types.ObjectId();
    const fileKey = `quality/${tenantId}/deviations/${deviationId}/${attachmentId.toString()}/${file.originalname}`;
    await this.fileStorage.put(fileKey, file.buffer, file.mimetype);
    deviation.attachments.push({
      _id: attachmentId,
      fileKey,
      fileName: file.originalname,
      contentType: file.mimetype,
      uploadedAt: new Date(),
      uploadedByUserId: actor.userId,
      uploadedByName: actor.fullName,
    });
    await deviation.save();
    await this.audit(tenantId, actor, deviation, AuditAction.DEVIATION_ATTACHMENT_ADDED, null, { fileName: file.originalname });
    return this.toData(tenantId, deviation);
  }

  async getAttachment(tenantId: string, deviationId: string, attachmentId: string): Promise<{ buffer: Buffer; contentType: string; fileName: string }> {
    const deviation = await this.findOrThrow(tenantId, deviationId);
    const attachment = deviation.attachments.find((entry) => entry._id.toString() === attachmentId);
    if (!attachment) throw notFound('Attachment not found.');
    const stored = await this.fileStorage.get(attachment.fileKey);
    return { buffer: stored.buffer, contentType: stored.contentType, fileName: attachment.fileName };
  }

  // DEV-7: extending the due date is an audited change with a mandatory reason.
  async extendDueDate(tenantId: string, deviationId: string, actor: QualityActor, dto: ExtendDeviationDueDateRequest): Promise<DeviationData> {
    const deviation = await this.findOrThrow(tenantId, deviationId);
    if (![DeviationStatus.UNDER_INVESTIGATION, DeviationStatus.PENDING_QA_CLOSURE].includes(deviation.status) || !deviation.dueDate) {
      throw badRequest('Only an open, triaged deviation has a due date to extend.');
    }
    const next = new Date(dto.dueDate);
    if (next.getTime() <= deviation.dueDate.getTime()) throw badRequest('The new due date must be later than the current one.');
    const before = { dueDate: deviation.dueDate.toISOString() };
    deviation.dueDate = next;
    await deviation.save();
    await this.audit(tenantId, actor, deviation, AuditAction.DEVIATION_DUE_DATE_EXTENDED, before, { dueDate: next.toISOString() }, dto.reason);
    return this.toData(tenantId, deviation);
  }

  // DEV-5: link an existing CAPA (both sides record the link).
  async linkCapa(tenantId: string, deviationId: string, actor: QualityActor, capaId: string, requiredForClosure: boolean): Promise<DeviationData> {
    const deviation = await this.findOrThrow(tenantId, deviationId);
    if (![DeviationStatus.LOGGED, ...OPEN_STATUSES].includes(deviation.status)) throw badRequest('CAPAs can only be linked to an open deviation.');
    if (deviation.capaLinks.some((link) => link.capaId === capaId)) throw badRequest('This CAPA is already linked.');
    const capa = Types.ObjectId.isValid(capaId) ? await this.capaModel.findOne({ _id: capaId, tenantId }) : null;
    if (!capa) throw notFound('CAPA not found.');

    deviation.capaLinks.push({ capaId, requiredForClosure });
    await deviation.save();
    if (!capa.deviationIds.includes(deviationId)) {
      capa.deviationIds.push(deviationId);
      await capa.save();
    }
    await this.audit(tenantId, actor, deviation, AuditAction.DEVIATION_CAPA_LINKED, null, { capaNumber: capa.capaNumber, requiredForClosure });
    return this.toData(tenantId, deviation);
  }

  // DEV-6: Under Investigation → Pending QA Closure, starting the PLT-4 closure workflow.
  async submitForClosure(tenantId: string, deviationId: string, actor: WorkflowActor): Promise<DeviationData> {
    const deviation = await this.findOrThrow(tenantId, deviationId);
    this.assertTransition(deviation.status, DeviationStatus.PENDING_QA_CLOSURE);
    const missing = [
      ['root-cause method', deviation.rootCauseMethod],
      ['root-cause analysis', deviation.rootCauseAnalysis],
      ['root-cause category', deviation.rootCauseCategory],
      ['product impact assessment', deviation.productImpactAssessment],
    ]
      .filter(([, value]) => !value)
      .map(([label]) => label);
    if (missing.length) throw badRequest(`Complete the investigation before closure: ${missing.join(', ')}.`);

    // DEV-5: every CAPA marked "required for closure" must itself be closed (a cancelled draft
    // never became a plan, so it does not block).
    const requiredIds = deviation.capaLinks.filter((link) => link.requiredForClosure).map((link) => link.capaId);
    if (requiredIds.length) {
      const openRequired = await this.capaModel.find({ tenantId, _id: { $in: requiredIds }, status: { $nin: [...CLOSED_CAPA_STATUSES, CapaStatus.CANCELLED] } }, { capaNumber: 1 });
      if (openRequired.length) {
        throw badRequest(`These CAPAs are required for closure and are not closed yet: ${openRequired.map((c) => c.capaNumber).join(', ')}.`);
      }
    }

    // Workflow first: if no closure workflow is configured nothing changes here.
    await this.workflowService.submit(tenantId, DEVIATION_ENTITY_TYPE, deviationId, actor);
    await this.transition(tenantId, actor, deviation, DeviationStatus.PENDING_QA_CLOSURE, null);
    return this.toData(tenantId, deviation);
  }

  // DEV-6: applied by DeviationWorkflowBinding inside the approve/reject request. A deviation that
  // is not pending closure is refused (never silently skipped), so the workflow cannot run ahead.
  async applyClosureOutcome(tenantId: string, deviationId: string, outcome: 'approved' | 'rejected', actor: QualityActor, comment: string | null): Promise<void> {
    const deviation = await this.findOrThrow(tenantId, deviationId);
    if (deviation.status !== DeviationStatus.PENDING_QA_CLOSURE) {
      throw badRequest(`${deviation.deviationNumber} is not pending QA closure.`);
    }
    if (outcome === 'approved') {
      deviation.closedAt = new Date();
      await this.transition(tenantId, actor, deviation, DeviationStatus.CLOSED, comment);
    } else {
      await this.transition(tenantId, actor, deviation, DeviationStatus.UNDER_INVESTIGATION, comment);
    }
  }

  // DEV-6: corrections after logging — especially after closure — are addenda, never edits.
  async addAddendum(tenantId: string, deviationId: string, actor: QualityActor, text: string): Promise<DeviationData> {
    const deviation = await this.findOrThrow(tenantId, deviationId);
    if ([DeviationStatus.DRAFT, DeviationStatus.CANCELLED].includes(deviation.status)) {
      throw badRequest('Edit the draft directly; addenda are for logged deviations.');
    }
    deviation.addenda.push({ _id: new Types.ObjectId(), text, addedByUserId: actor.userId, addedByName: actor.fullName, addedAt: new Date() });
    await deviation.save();
    await this.audit(tenantId, actor, deviation, AuditAction.DEVIATION_ADDENDUM_ADDED, null, { text });
    return this.toData(tenantId, deviation);
  }

  async get(tenantId: string, deviationId: string): Promise<DeviationData> {
    return this.toData(tenantId, await this.findOrThrow(tenantId, deviationId));
  }

  async list(tenantId: string, query: ListDeviationsQuery): Promise<{ items: DeviationData[]; total: number }> {
    const filter = this.buildFilter(tenantId, query);
    const [docs, total] = await Promise.all([
      this.deviationModel
        .find(filter)
        .sort({ occurredAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit),
      this.deviationModel.countDocuments(filter),
    ]);
    return { items: await this.toDataMany(tenantId, docs), total };
  }

  // DEV-1 / DEV-4: what a reporter or assigned investigator can see without deviations:view.
  async listAssigned(tenantId: string, userId: string): Promise<DeviationData[]> {
    const docs = await this.deviationModel
      .find({ tenantId, $or: [{ reportedByUserId: userId }, { investigatorUserId: userId }] })
      .sort({ occurredAt: -1 })
      .limit(200);
    return this.toDataMany(tenantId, docs);
  }

  // DEV-9: the full filtered register (export) — capped for sanity.
  async listAll(tenantId: string, query: Omit<ListDeviationsQuery, 'page' | 'limit'>): Promise<DeviationData[]> {
    const docs = await this.deviationModel.find(this.buildFilter(tenantId, query)).sort({ occurredAt: -1 }).limit(5000);
    return this.toDataMany(tenantId, docs);
  }

  // DEV-9: trend counts over the filtered register.
  async trend(tenantId: string, query: Omit<ListDeviationsQuery, 'page' | 'limit'>): Promise<DeviationTrendData> {
    const tenant = await this.tenantModel.findById(tenantId);
    const timeZone = resolveTenantTimezone(tenant);
    const docs = await this.deviationModel.find(this.buildFilter(tenantId, query), {
      classification: 1,
      status: 1,
      rootCauseCategory: 1,
      departmentId: 1,
      occurredAt: 1,
    });
    const count = (map: Record<string, number>, key: string) => {
      map[key] = (map[key] ?? 0) + 1;
    };
    const byClassification: Record<string, number> = {};
    const byStatus: Record<string, number> = {};
    const byRootCauseCategory: Record<string, number> = {};
    const byDepartment = new Map<string | null, number>();
    const byMonth = new Map<string, number>();
    for (const doc of docs) {
      count(byClassification, doc.classification ?? 'unclassified');
      count(byStatus, doc.status);
      count(byRootCauseCategory, doc.rootCauseCategory ?? 'not_determined');
      const department = doc.departmentId ? doc.departmentId.toString() : null;
      byDepartment.set(department, (byDepartment.get(department) ?? 0) + 1);
      const month = formatMonth(doc.occurredAt, timeZone);
      byMonth.set(month, (byMonth.get(month) ?? 0) + 1);
    }
    return {
      total: docs.length,
      byClassification,
      byStatus,
      byRootCauseCategory,
      byDepartment: [...byDepartment.entries()].map(([departmentId, value]) => ({ departmentId, count: value })),
      byMonth: [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, value]) => ({ month, count: value })),
    };
  }

  // DEV-7: open, triaged deviations with a due date — for the overdue scanner.
  async listWithDueDates(tenantId: string): Promise<DeviationDocument[]> {
    return this.deviationModel.find({
      tenantId,
      status: { $in: [DeviationStatus.UNDER_INVESTIGATION, DeviationStatus.PENDING_QA_CLOSURE] },
      dueDate: { $ne: null },
    });
  }

  async findOrThrow(tenantId: string, deviationId: string): Promise<DeviationDocument> {
    const deviation = await this.deviationModel.findOne({ _id: deviationId, tenantId });
    if (!deviation) throw notFound('Deviation not found.');
    return deviation;
  }

  // ------------------------------------------------------------------------------------ helpers

  private buildFilter(tenantId: string, query: Omit<ListDeviationsQuery, 'page' | 'limit'>): Record<string, unknown> {
    const filter: Record<string, unknown> = { tenantId };
    if (query.status) filter.status = query.status;
    if (query.classification) filter.classification = query.classification;
    if (query.departmentId) filter.departmentId = query.departmentId;
    if (query.rootCauseCategory) filter.rootCauseCategory = query.rootCauseCategory;
    if (query.equipmentId) filter['links.entityId'] = query.equipmentId;
    if (query.calibrationRecordId) filter.calibrationRecordId = query.calibrationRecordId;
    if (query.overdue) {
      filter.status = { $in: [DeviationStatus.UNDER_INVESTIGATION, DeviationStatus.PENDING_QA_CLOSURE] };
      filter.dueDate = { $lte: new Date(Date.now() - 24 * 60 * 60 * 1000) };
    }
    if (query.from || query.to) {
      const occurredAt: Record<string, Date> = {};
      if (query.from) occurredAt.$gte = new Date(query.from);
      if (query.to) occurredAt.$lt = new Date(new Date(query.to).getTime() + 24 * 60 * 60 * 1000);
      filter.occurredAt = occurredAt;
    }
    if (query.search) {
      const pattern = escapeRegex(query.search);
      filter.$or = [
        { deviationNumber: { $regex: pattern, $options: 'i' } },
        { title: { $regex: pattern, $options: 'i' } },
        { productBatchRef: { $regex: pattern, $options: 'i' } },
      ];
    }
    return filter;
  }

  private async resolveLinks(
    tenantId: string,
    ids: { equipmentId?: string; roomId?: string; materialLotId?: string },
  ): Promise<DeviationLink[]> {
    const links: DeviationLink[] = [];
    for (const { field, entityType, label } of DEV_ENTITY_LINKS) {
      const entityId = ids[field];
      if (!entityId) continue;
      const qr = await this.qrService.findForEntity(tenantId, entityType, entityId);
      if (!qr) throw badRequest(`The linked ${label} was not found.`);
      links.push({ entityType, entityId, entityCode: qr.entityCode, entityName: qr.entityName });
    }
    return links;
  }

  // DEV-1: the linked document version must be one this tenant actually has (Iron Rule 5).
  private async documentLabelOrThrow(tenantId: string, versionId: string): Promise<string> {
    const version = await this.documentDirectory.findVersion(tenantId, versionId);
    if (!version) throw badRequest('The linked document version was not found.');
    return documentVersionLabel(version);
  }

  private assertTransition(from: DeviationStatus, to: DeviationStatus): void {
    try {
      assertDeviationStatusTransition(from, to);
    } catch (error) {
      throw badRequest(error instanceof Error ? error.message : 'Invalid deviation status transition.');
    }
  }

  private async transition(tenantId: string, actor: QualityActor, deviation: DeviationDocument, to: DeviationStatus, reason: string | null): Promise<void> {
    this.assertTransition(deviation.status, to);
    const from = deviation.status;
    deviation.status = to;
    await deviation.save();
    await this.audit(tenantId, actor, deviation, AuditAction.STATUS_CHANGE, { status: from }, { status: to }, reason);
  }

  private async audit(
    tenantId: string,
    actor: QualityActor,
    deviation: DeviationDocument,
    action: AuditAction,
    before: Record<string, unknown> | null,
    after: Record<string, unknown>,
    reason: string | null = null,
  ): Promise<void> {
    await this.auditService.record({
      tenantId,
      actor,
      entityType: DEVIATION_ENTITY_TYPE,
      entityId: deviation._id.toString(),
      action,
      before,
      after,
      reason,
    });
  }

  private coreSnapshot(deviation: DeviationDocument): Record<string, unknown> {
    return {
      deviationNumber: deviation.deviationNumber,
      title: deviation.title,
      description: deviation.description,
      type: deviation.type,
      status: deviation.status,
      occurredAt: deviation.occurredAt.toISOString(),
      discoveredOn: deviation.discoveredOn.toISOString(),
      departmentId: deviation.departmentId ? deviation.departmentId.toString() : null,
      productBatchRef: deviation.productBatchRef,
      links: deviation.links.map((link) => `${link.entityType}:${link.entityCode}`),
      documentVersionId: deviation.documentVersionId,
      documentVersionLabel: deviation.documentVersionLabel,
      calibrationRecordId: deviation.calibrationRecordId,
    };
  }

  private triageSnapshot(deviation: DeviationDocument): Record<string, unknown> {
    return {
      classification: deviation.classification,
      immediateAction: deviation.immediateAction,
      initialImpactAssessment: deviation.initialImpactAssessment,
      investigatorUserId: deviation.investigatorUserId,
      dueDate: deviation.dueDate ? deviation.dueDate.toISOString() : null,
    };
  }

  private investigationSnapshot(deviation: DeviationDocument): Record<string, unknown> {
    return {
      rootCauseMethod: deviation.rootCauseMethod,
      rootCauseAnalysis: deviation.rootCauseAnalysis,
      rootCauseCategory: deviation.rootCauseCategory,
      productImpactAssessment: deviation.productImpactAssessment,
    };
  }

  private async toDataMany(tenantId: string, docs: DeviationDocument[]): Promise<DeviationData[]> {
    const capaIds = [...new Set(docs.flatMap((doc) => doc.capaLinks.map((link) => link.capaId)))].filter((capaId) => Types.ObjectId.isValid(capaId));
    const capas = capaIds.length ? await this.capaModel.find({ tenantId, _id: { $in: capaIds } }, { capaNumber: 1, title: 1, status: 1 }) : [];
    const capaById = new Map(capas.map((capa) => [capa._id.toString(), capa]));
    return docs.map((doc) => toDeviationData(doc, capaById));
  }

  private async toData(tenantId: string, doc: DeviationDocument): Promise<DeviationData> {
    return (await this.toDataMany(tenantId, [doc]))[0];
  }
}

function formatMonth(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).format(date).slice(0, 7);
}

function toDeviationData(doc: DeviationDocument, capaById: Map<string, CapaDocument>): DeviationData {
  const open = OPEN_STATUSES.includes(doc.status);
  return {
    id: doc._id.toString(),
    tenantId: doc.tenantId.toString(),
    deviationNumber: doc.deviationNumber,
    title: doc.title,
    description: doc.description,
    type: doc.type,
    status: doc.status,
    occurredAt: doc.occurredAt.toISOString(),
    discoveredOn: doc.discoveredOn.toISOString(),
    departmentId: doc.departmentId ? doc.departmentId.toString() : null,
    productBatchRef: doc.productBatchRef,
    reportedByUserId: doc.reportedByUserId,
    reportedByName: doc.reportedByName,
    links: doc.links.map((link) => ({ entityType: link.entityType, entityId: link.entityId, entityCode: link.entityCode, entityName: link.entityName })),
    documentVersionId: doc.documentVersionId,
    documentVersionLabel: doc.documentVersionLabel,
    calibrationRecordId: doc.calibrationRecordId,
    classification: doc.classification,
    immediateAction: doc.immediateAction,
    initialImpactAssessment: doc.initialImpactAssessment,
    investigatorUserId: doc.investigatorUserId,
    investigatorName: doc.investigatorName,
    dueDate: doc.dueDate ? doc.dueDate.toISOString() : null,
    triagedAt: doc.triagedAt ? doc.triagedAt.toISOString() : null,
    rootCauseMethod: doc.rootCauseMethod,
    rootCauseAnalysis: doc.rootCauseAnalysis,
    rootCauseCategory: doc.rootCauseCategory,
    productImpactAssessment: doc.productImpactAssessment,
    attachments: doc.attachments.map((attachment) => ({
      id: attachment._id.toString(),
      fileName: attachment.fileName,
      contentType: attachment.contentType,
      uploadedAt: attachment.uploadedAt.toISOString(),
      uploadedByName: attachment.uploadedByName,
    })),
    capaLinks: doc.capaLinks.map((link) => {
      const capa = capaById.get(link.capaId);
      return {
        capaId: link.capaId,
        capaNumber: capa?.capaNumber ?? '—',
        title: capa?.title ?? '—',
        status: capa?.status ?? ('draft' as CapaDocument['status']),
        requiredForClosure: link.requiredForClosure,
      };
    }),
    addenda: doc.addenda.map((addendum) => ({
      id: addendum._id.toString(),
      text: addendum.text,
      addedByName: addendum.addedByName,
      addedAt: addendum.addedAt.toISOString(),
    })),
    closedAt: doc.closedAt ? doc.closedAt.toISOString() : null,
    isOverdue: open && isPastDue(doc.dueDate),
    createdAt: (doc as unknown as { createdAt: Date }).createdAt.toISOString(),
  };
}
