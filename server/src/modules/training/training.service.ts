import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { InjectModel } from '@nestjs/mongoose';
import {
  RETRAINING_REQUESTED_EVENT,
  TRAINING_ASSIGNMENT_CHANGED_EVENT,
  type RetrainingRequestedEvent,
  type TrainingAssignmentChangedEvent,
  AuditAction,
  ErrorCode,
  SignatureMeaning,
  TrainingAssignmentSource,
  TrainingAssignmentStatus,
  assertTrainingAssignmentStatusTransition,
  type DocumentTrainingTargetChangedEvent,
  type DocumentVersionFileOpenedEvent,
  type EmployeeTrainingRecordEntry,
  type TrainingAssignmentData,
  type TrainingMatrixEntryData,
  type UserRoleAssignedEvent,
} from '@pharmaqms/shared';
import { Model } from 'mongoose';
import type { SigningContext } from '../../common/decorators/current-signing-context.decorator';
import { AppException } from '../../common/exceptions/app.exception';
import { REPORT_LETTERHEAD_PDF_OPTIONS } from '../../common/pdf/pdf-letterhead';
import { PdfRenderService } from '../../common/pdf/pdf-render.service';
import { AuditService } from '../../platform/audit/audit.service';
import { User, UserDocument } from '../../platform/auth/schemas/user.schema';
import { EsignService } from '../../platform/esign/esign.service';
import { resolveTenantTimezone, resolveTrainingGracePeriodDays } from '../../platform/tenant/tenant-settings.util';
import { Tenant, TenantDocument } from '../../platform/tenant/schemas/tenant.schema';
import { employeeRecordHtml } from './employee-record-html';
import {
  DocumentTrainingTarget,
  DocumentTrainingTargetDocument,
} from './schemas/document-training-target.schema';
import { ExternalTrainingRecord, ExternalTrainingRecordDocument } from './schemas/external-training-record.schema';
import { TrainingAssignment, TrainingAssignmentDocument } from './schemas/training-assignment.schema';
import { TRAINING_ASSIGNMENT_ENTITY_TYPE } from './training-entity-types';
import { TrainingAssessmentService } from './training-assessment.service';

const MONGO_DUPLICATE_KEY = 11000;
const MILLIS_PER_DAY = 24 * 60 * 60 * 1000;

@Injectable()
export class TrainingService {
  constructor(
    @InjectModel(TrainingAssignment.name) private readonly assignmentModel: Model<TrainingAssignmentDocument>,
    @InjectModel(DocumentTrainingTarget.name) private readonly targetModel: Model<DocumentTrainingTargetDocument>,
    // TRN-7: model-only injection (not ExternalTrainingService) purely to read data for the PDF
    // below — same "avoid a circular/needless service dependency" precedent as EquipmentService
    // injecting QualificationRecord/PmPlan models directly.
    @InjectModel(ExternalTrainingRecord.name) private readonly externalTrainingRecordModel: Model<ExternalTrainingRecordDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Tenant.name) private readonly tenantModel: Model<TenantDocument>,
    private readonly auditService: AuditService,
    private readonly esignService: EsignService,
    private readonly pdfRenderService: PdfRenderService,
    private readonly trainingAssessmentService: TrainingAssessmentService,
    // CHG-7 / CAPA-6: publishes assignment changes for the Quality module (optional so unit tests
    // that don't care about events need not provide it; the app always does).
    @Optional() private readonly eventEmitter?: EventEmitter2,
  ) {}

  // CAPA-6: a CAPA retraining action asks for these people to (re)train on this version. A user
  // with an open assignment for the document has it pointed at this version; everyone else gets a
  // new pending assignment — even if they trained on this version before, which is the point of
  // retraining. Safe to deliver again (PLT-6 daily re-send): anyone whose open assignment was
  // (re)assigned since the request, or who has trained on this version since it, is left alone.
  @OnEvent(RETRAINING_REQUESTED_EVENT)
  async handleRetrainingRequested(event: RetrainingRequestedEvent): Promise<void> {
    // A CAPA asks for retraining on the version Effective at the time. Once another version has
    // taken over, or the document is obsolete (Training's own copy of the target), a re-sent
    // request assigns nothing: training on a superseded version would never close.
    const target = await this.targetModel.findOne({ tenantId: event.tenantId, documentId: event.documentId });
    if (target && target.effectiveVersionId !== event.versionId) return;
    const requestedAt = new Date(event.requestedAt);
    for (const userId of event.userIds) {
      const user = await this.userModel.findOne({ _id: userId, tenantId: event.tenantId, isActive: true });
      if (!user) continue;
      const pending = await this.assignmentModel.findOne({
        tenantId: event.tenantId,
        userId,
        documentId: event.documentId,
        status: TrainingAssignmentStatus.PENDING,
      });
      if (pending) {
        // The CAPA names this person: their pending training on the document is now CAPA-required,
        // so leaving the distribution list no longer closes it (TRN-1 "no longer required").
        if (pending.source !== TrainingAssignmentSource.RETRAINING && pending.versionId === event.versionId) {
          const before = { source: pending.source ?? null };
          pending.source = TrainingAssignmentSource.RETRAINING;
          await pending.save();
          await this.auditService.record({
            tenantId: event.tenantId,
            actor: null,
            entityType: TRAINING_ASSIGNMENT_ENTITY_TYPE,
            entityId: pending._id.toString(),
            action: AuditAction.TRAINING_ASSIGNED,
            before,
            after: { source: TrainingAssignmentSource.RETRAINING },
            reason: event.reason,
          });
        }
        // Assigned at or after the request: this request (or a newer version) already set it.
        if (pending.assignedAt >= requestedAt) continue;
        if (pending.versionId !== event.versionId) {
          const before = { versionId: pending.versionId, versionLabel: pending.versionLabel };
          pending.versionId = event.versionId;
          pending.versionLabel = event.versionLabel;
          pending.assignedAt = new Date();
          // CAPA-6 named this person: the assignment no longer closes if they leave the distribution list.
          pending.source = TrainingAssignmentSource.RETRAINING;
          await pending.save();
          await this.auditService.record({
            tenantId: event.tenantId,
            actor: null,
            entityType: TRAINING_ASSIGNMENT_ENTITY_TYPE,
            entityId: pending._id.toString(),
            action: AuditAction.TRAINING_ASSIGNED,
            before,
            after: { versionId: event.versionId, versionLabel: event.versionLabel },
            reason: event.reason,
          });
          this.emitAssignmentChanged(pending);
        }
        continue;
      }
      const trainedSinceRequest = await this.assignmentModel.exists({
        tenantId: event.tenantId,
        userId,
        documentId: event.documentId,
        versionId: event.versionId,
        status: TrainingAssignmentStatus.COMPLETED,
        completedAt: { $gte: requestedAt },
      });
      if (trainedSinceRequest) continue;
      let created: TrainingAssignmentDocument;
      try {
        created = await this.assignmentModel.create({
          tenantId: event.tenantId,
          userId,
          documentId: event.documentId,
          docNumber: event.docNumber,
          documentTitle: event.title,
          versionId: event.versionId,
          versionLabel: event.versionLabel,
          status: TrainingAssignmentStatus.PENDING,
          source: TrainingAssignmentSource.RETRAINING,
          assignedAt: new Date(),
        });
      } catch (error) {
        if (isDuplicateKeyError(error)) continue;
        throw error;
      }
      await this.auditService.record({
        tenantId: event.tenantId,
        actor: null,
        entityType: TRAINING_ASSIGNMENT_ENTITY_TYPE,
        entityId: created._id.toString(),
        action: AuditAction.TRAINING_ASSIGNED,
        before: null,
        after: { userId, docNumber: event.docNumber, versionLabel: event.versionLabel },
        reason: event.reason,
      });
      this.emitAssignmentChanged(created);
    }
  }

  private emitAssignmentChanged(assignment: TrainingAssignmentDocument): void {
    this.eventEmitter?.emit(TRAINING_ASSIGNMENT_CHANGED_EVENT, toAssignmentChangedEvent(assignment));
  }

  // PLT-6 repair (daily scheduled task): Quality keeps a local copy of training assignments
  // (CAPA-6 progress, CHG-7 status), fed by events that are not retried when a handler fails.
  // Re-sends every assignment's current state, one at a time; Quality only upserts.
  async republishAssignments(tenantId: string): Promise<number> {
    let sent = 0;
    for await (const assignment of this.assignmentModel.find({ tenantId }).cursor()) {
      await this.eventEmitter?.emitAsync(TRAINING_ASSIGNMENT_CHANGED_EVENT, toAssignmentChangedEvent(assignment));
      sent += 1;
    }
    return sent;
  }

  // DOC-9/TRN-3: mirror the latest snapshot, then (re)assign for every currently-mapped user.
  async upsertTrainingTarget(event: DocumentTrainingTargetChangedEvent): Promise<void> {
    const previous = await this.targetModel.findOne({ tenantId: event.tenantId, documentId: event.documentId });
    const previousEffectiveVersionId = previous?.effectiveVersionId ?? null;

    const target = await this.targetModel.findOneAndUpdate(
      { tenantId: event.tenantId, documentId: event.documentId },
      {
        $set: {
          docNumber: event.docNumber,
          title: event.title,
          effectiveVersionId: event.effectiveVersionId,
          effectiveVersionLabel: event.effectiveVersionLabel,
          effectiveVersionFileSha256: event.effectiveVersionFileSha256 ?? null,
          distributionRoleIds: event.distributionRoleIds,
          distributionDepartmentIds: event.distributionDepartmentIds,
        },
      },
      { upsert: true, new: true },
    );

    // TRN-1/TRN-3: pending training on this document that nobody needs any more (made obsolete,
    // or the employee is no longer on the changed distribution list) closes as not required.
    await this.closeNoLongerRequired(event.tenantId, { documentId: event.documentId });

    if (!target.effectiveVersionId) {
      return; // Distribution configured, but nothing Effective yet — nothing to assign.
    }

    // TRN-6 (a): the new Effective version carries forward the prior version's assessment (as a
    // fresh Draft requiring QA re-approval) — never auto-usable by trainees.
    if (previousEffectiveVersionId && previousEffectiveVersionId !== target.effectiveVersionId) {
      await this.trainingAssessmentService.carryForwardAssessment(
        event.tenantId,
        event.documentId,
        previousEffectiveVersionId,
        target.effectiveVersionId,
        target.effectiveVersionLabel ?? '',
        target.docNumber,
      );
    }

    const matchQuery = this.buildUserMatchQuery(
      event.tenantId,
      target.distributionRoleIds,
      target.distributionDepartmentIds,
    );
    if (!matchQuery) {
      return;
    }
    const users = await this.userModel.find(matchQuery);
    for (const user of users) {
      await this.ensureAssignment(event.tenantId, user._id.toString(), target);
    }
  }

  private async readAndUnderstoodSnapshot(tenantId: string, assignment: TrainingAssignmentDocument): Promise<Record<string, unknown>> {
    const target = await this.targetModel.findOne({ tenantId, documentId: assignment.documentId });
    return {
      assignmentId: assignment._id.toString(),
      documentId: assignment.documentId,
      docNumber: assignment.docNumber,
      title: assignment.documentTitle,
      versionId: assignment.versionId,
      versionLabel: assignment.versionLabel,
      fileSha256: target && target.effectiveVersionId === assignment.versionId ? (target.effectiveVersionFileSha256 ?? null) : null,
    };
  }

  // TRN-1: "adding a user to a role auto-generates their pending training items" — the reverse
  // direction, driven off the LOCAL mirror (never a live Documents query).
  async syncAssignmentsForUser(event: UserRoleAssignedEvent): Promise<void> {
    // TRN-1: the employee moved role or department — distribution-list training they are no longer
    // on closes as not required (training they still need is assigned below).
    await this.closeNoLongerRequired(event.tenantId, { userId: event.userId });
    const conditions: Record<string, unknown>[] = [{ distributionRoleIds: event.roleId }];
    if (event.departmentId) {
      conditions.push({ distributionDepartmentIds: event.departmentId });
    }
    const targets = await this.targetModel.find({
      tenantId: event.tenantId,
      effectiveVersionId: { $ne: null },
      $or: conditions,
    });
    for (const target of targets) {
      await this.ensureAssignment(event.tenantId, event.userId, target);
    }
  }

  // TRN-2: employee e-signs "Trained — read and understood" (PLT-3) to close their own task.
  async completeAssignment(
    tenantId: string,
    signer: SigningContext,
    assignmentId: string,
  ): Promise<TrainingAssignmentData> {
    const assignment = await this.assignmentModel.findOne({ _id: assignmentId, tenantId });
    if (!assignment) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Training assignment not found.', HttpStatus.NOT_FOUND);
    }
    if (assignment.userId !== signer.userId) {
      throw new AppException(
        ErrorCode.PERMISSION_DENIED,
        'You can only complete your own training assignments.',
        HttpStatus.FORBIDDEN,
      );
    }
    if (assignment.status !== TrainingAssignmentStatus.PENDING) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        assignment.status === TrainingAssignmentStatus.NOT_REQUIRED
          ? 'This training is no longer required.'
          : 'This training assignment has already been completed.',
        HttpStatus.BAD_REQUEST,
      );
    }

    // TRN-2: "employee opens assigned document, confirms reading, e-signs" — the version being
    // signed for must have been opened first (re-checked here, whatever the client shows).
    if (assignment.openedVersionId !== assignment.versionId) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Open the document before signing that you have read and understood it.',
        HttpStatus.BAD_REQUEST,
      );
    }

    // TRN-6: never trust the client to have routed through the quiz first — if this version has
    // an Approved assessment, a passing attempt must already exist (last line of defense, same
    // "service re-checks what the client enforces" pattern as DOC-8's changeSummary).
    if (await this.trainingAssessmentService.hasApprovedAssessment(tenantId, assignment.versionId)) {
      const hasPassed = await this.trainingAssessmentService.hasPassingAttempt(tenantId, assignment._id.toString(), assignment.versionId);
      if (!hasPassed) {
        throw new AppException(
          ErrorCode.VALIDATION_ERROR,
          'Complete and pass the assessment for this document before signing.',
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    await this.esignService.createSignature({
      tenantId,
      userId: signer.userId,
      userFullName: signer.fullName,
      meaning: SignatureMeaning.TRAINED_READ_AND_UNDERSTOOD,
      entityType: TRAINING_ASSIGNMENT_ENTITY_TYPE,
      entityId: assignment._id.toString(),
      // PLT-3 / Iron Rule 4: the trainee signs for this version of this document — by id, and by the
      // SHA-256 of its file when Training knows it (the version is the document's Effective one).
      entitySnapshot: await this.readAndUnderstoodSnapshot(tenantId, assignment),
      reason: null,
    });

    assignment.status = TrainingAssignmentStatus.COMPLETED;
    assignment.completedAt = new Date();
    await assignment.save();
    this.emitAssignmentChanged(assignment);

    await this.auditService.record({
      tenantId,
      actor: { userId: signer.userId, fullName: signer.fullName },
      entityType: TRAINING_ASSIGNMENT_ENTITY_TYPE,
      entityId: assignment._id.toString(),
      action: AuditAction.TRAINING_COMPLETED,
      before: { status: TrainingAssignmentStatus.PENDING },
      after: { status: TrainingAssignmentStatus.COMPLETED, docNumber: assignment.docNumber, versionLabel: assignment.versionLabel },
    });

    const user = await this.userModel.findOne({ _id: signer.userId, tenantId });
    const tenant = await this.tenantModel.findById(tenantId);
    const [data] = await this.attachAssessmentSummaries(tenantId, [
      this.toAssignmentData(assignment, resolveTrainingGracePeriodDays(tenant), user?.fullName ?? signer.fullName),
    ]);
    return data;
  }

  // TRN-2: the server served this version's file to the user (Documents' event, awaited before
  // the download completes). If it is the version they are training on, that counts as opening
  // it: recorded and audited the first time per version; opening it again changes nothing. A
  // download by anyone else, or of another version, records nothing.
  async recordDocumentOpened(event: DocumentVersionFileOpenedEvent): Promise<void> {
    const assignment = await this.assignmentModel.findOne({
      tenantId: event.tenantId,
      userId: event.userId,
      documentId: event.documentId,
      status: TrainingAssignmentStatus.PENDING,
    });
    if (!assignment || assignment.versionId !== event.versionId || assignment.openedVersionId === assignment.versionId) {
      return;
    }
    const before = { openedAt: assignment.openedAt ?? null, openedVersionId: assignment.openedVersionId ?? null };
    assignment.openedAt = new Date(event.openedAt);
    assignment.openedVersionId = assignment.versionId;
    await assignment.save();
    await this.auditService.record({
      tenantId: event.tenantId,
      actor: { userId: event.userId, fullName: event.userFullName },
      entityType: TRAINING_ASSIGNMENT_ENTITY_TYPE,
      entityId: assignment._id.toString(),
      action: AuditAction.TRAINING_DOCUMENT_OPENED,
      before,
      after: {
        openedAt: assignment.openedAt,
        openedVersionId: assignment.openedVersionId,
        docNumber: assignment.docNumber,
        versionLabel: assignment.versionLabel,
      },
    });
  }

  async listForUser(tenantId: string, userId: string): Promise<TrainingAssignmentData[]> {
    const [assignments, tenant, user] = await Promise.all([
      this.assignmentModel.find({ tenantId, userId }).sort({ assignedAt: -1 }),
      this.tenantModel.findById(tenantId),
      this.userModel.findOne({ _id: userId, tenantId }),
    ]);
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Employee not found.', HttpStatus.NOT_FOUND);
    }
    const gracePeriodDays = resolveTrainingGracePeriodDays(tenant);
    const base = assignments.map((a) => this.toAssignmentData(a, gracePeriodDays, user.fullName));
    return this.attachAssessmentSummaries(tenantId, base);
  }

  // TRN-4 / PLT-3: the on-screen employee record — each assignment with its read-and-understood
  // signature, looked up in one tenant-scoped query (the same source the PDF prints).
  async employeeRecord(tenantId: string, userId: string): Promise<EmployeeTrainingRecordEntry[]> {
    const assignments = await this.listForUser(tenantId, userId);
    const signatures = await this.esignService.findForEntities(
      tenantId,
      TRAINING_ASSIGNMENT_ENTITY_TYPE,
      assignments.map((assignment) => assignment.id),
    );
    // findForEntities sorts oldest first, so the latest signature per assignment wins.
    const signatureByAssignment = new Map(signatures.map((signature) => [signature.entityId, signature]));
    return assignments.map((assignment) => ({ ...assignment, signature: signatureByAssignment.get(assignment.id) ?? null }));
  }

  // TRN-1: admin overview — role/department × document mapping (DOC-9), with live completion
  // counts. The mapping itself is edited on the document; this is read-only.
  async getMatrix(tenantId: string): Promise<TrainingMatrixEntryData[]> {
    const targets = await this.targetModel.find({ tenantId }).sort({ docNumber: 1 });
    const tenant = await this.tenantModel.findById(tenantId);
    const gracePeriodDays = resolveTrainingGracePeriodDays(tenant);
    const now = new Date();

    const results: TrainingMatrixEntryData[] = [];
    for (const target of targets) {
      // TRN-1/TRN-5: training closed as not required is no longer anyone's obligation.
      const assignments = await this.assignmentModel.find({
        tenantId,
        documentId: target.documentId,
        status: { $ne: TrainingAssignmentStatus.NOT_REQUIRED },
      });
      const totalCompleted = assignments.filter((a) => a.status === TrainingAssignmentStatus.COMPLETED).length;
      const totalOverdue = assignments.filter(
        (a) => a.status === TrainingAssignmentStatus.PENDING && this.isOverdue(a.assignedAt, gracePeriodDays, now),
      ).length;
      const assessmentStats = await this.trainingAssessmentService.getMatrixAssessmentStats(tenantId, target.documentId);
      results.push({
        documentId: target.documentId,
        docNumber: target.docNumber,
        title: target.title,
        distributionRoleIds: target.distributionRoleIds,
        distributionDepartmentIds: target.distributionDepartmentIds,
        hasEffectiveVersion: target.effectiveVersionId !== null,
        totalAssigned: assignments.length,
        totalCompleted,
        totalOverdue,
        totalAssessmentAttempts: assessmentStats.totalAssessmentAttempts,
        totalAssessmentFailedMaxAttempts: assessmentStats.totalAssessmentFailedMaxAttempts,
      });
    }
    return results;
  }

  // TRN-5: dashboard feed + the due-date scanner's data source.
  async listOverdue(tenantId: string, now: Date = new Date()): Promise<TrainingAssignmentData[]> {
    const [pending, tenant] = await Promise.all([
      this.assignmentModel.find({ tenantId, status: TrainingAssignmentStatus.PENDING }),
      this.tenantModel.findById(tenantId),
    ]);
    const gracePeriodDays = resolveTrainingGracePeriodDays(tenant);
    const overdue = pending.filter((a) => this.isOverdue(a.assignedAt, gracePeriodDays, now));
    if (overdue.length === 0) {
      return [];
    }

    const userIds = [...new Set(overdue.map((a) => a.userId))];
    const users = await this.userModel.find({ tenantId, _id: { $in: userIds } });
    const nameById = new Map(users.map((u) => [u._id.toString(), u.fullName]));

    const base = overdue
      .map((a) => this.toAssignmentData(a, gracePeriodDays, nameById.get(a.userId) ?? 'Unknown', now))
      .sort((a, b) => (a.dueDate! < b.dueDate! ? -1 : 1));
    return this.attachAssessmentSummaries(tenantId, base);
  }

  async generateEmployeeRecordPdf(tenantId: string, userId: string): Promise<Buffer> {
    const assignments = await this.listForUser(tenantId, userId);
    const user = await this.userModel.findOne({ _id: userId, tenantId });
    if (!user) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Employee not found.', HttpStatus.NOT_FOUND);
    }
    // TRN-7: "the first thing auditors ask for" (SPEC §7.2) means a complete record — classroom/
    // external trainings belong alongside document-based assignments, not just the latter.
    const [externalRecords, tenant, signatures] = await Promise.all([
      this.externalTrainingRecordModel.find({ tenantId, userId }).sort({ trainingDate: -1 }),
      this.tenantModel.findById(tenantId),
      // PLT-3 / SPEC.md §5.2: the read-and-understood signatures printed on the record.
      this.esignService.findForEntities(
        tenantId,
        TRAINING_ASSIGNMENT_ENTITY_TYPE,
        assignments.map((assignment) => assignment.id),
      ),
    ]);
    const html = employeeRecordHtml(
      user.fullName,
      assignments,
      externalRecords.map((r) => ({
        title: r.title,
        trainingProvider: r.trainingProvider,
        trainingDate: r.trainingDate.toISOString(),
      })),
      // Iron Rule 6: the record's dates are rendered in the tenant's timezone.
      resolveTenantTimezone(tenant),
      signatures,
    );
    return this.pdfRenderService.render(html, { preferCSSPageSize: true, ...REPORT_LETTERHEAD_PDF_OPTIONS });
  }

  // Retargets an open PENDING task in place (TRN-3 retraining) or creates a fresh one — never
  // duplicates. Also skips silently if this exact version was already completed (defends
  // against duplicate event delivery re-creating a redundant task).
  private async ensureAssignment(
    tenantId: string,
    userId: string,
    target: DocumentTrainingTargetDocument,
  ): Promise<void> {
    if (!target.effectiveVersionId) {
      return;
    }

    const user = await this.userModel.findOne({ _id: userId, tenantId, isActive: true });
    if (!user) {
      return; // Deactivated/removed since the triggering event fired.
    }

    const existingPending = await this.assignmentModel.findOne({
      tenantId,
      userId,
      documentId: target.documentId,
      status: TrainingAssignmentStatus.PENDING,
    });

    if (existingPending) {
      if (existingPending.versionId === target.effectiveVersionId) {
        return; // Already up to date.
      }
      const before = { versionId: existingPending.versionId, versionLabel: existingPending.versionLabel };
      existingPending.versionId = target.effectiveVersionId;
      existingPending.versionLabel = target.effectiveVersionLabel ?? existingPending.versionLabel;
      existingPending.assignedAt = new Date();
      await existingPending.save();
      this.emitAssignmentChanged(existingPending);
      await this.auditService.record({
        tenantId,
        actor: null, // system-generated (new Effective version, not a human action)
        entityType: TRAINING_ASSIGNMENT_ENTITY_TYPE,
        entityId: existingPending._id.toString(),
        action: AuditAction.TRAINING_ASSIGNED,
        before,
        after: { versionId: target.effectiveVersionId, versionLabel: target.effectiveVersionLabel },
        reason: 'Retraining required: a new Effective version was issued.',
      });
      return;
    }

    const alreadyCompletedThisVersion = await this.assignmentModel.findOne({
      tenantId,
      userId,
      documentId: target.documentId,
      versionId: target.effectiveVersionId,
      status: TrainingAssignmentStatus.COMPLETED,
    });
    if (alreadyCompletedThisVersion) {
      return;
    }

    let created: TrainingAssignmentDocument;
    try {
      created = await this.assignmentModel.create({
        tenantId,
        userId,
        documentId: target.documentId,
        docNumber: target.docNumber,
        documentTitle: target.title,
        versionId: target.effectiveVersionId,
        versionLabel: target.effectiveVersionLabel,
        status: TrainingAssignmentStatus.PENDING,
        source: TrainingAssignmentSource.DISTRIBUTION,
        assignedAt: new Date(),
      });
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        return; // A concurrent sync already created the pending row.
      }
      throw error;
    }

    await this.auditService.record({
      tenantId,
      actor: null,
      entityType: TRAINING_ASSIGNMENT_ENTITY_TYPE,
      entityId: created._id.toString(),
      action: AuditAction.TRAINING_ASSIGNED,
      before: null,
      after: { userId, docNumber: target.docNumber, versionLabel: target.effectiveVersionLabel },
    });
    this.emitAssignmentChanged(created);
  }

  // TRN-1/TRN-3/TRN-5: closes pending training nobody needs any more — kept on the record with the
  // reason (audited, system actor), never counted as overdue. Runs when a document's training
  // target changes, when an employee moves role or department, and once a day for every pending
  // assignment (which is how a deactivation is picked up). Returns how many it closed.
  async closeNoLongerRequired(tenantId: string, scope: { documentId?: string; userId?: string } = {}): Promise<number> {
    const pending = await this.assignmentModel.find({ tenantId, status: TrainingAssignmentStatus.PENDING, ...scope });
    if (pending.length === 0) return 0;
    const [targets, users] = await Promise.all([
      this.targetModel.find({ tenantId, documentId: { $in: [...new Set(pending.map((a) => a.documentId))] } }),
      this.userModel.find({ tenantId, _id: { $in: [...new Set(pending.map((a) => a.userId))] } }),
    ]);
    const targetByDocument = new Map(targets.map((t) => [t.documentId, t]));
    const userById = new Map(users.map((u) => [u._id.toString(), u]));

    let closed = 0;
    for (const assignment of pending) {
      const reason = noLongerRequiredReason(assignment, targetByDocument.get(assignment.documentId), userById.get(assignment.userId));
      if (!reason) continue;
      assertTrainingAssignmentStatusTransition(assignment.status, TrainingAssignmentStatus.NOT_REQUIRED);
      assignment.status = TrainingAssignmentStatus.NOT_REQUIRED;
      assignment.closedAt = new Date();
      assignment.closedReason = reason;
      await assignment.save();
      await this.auditService.record({
        tenantId,
        actor: null, // system: follows from a change elsewhere, not a person's decision here
        entityType: TRAINING_ASSIGNMENT_ENTITY_TYPE,
        entityId: assignment._id.toString(),
        action: AuditAction.TRAINING_NOT_REQUIRED,
        before: { status: TrainingAssignmentStatus.PENDING },
        after: { status: TrainingAssignmentStatus.NOT_REQUIRED, docNumber: assignment.docNumber, versionLabel: assignment.versionLabel },
        reason,
      });
      this.emitAssignmentChanged(assignment);
      closed += 1;
    }
    return closed;
  }

  private buildUserMatchQuery(
    tenantId: string,
    roleIds: string[],
    departmentIds: string[],
  ): Record<string, unknown> | null {
    const conditions: Record<string, unknown>[] = [];
    if (roleIds.length > 0) conditions.push({ roleId: { $in: roleIds } });
    if (departmentIds.length > 0) conditions.push({ departmentId: { $in: departmentIds } });
    if (conditions.length === 0) {
      return null;
    }
    return { tenantId, isActive: true, $or: conditions };
  }

  private computeDueDate(assignedAt: Date, gracePeriodDays: number): Date {
    return new Date(assignedAt.getTime() + gracePeriodDays * MILLIS_PER_DAY);
  }

  private isOverdue(assignedAt: Date, gracePeriodDays: number, now: Date): boolean {
    return this.computeDueDate(assignedAt, gracePeriodDays) <= now;
  }

  private toAssignmentData(
    doc: TrainingAssignmentDocument,
    gracePeriodDays: number,
    userFullName: string,
    now: Date = new Date(),
  ): TrainingAssignmentData {
    const isPending = doc.status === TrainingAssignmentStatus.PENDING;
    const dueDate = isPending ? this.computeDueDate(doc.assignedAt, gracePeriodDays) : null;
    return {
      id: doc._id.toString(),
      tenantId: doc.tenantId.toString(),
      userId: doc.userId,
      userFullName,
      documentId: doc.documentId,
      docNumber: doc.docNumber,
      documentTitle: doc.documentTitle,
      versionId: doc.versionId,
      versionLabel: doc.versionLabel,
      status: doc.status,
      assignedAt: doc.assignedAt.toISOString(),
      dueDate: dueDate ? dueDate.toISOString() : null,
      isOverdue: isPending && dueDate !== null && dueDate <= now,
      completedAt: doc.completedAt ? doc.completedAt.toISOString() : null,
      openedAt: doc.openedAt && doc.openedVersionId === doc.versionId ? doc.openedAt.toISOString() : null,
      closedAt: doc.closedAt ? doc.closedAt.toISOString() : null,
      closedReason: doc.closedReason ?? null,
      assessment: null,
    };
  }

  // TRN-6: batches the assessment-summary lookup across a whole list rather than one async call
  // per assignment inside a plain .map() (see TrainingAssessmentService.getAssignmentAssessmentSummaries).
  private async attachAssessmentSummaries(tenantId: string, base: TrainingAssignmentData[]): Promise<TrainingAssignmentData[]> {
    if (base.length === 0) {
      return base;
    }
    const summaries = await this.trainingAssessmentService.getAssignmentAssessmentSummaries(
      tenantId,
      base.map((a) => ({ id: a.id, versionId: a.versionId })),
    );
    return base.map((a) => ({ ...a, assessment: summaries.get(a.id) ?? null }));
  }
}

// TRN-1/TRN-3/TRN-5: why a pending assignment is no longer required, or null if it still is.
function noLongerRequiredReason(
  assignment: TrainingAssignmentDocument,
  target: DocumentTrainingTargetDocument | undefined,
  user: UserDocument | undefined,
): string | null {
  if (!user || !user.isActive) {
    return 'The employee was deactivated.';
  }
  if (target && !target.effectiveVersionId) {
    return 'The document is no longer Effective (made obsolete).';
  }
  // Only distribution-list training follows the list; CAPA retraining names its people.
  if (target && assignment.source === TrainingAssignmentSource.DISTRIBUTION) {
    const onList =
      target.distributionRoleIds.includes(user.roleId.toString()) ||
      (user.departmentId !== null && user.departmentId !== undefined && target.distributionDepartmentIds.includes(user.departmentId.toString()));
    if (!onList) {
      return "The employee's role and department are no longer on the document's distribution list.";
    }
  }
  return null;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: unknown }).code === MONGO_DUPLICATE_KEY
  );
}

function toAssignmentChangedEvent(assignment: TrainingAssignmentDocument): TrainingAssignmentChangedEvent {
  return {
    tenantId: assignment.tenantId.toString(),
    assignmentId: assignment._id.toString(),
    userId: assignment.userId,
    documentId: assignment.documentId,
    versionId: assignment.versionId,
    status: assignment.status,
    assignedAt: assignment.assignedAt.toISOString(),
    completedAt: assignment.completedAt ? assignment.completedAt.toISOString() : null,
  };
}
