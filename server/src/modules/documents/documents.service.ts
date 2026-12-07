import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { createHash } from 'node:crypto';
import { InjectModel } from '@nestjs/mongoose';
import {
  DOCUMENT_VERSION_CHANGED_EVENT,
  type DocumentVersionChangedEvent,
  AuditAction,
  DOCUMENT_TRAINING_TARGET_CHANGED_EVENT,
  DOCUMENT_VERSION_FILE_OPENED_EVENT,
  type DocumentVersionFileOpenedEvent,
  DEFAULT_TENANT_TIMEZONE,
  DocumentStatus,
  DocumentVersionState,
  ErrorCode,
  formatDateInZone,
  SignatureMeaning,
  assertDocumentVersionTransition,
  formatVersionLabel,
  type CreateDocumentRequest,
  type CreateDocumentVersionRequest,
  type DocumentData,
  type DocumentTrainingTargetChangedEvent,
  type DocumentVersionData,
  type ListDocumentsQuery,
  type UpdateDocumentDistributionRequest,
  type UpdateDocumentRequest,
} from '@pharmaqms/shared';
import { Model, Types } from 'mongoose';
import { AppException } from '../../common/exceptions/app.exception';
import type { SigningContext } from '../../common/decorators/current-signing-context.decorator';
import { FILE_STORAGE, type FileStorage, type StoredFile } from '../../common/storage/file-storage.interface';
import { AuditService } from '../../platform/audit/audit.service';
import { EsignService } from '../../platform/esign/esign.service';
import { NumberingService } from '../../platform/numbering/numbering.service';
import { Department, DepartmentDocument } from '../../platform/tenant/schemas/department.schema';
import { WorkflowService } from '../../platform/workflow/workflow.service';
import { ChangeRequestDirectoryService } from './change-request-directory.service';
import { DOCUMENT_ENTITY_TYPE, DOCUMENT_VERSION_ENTITY_TYPE } from './document-entity-types';
import { Tenant, TenantDocument } from '../../platform/tenant/schemas/tenant.schema';
import { resolveChangeControlDocTypes } from '../../platform/tenant/tenant-settings.util';
import { DocumentEntity, DocumentEntityDocument } from './schemas/document.schema';
import { DocumentVersion, DocumentVersionDocument } from './schemas/document-version.schema';

export { DOCUMENT_ENTITY_TYPE, DOCUMENT_VERSION_ENTITY_TYPE } from './document-entity-types';

export interface UploadedDocumentFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export interface DocumentActor {
  userId: string;
  fullName: string;
}

const ALLOWED_CONTENT_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // .docx
]);
const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;

// States in which a version is still moving toward Effective — while one exists, no new
// version may be drafted for the same document.
const IN_FLIGHT_STATES = [
  DocumentVersionState.DRAFT,
  DocumentVersionState.UNDER_REVIEW,
  DocumentVersionState.UNDER_APPROVAL,
  // Approved, waiting for its effective date.
  DocumentVersionState.APPROVED,
];

@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    @InjectModel(DocumentEntity.name) private readonly documentModel: Model<DocumentEntityDocument>,
    @InjectModel(DocumentVersion.name) private readonly versionModel: Model<DocumentVersionDocument>,
    @InjectModel(Department.name) private readonly departmentModel: Model<DepartmentDocument>,
    private readonly numberingService: NumberingService,
    private readonly auditService: AuditService,
    @Inject(FILE_STORAGE) private readonly fileStorage: FileStorage,
    private readonly workflowService: WorkflowService,
    private readonly esignService: EsignService,
    private readonly eventEmitter: EventEmitter2,
    private readonly changeRequestDirectory: ChangeRequestDirectoryService,
    @InjectModel(Tenant.name) private readonly tenantModel: Model<TenantDocument>,
  ) {}

  // DOC-1: create the document with metadata + its 1.0 draft version from the uploaded file.
  async createDocument(
    tenantId: string,
    actor: DocumentActor,
    dto: CreateDocumentRequest,
    file: UploadedDocumentFile,
  ): Promise<DocumentData> {
    this.assertValidFile(file);

    const department = await this.departmentModel.findOne({ _id: dto.departmentId, tenantId, isActive: true });
    if (!department) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Department not found.', HttpStatus.NOT_FOUND);
    }

    // PLT-5: numbering scheme per document type (e.g. entityType SOP, prefix SOP, department
    // token -> SOP-QA-001). The department code is always passed; schemes ignore it when not
    // configured to use it.
    const docNumber = await this.numberingService.generateNumber(
      tenantId,
      dto.docType.toUpperCase(),
      department.code,
    );

    const document = await this.documentModel.create({
      tenantId,
      docNumber,
      title: dto.title,
      docType: dto.docType,
      departmentId: dto.departmentId,
      reviewFrequencyMonths: dto.reviewFrequencyMonths,
      authorId: actor.userId,
    });

    await this.createVersionDocument(tenantId, actor, document, 1, 0, null, file, dto.title);

    return this.toDocumentData(tenantId, document);
  }

  async updateDocument(
    tenantId: string,
    documentId: string,
    dto: UpdateDocumentRequest,
  ): Promise<{ before: Record<string, unknown>; after: DocumentData }> {
    const document = await this.findDocumentOrThrow(tenantId, documentId);
    const before = { title: document.title, reviewFrequencyMonths: document.reviewFrequencyMonths };

    const retitled = dto.title !== undefined && dto.title !== document.title;
    if (retitled) {
      // DOC-1 (decision recorded 2026-12-06 with the developer): only a never-submitted first draft
      // has its title corrected in place; afterwards the title is part of approved content.
      const draft = await this.retitleableDraft(tenantId, document);
      draft.title = dto.title as string;
      await draft.save();
      document.title = dto.title as string;
    }
    if (dto.reviewFrequencyMonths !== undefined) document.reviewFrequencyMonths = dto.reviewFrequencyMonths;
    await document.save();
    if (retitled) {
      await this.emitRetitled(tenantId, document);
    }

    return { before, after: await this.toDocumentData(tenantId, document) };
  }

  // DOC-9: who must be trained on this document (TRN-1's mapping source). Broadcasts a full
  // snapshot so TRN can sync assignments without depending on the Documents module directly.
  async updateDistribution(
    tenantId: string,
    documentId: string,
    dto: UpdateDocumentDistributionRequest,
  ): Promise<{ before: Record<string, unknown>; after: DocumentData }> {
    const document = await this.findDocumentOrThrow(tenantId, documentId);
    const before = {
      distributionRoleIds: document.distributionRoleIds,
      distributionDepartmentIds: document.distributionDepartmentIds,
    };

    document.distributionRoleIds = dto.roleIds;
    document.distributionDepartmentIds = dto.departmentIds;
    await document.save();

    await this.emitTrainingTargetChanged(tenantId, document);

    return { before, after: await this.toDocumentData(tenantId, document) };
  }

  // DOC-2 (major/minor) + DOC-8 (mandatory change summary — also enforced by the zod schema;
  // re-checked here because the service is the last line of defense).
  async createVersion(
    tenantId: string,
    actor: DocumentActor,
    documentId: string,
    dto: CreateDocumentVersionRequest,
    file: UploadedDocumentFile,
  ): Promise<DocumentVersionData> {
    this.assertValidFile(file);
    if (!dto.changeSummary || dto.changeSummary.trim().length === 0) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'A change summary (what changed and why) is required on every new version.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const document = await this.findDocumentOrThrow(tenantId, documentId);
    // DOC-7: an obsolete document is never revised back into use.
    await this.assertDocumentNotObsolete(tenantId, document._id.toString());

    const inFlight = await this.versionModel.findOne({
      tenantId,
      documentId: document._id,
      state: { $in: IN_FLIGHT_STATES },
    });
    if (inFlight) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        await this.inFlightMessage(tenantId, inFlight, 'drafting another version'),
        HttpStatus.BAD_REQUEST,
      );
    }

    const latest = await this.latestVersionOrThrow(tenantId, document._id.toString());
    const [major, minor] =
      dto.bump === 'major' ? [latest.majorVersion + 1, 0] : [latest.majorVersion, latest.minorVersion + 1];

    const title = dto.title ?? document.title;
    const version = await this.createVersionDocument(tenantId, actor, document, major, minor, dto.changeSummary, file, title);
    // DOC-1: with nothing Effective, the document's title is its latest version's.
    const hasEffective = await this.versionModel.exists({ tenantId, documentId: document._id, state: DocumentVersionState.EFFECTIVE });
    if (!hasEffective && title !== document.title) {
      const previousTitle = document.title;
      document.title = title;
      await document.save();
      // Iron Rule 1: the document's own title changed — old -> new on its audit trail.
      await this.auditService.record({
        tenantId,
        actor: { userId: actor.userId, fullName: actor.fullName },
        entityType: DOCUMENT_ENTITY_TYPE,
        entityId: document._id.toString(),
        action: AuditAction.UPDATE,
        before: { title: previousTitle },
        after: { title },
        reason: `Version ${formatVersionLabel(major, minor)} was created with this title and nothing is Effective yet.`,
      });
      await this.emitRetitled(tenantId, document);
    }

    // DOC-2: recorded against the Document — its HistoryTab is the audit hub.
    await this.auditService.record({
      tenantId,
      actor: { userId: actor.userId, fullName: actor.fullName },
      entityType: DOCUMENT_ENTITY_TYPE,
      entityId: document._id.toString(),
      action: AuditAction.VERSION_CREATED,
      before: null,
      after: { version: formatVersionLabel(major, minor), title, fileName: file.originalname },
      reason: dto.changeSummary,
    });

    return toVersionData(version);
  }

  // The ONLY way a version's state changes (CLAUDE.md: explicit transition map; invalid throws).
  // Becoming EFFECTIVE enforces DOC-2's single-Effective invariant by auto-superseding the
  // prior Effective version — both status changes audited.
  async transitionVersion(
    tenantId: string,
    versionId: string,
    toState: DocumentVersionState,
    actor: DocumentActor | null,
    reason: string | null,
    // DOC-2: required when toState is APPROVED — when the version is to become Effective.
    options: { plannedEffectiveDate?: Date } = {},
  ): Promise<DocumentVersionData> {
    const version = await this.findVersionOrThrow(tenantId, versionId);
    const fromState = version.state;

    try {
      assertDocumentVersionTransition(fromState, toState);
    } catch (error) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        error instanceof Error ? error.message : 'Invalid document version transition.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (toState === DocumentVersionState.EFFECTIVE) {
      // DOC-2: only one Effective version per document.
      const previousEffective = await this.versionModel.findOne({
        tenantId,
        documentId: version.documentId,
        state: DocumentVersionState.EFFECTIVE,
      });
      if (previousEffective) {
        previousEffective.state = DocumentVersionState.SUPERSEDED;
        await previousEffective.save();
        await this.emitVersionChangedById(tenantId, previousEffective);
        await this.auditService.record({
          tenantId,
          actor,
          entityType: DOCUMENT_ENTITY_TYPE,
          entityId: version.documentId.toString(),
          action: AuditAction.STATUS_CHANGE,
          before: { version: formatVersionLabel(previousEffective.majorVersion, previousEffective.minorVersion), state: DocumentVersionState.EFFECTIVE },
          after: { version: formatVersionLabel(previousEffective.majorVersion, previousEffective.minorVersion), state: DocumentVersionState.SUPERSEDED },
          reason: `Superseded by version ${formatVersionLabel(version.majorVersion, version.minorVersion)}.`,
        });
      }
      // DOC-2: an Approved version is Effective from its planned date, whenever the release
      // actually runs (the audit event below records the server time it happened).
      version.effectiveDate = version.plannedEffectiveDate ?? new Date();
    }
    if (toState === DocumentVersionState.APPROVED) {
      if (!options.plannedEffectiveDate) {
        throw new AppException(ErrorCode.INTERNAL_ERROR, 'An approved version needs its effective date.', HttpStatus.INTERNAL_SERVER_ERROR);
      }
      version.plannedEffectiveDate = options.plannedEffectiveDate;
    }

    version.state = toState;
    await version.save();
    await this.emitVersionChangedById(tenantId, version);

    await this.auditService.record({
      tenantId,
      actor,
      entityType: DOCUMENT_ENTITY_TYPE,
      entityId: version.documentId.toString(),
      action: AuditAction.STATUS_CHANGE,
      before: { version: formatVersionLabel(version.majorVersion, version.minorVersion), state: fromState },
      after: {
        version: formatVersionLabel(version.majorVersion, version.minorVersion),
        state: toState,
        ...(toState === DocumentVersionState.APPROVED ? { plannedEffectiveDate: version.plannedEffectiveDate!.toISOString() } : {}),
      },
      reason,
    });

    if (toState === DocumentVersionState.EFFECTIVE) {
      const document = await this.documentModel.findOne({ _id: version.documentId, tenantId });
      if (document) {
        // DOC-1/DOC-2: the document's title is its Effective version's — a version that carries a
        // new title brings it into force (audited on the document).
        if (version.title && version.title !== document.title) {
          const previousTitle = document.title;
          document.title = version.title;
          await document.save();
          await this.auditService.record({
            tenantId,
            actor,
            entityType: DOCUMENT_ENTITY_TYPE,
            entityId: document._id.toString(),
            action: AuditAction.UPDATE,
            before: { title: previousTitle },
            after: { title: version.title },
            reason: `Version ${formatVersionLabel(version.majorVersion, version.minorVersion)} is now Effective with this title.`,
          });
          await this.emitRetitled(tenantId, document);
        }
        // TRN-3: a new Effective version retriggers retraining for every mapped user.
        await this.emitTrainingTargetChanged(tenantId, document);
      }
    }

    return toVersionData(version);
  }

  // DOC-3: submit a draft version into its PLT-4 approval workflow. The workflow instance is
  // the approval authority; DocumentVersionWorkflowBinding moves the version state with each
  // approve/reject step, inside that step's request.
  async submitVersion(
    tenantId: string,
    actor: DocumentActor & { roleId: string },
    versionId: string,
  ): Promise<DocumentVersionData> {
    const version = await this.findVersionOrThrow(tenantId, versionId);
    if (version.state !== DocumentVersionState.DRAFT) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `Only a draft version can be submitted (current state: ${version.state}).`,
        HttpStatus.BAD_REQUEST,
      );
    }
    // DOC-7: a draft left over on an obsolete document can never go for approval.
    await this.assertDocumentNotObsolete(tenantId, version.documentId.toString());

    await this.assertChangeControlSatisfied(tenantId, version);

    // Validates an active DocumentVersion template exists and moves the instance to step 0
    // (emits the step-changed event that notifies the first reviewers — PLT-6).
    const { after: instance } = await this.workflowService.submit(tenantId, DOCUMENT_VERSION_ENTITY_TYPE, versionId, actor);
    const submitted = await this.transitionVersion(tenantId, versionId, DocumentVersionState.UNDER_REVIEW, actor, null);
    // DOC-3: under a one-step template the first step is already the final (approval) step.
    if (instance.totalSteps === 1) {
      return this.transitionVersion(tenantId, versionId, DocumentVersionState.UNDER_APPROVAL, actor, null);
    }
    return submitted;
  }

  // DOC-3 (decision recorded 2026-12-07 with the developer): the version's author, or whoever
  // submitted it, takes it back from review or approval to Draft with a reason — e.g. to correct
  // it, or so the document can be obsoleted. Signatures already given stay on record; it goes
  // through every step again if resubmitted.
  async withdrawVersion(
    tenantId: string,
    actor: DocumentActor & { roleId: string },
    documentId: string,
    versionId: string,
    reason: string,
  ): Promise<DocumentVersionData> {
    const version = await this.findVersionOrThrow(tenantId, versionId);
    if (version.documentId.toString() !== documentId) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Document version not found.', HttpStatus.NOT_FOUND);
    }
    if (version.state !== DocumentVersionState.UNDER_REVIEW && version.state !== DocumentVersionState.UNDER_APPROVAL) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `Only a version under review or approval can be withdrawn (current state: ${version.state}).`,
        HttpStatus.BAD_REQUEST,
      );
    }
    const instance = await this.workflowService.findInstanceForEntity(tenantId, DOCUMENT_VERSION_ENTITY_TYPE, versionId);
    if (actor.userId !== version.createdByUserId && actor.userId !== instance?.submittedByUserId) {
      throw new AppException(
        ErrorCode.PERMISSION_DENIED,
        'Only the author of a version, or whoever submitted it, can withdraw it.',
        HttpStatus.FORBIDDEN,
      );
    }

    const { before, after } = await this.workflowService.withdraw(tenantId, DOCUMENT_VERSION_ENTITY_TYPE, versionId, actor, reason);
    // PLT-2: the workflow step change, on the version (as workflow actions are)...
    await this.auditService.record({
      tenantId,
      actor: { userId: actor.userId, fullName: actor.fullName },
      entityType: DOCUMENT_VERSION_ENTITY_TYPE,
      entityId: versionId,
      action: AuditAction.WORKFLOW_WITHDRAWN,
      before,
      after: { status: after.status, currentStepIndex: after.currentStepIndex },
      reason,
    });
    // ...and the version's state change, on the document (its HistoryTab).
    return this.transitionVersion(tenantId, versionId, DocumentVersionState.DRAFT, actor, `Withdrawn: ${reason}`);
  }

  // DOC-7: e-signed obsolescence — the caller re-authenticated via PLT-3 (SignatureGuard);
  // the effective version becomes Obsolete (retained, auditable, excluded from default search).
  async obsoleteDocument(
    tenantId: string,
    signer: SigningContext,
    documentId: string,
    reason: string,
  ): Promise<DocumentData> {
    const document = await this.findDocumentOrThrow(tenantId, documentId);
    const effective = await this.versionModel.findOne({
      tenantId,
      documentId: document._id,
      state: DocumentVersionState.EFFECTIVE,
    });
    if (!effective) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Only a document with an Effective version can be obsoleted.',
        HttpStatus.BAD_REQUEST,
      );
    }
    // DOC-7: obsolescence is final, so no newer version may still be on its way to Effective —
    // it would bring the document back into use. Checked before anything is signed.
    const inFlight = await this.versionModel.findOne({
      tenantId,
      documentId: document._id,
      state: { $in: IN_FLIGHT_STATES },
    });
    if (inFlight) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        await this.inFlightMessage(tenantId, inFlight, 'obsoleting this document'),
        HttpStatus.BAD_REQUEST,
      );
    }

    // PLT-3 / Iron Rule 4: the signature covers the content of the version being obsoleted.
    await this.esignService.createSignature({
      tenantId,
      userId: signer.userId,
      userFullName: signer.fullName,
      meaning: SignatureMeaning.QA_DISPOSITION,
      entityType: DOCUMENT_ENTITY_TYPE,
      entityId: document._id.toString(),
      entitySnapshot: {
        action: 'obsolete',
        version: versionSignatureSnapshot(document, effective, await this.verifiedFileSha256(effective)),
      },
      reason,
    });

    await this.transitionVersion(
      tenantId,
      effective._id.toString(),
      DocumentVersionState.OBSOLETE,
      { userId: signer.userId, fullName: signer.fullName },
      reason,
    );
    // TRN-1/TRN-3: nothing is Effective any more — Training stops assigning it to new role holders.
    await this.emitTrainingTargetChanged(tenantId, document);

    return this.toDocumentData(tenantId, document);
  }

  // DOC-6 "reaffirm" outcome: content unchanged — a new e-signed minor version (cloned from the
  // effective one, sharing its immutable file) becomes Effective, and the review clock resets.
  // This is a creation, not a transition, so it does not pass through the draft pipeline —
  // deliberate: reaffirmation is exactly the "nothing changed" attestation.
  async reaffirmDocument(
    tenantId: string,
    signer: SigningContext,
    documentId: string,
    note: string,
  ): Promise<DocumentData> {
    const document = await this.findDocumentOrThrow(tenantId, documentId);
    const effective = await this.versionModel.findOne({
      tenantId,
      documentId: document._id,
      state: DocumentVersionState.EFFECTIVE,
    });
    if (!effective) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Only a document with an Effective version can be reaffirmed.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const inFlight = await this.versionModel.findOne({
      tenantId,
      documentId: document._id,
      state: { $in: IN_FLIGHT_STATES },
    });
    if (inFlight) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'A revision is already in progress — resolve it instead of reaffirming.',
        HttpStatus.BAD_REQUEST,
      );
    }

    // Minor bump on the latest version numbers keeps the unique version index safe even when
    // cancelled versions carry higher numbers than the effective one.
    const latest = await this.latestVersionOrThrow(tenantId, document._id.toString());
    const newMajor = latest.majorVersion;
    const newMinor = latest.minorVersion + 1;

    // PLT-3 / Iron Rule 4: the reviewer attests to the content of the version being reaffirmed.
    const fileSha256 = await this.verifiedFileSha256(effective);
    await this.esignService.createSignature({
      tenantId,
      userId: signer.userId,
      userFullName: signer.fullName,
      meaning: SignatureMeaning.REVIEWED_BY,
      entityType: DOCUMENT_ENTITY_TYPE,
      entityId: document._id.toString(),
      entitySnapshot: {
        action: 'periodic-review-reaffirm',
        reaffirmedVersion: versionSignatureSnapshot(document, effective, fileSha256),
        newVersion: formatVersionLabel(newMajor, newMinor),
      },
      reason: note,
    });

    const reaffirmed = await this.versionModel.create({
      tenantId,
      documentId: document._id,
      majorVersion: newMajor,
      minorVersion: newMinor,
      state: DocumentVersionState.EFFECTIVE,
      changeSummary: `Periodic review — reaffirmed with no content change. ${note}`,
      title: effective.title ?? document.title,
      // The file is immutable and unchanged — the new version row shares the same object key.
      fileKey: effective.fileKey,
      fileName: effective.fileName,
      fileContentType: effective.fileContentType,
      fileSize: effective.fileSize,
      fileSha256,
      effectiveDate: new Date(),
      createdByUserId: signer.userId,
    });

    effective.state = DocumentVersionState.SUPERSEDED;
    await effective.save();
    this.emitVersionChanged(tenantId, document, effective);
    this.emitVersionChanged(tenantId, document, reaffirmed);

    document.lastReviewedAt = new Date();
    await document.save();

    await this.auditService.record({
      tenantId,
      actor: { userId: signer.userId, fullName: signer.fullName },
      entityType: DOCUMENT_ENTITY_TYPE,
      entityId: document._id.toString(),
      action: AuditAction.STATUS_CHANGE,
      before: { version: formatVersionLabel(effective.majorVersion, effective.minorVersion), state: DocumentVersionState.EFFECTIVE },
      after: { version: formatVersionLabel(reaffirmed.majorVersion, reaffirmed.minorVersion), state: DocumentVersionState.EFFECTIVE },
      reason: `Periodic review reaffirmed: ${note}`,
    });

    // TRN-3: reaffirmation also produces a new Effective version — same retraining trigger.
    await this.emitTrainingTargetChanged(tenantId, document);

    return this.toDocumentData(tenantId, document);
  }

  // DOC-6: documents whose periodic review is due within `withinDays` (or overdue) — feeds the
  // QA dashboard widget and the due-date scanner.
  async listReviewDue(tenantId: string, withinDays = 30, now: Date = new Date()): Promise<DocumentData[]> {
    const documents = await this.documentModel.find({ tenantId });
    const horizon = new Date(now.getTime() + withinDays * 24 * 60 * 60 * 1000);
    const results: DocumentData[] = [];
    for (const document of documents) {
      const data = await this.toDocumentData(tenantId, document).catch(() => null);
      if (!data || !data.nextReviewDate || data.status === DocumentStatus.OBSOLETE) {
        continue;
      }
      if (new Date(data.nextReviewDate) <= horizon) {
        results.push(data);
      }
    }
    return results.sort((a, b) => (a.nextReviewDate! < b.nextReviewDate! ? -1 : 1));
  }

  // Iron Rule 3: never-submitted drafts are cancelled, not deleted.
  async cancelDraft(
    tenantId: string,
    versionId: string,
    actor: DocumentActor,
    reason: string | null,
  ): Promise<DocumentVersionData> {
    return this.transitionVersion(tenantId, versionId, DocumentVersionState.CANCELLED, actor, reason);
  }

  async listDocuments(
    tenantId: string,
    query: ListDocumentsQuery,
  ): Promise<{ items: DocumentData[]; total: number }> {
    const filter: Record<string, unknown> = { tenantId };
    if (query.docType) {
      filter.docType = query.docType;
    }
    if (query.search) {
      filter.$or = [
        { title: { $regex: escapeRegex(query.search), $options: 'i' } },
        { docNumber: { $regex: escapeRegex(query.search), $options: 'i' } },
      ];
    }

    const docs = await this.documentModel.find(filter).sort({ docNumber: 1 });
    let items = await Promise.all(docs.map((doc) => this.toDocumentData(tenantId, doc)));
    // DOC-7: obsolete documents are excluded from user-facing lists/search unless asked for.
    if (!query.includeObsolete) {
      items = items.filter((item) => item.status !== DocumentStatus.OBSOLETE);
    }

    const total = items.length;
    const start = (query.page - 1) * query.limit;
    return { items: items.slice(start, start + query.limit), total };
  }

  async getDocument(tenantId: string, documentId: string): Promise<DocumentData> {
    const document = await this.findDocumentOrThrow(tenantId, documentId);
    return this.toDocumentData(tenantId, document);
  }

  async listVersions(tenantId: string, documentId: string): Promise<DocumentVersionData[]> {
    await this.findDocumentOrThrow(tenantId, documentId);
    const versions = await this.versionModel
      .find({ tenantId, documentId })
      .sort({ majorVersion: -1, minorVersion: -1 });
    return versions.map(toVersionData);
  }

  // DOC-3: one version by its own id — approval tasks know only the version, so the approval page
  // uses its documentId to open the document under review.
  async getVersion(tenantId: string, versionId: string): Promise<DocumentVersionData> {
    return toVersionData(await this.findVersionOrThrow(tenantId, versionId));
  }

  async getVersionWorkflow(tenantId: string, versionId: string) {
    await this.findVersionOrThrow(tenantId, versionId);
    return this.workflowService.findInstanceForEntity(tenantId, DOCUMENT_VERSION_ENTITY_TYPE, versionId);
  }

  // Why a newer version blocks an action: a draft or a version in approval can be finished or
  // cancelled; an Approved one only waits for its effective date.
  private async inFlightMessage(tenantId: string, inFlight: DocumentVersionDocument, blockedAction: string): Promise<string> {
    const label = formatVersionLabel(inFlight.majorVersion, inFlight.minorVersion);
    if (inFlight.state === DocumentVersionState.APPROVED) {
      const day = formatDateInZone(inFlight.plannedEffectiveDate, await this.tenantTimeZone(tenantId));
      return `Version ${label} is approved and becomes Effective on ${day} — wait until then before ${blockedAction}.`;
    }
    return `Version ${label} is still ${inFlight.state.replace(/_/g, ' ')} — finish or cancel it before ${blockedAction}.`;
  }

  // Iron Rule 6: the tenant's plant timezone (PLT-8 setting).
  async tenantTimeZone(tenantId: string): Promise<string> {
    const tenant = await this.tenantModel.findById(tenantId, { settings: 1 }).lean();
    return tenant?.settings?.timezone ?? DEFAULT_TENANT_TIMEZONE;
  }

  // DOC-2: every Approved version whose effective date has arrived becomes Effective — through
  // transitionVersion, so the prior Effective version is superseded, both moves are audited (by the
  // system, no human actor) and retraining is triggered (TRN-3). Run every few minutes by the
  // PLT-6 scheduled-task job; tenant by tenant, every query scoped to its tenant (Iron Rule 5).
  async releaseDueVersions(now: Date = new Date()): Promise<number> {
    let released = 0;
    for (const tenant of await this.tenantModel.find({ isActive: true }, { settings: 1 }).lean()) {
      const tenantId = tenant._id.toString();
      const due = await this.versionModel
        .find({ tenantId, state: DocumentVersionState.APPROVED, plannedEffectiveDate: { $lte: now } })
        .sort({ plannedEffectiveDate: 1 });
      for (const version of due) {
        const day = formatDateInZone(version.plannedEffectiveDate, tenant.settings?.timezone ?? DEFAULT_TENANT_TIMEZONE);
        try {
          await this.transitionVersion(tenantId, version._id.toString(), DocumentVersionState.EFFECTIVE, null, `Effective date ${day} reached.`);
          released += 1;
        } catch (error) {
          this.logger.error(
            `Could not make document version ${version._id.toString()} Effective on its date ${day}`,
            error instanceof Error ? error.stack : String(error),
          );
        }
      }
    }
    return released;
  }

  // DOC-1: the draft whose title may be corrected in place — the document's only live version, a
  // first draft never submitted for approval (no workflow instance). Anything else is refused.
  private async retitleableDraft(tenantId: string, document: DocumentEntityDocument): Promise<DocumentVersionDocument> {
    const versions = await this.versionModel.find({ tenantId, documentId: document._id }).sort({ majorVersion: -1, minorVersion: -1 });
    const latest = versions[0];
    const onlyDrafts = versions.every((v) => v.state === DocumentVersionState.DRAFT || v.state === DocumentVersionState.CANCELLED);
    const neverSubmitted =
      latest?.state === DocumentVersionState.DRAFT &&
      (await this.workflowService.findInstanceForEntity(tenantId, DOCUMENT_VERSION_ENTITY_TYPE, latest._id.toString())) === null;
    if (!latest || !onlyDrafts || !neverSubmitted) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `The title of ${document.docNumber} is part of its approved content — change it in a new version.`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return latest;
  }

  // Modules that mirror document versions (Quality) carry the document's title: republish them all.
  private async emitRetitled(tenantId: string, document: DocumentEntityDocument): Promise<void> {
    for (const version of await this.versionModel.find({ tenantId, documentId: document._id })) {
      this.emitVersionChanged(tenantId, document, version);
    }
  }

  // DOC-7: once any version of a document has been obsoleted the document is out of use for good
  // (the UI says it cannot be reactivated) — no new version, submission or final approval.
  async assertDocumentNotObsolete(tenantId: string, documentId: string): Promise<void> {
    const obsoleted = await this.versionModel.exists({ tenantId, documentId, state: DocumentVersionState.OBSOLETE });
    if (obsoleted) {
      const document = await this.findDocumentOrThrow(tenantId, documentId);
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `${document.docNumber} is obsolete — it cannot be revised or approved again.`,
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  // PLT-3 / Iron Rule 4: what an approval signature on this version attests to, built on the server
  // from the stored record (never from what a browser sends): the document's identity and title,
  // the version, its change summary and change request, and the SHA-256 of the file as stored now.
  async buildVersionSignatureSnapshot(tenantId: string, versionId: string): Promise<Record<string, unknown>> {
    const version = await this.findVersionOrThrow(tenantId, versionId);
    const document = await this.findDocumentOrThrow(tenantId, version.documentId.toString());
    return versionSignatureSnapshot(document, version, await this.verifiedFileSha256(version));
  }

  async getVersionFile(
    tenantId: string,
    versionId: string,
    viewer?: { userId: string; fullName: string },
  ): Promise<StoredFile & { fileName: string }> {
    const version = await this.findVersionOrThrow(tenantId, versionId);
    const stored = await this.fileStorage.get(version.fileKey);
    if (viewer) {
      // TRN-2: tell Training the file was served to this user (awaited, so their opening is
      // recorded before the download completes). Training only reads its own data from this.
      const event: DocumentVersionFileOpenedEvent = {
        tenantId,
        documentId: version.documentId.toString(),
        versionId: version._id.toString(),
        userId: viewer.userId,
        userFullName: viewer.fullName,
        openedAt: new Date().toISOString(),
      };
      await this.eventEmitter.emitAsync(DOCUMENT_VERSION_FILE_OPENED_EVENT, event);
    }
    return { ...stored, fileName: version.fileName };
  }

  // A version by id within the tenant, or null (also for an id that is not a valid ObjectId).
  async findVersion(tenantId: string, versionId: string): Promise<DocumentVersionDocument | null> {
    if (!Types.ObjectId.isValid(versionId)) return null;
    return this.versionModel.findOne({ _id: versionId, tenantId });
  }

  async findVersionOrThrow(tenantId: string, versionId: string): Promise<DocumentVersionDocument> {
    const version = await this.versionModel.findOne({ _id: versionId, tenantId });
    if (!version) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Document version not found.', HttpStatus.NOT_FOUND);
    }
    return version;
  }

  async findDocumentOrThrow(tenantId: string, documentId: string): Promise<DocumentEntityDocument> {
    const document = await this.documentModel.findOne({ _id: documentId, tenantId });
    if (!document) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Document not found.', HttpStatus.NOT_FOUND);
    }
    return document;
  }

  async toDocumentData(tenantId: string, document: DocumentEntityDocument): Promise<DocumentData> {
    const versions = await this.versionModel
      .find({ tenantId, documentId: document._id })
      .sort({ majorVersion: -1, minorVersion: -1 });
    if (versions.length === 0) {
      throw new AppException(ErrorCode.INTERNAL_ERROR, 'Document has no versions.', HttpStatus.INTERNAL_SERVER_ERROR);
    }

    const effective = versions.find((v) => v.state === DocumentVersionState.EFFECTIVE) ?? null;
    const latest = versions[0];
    const status = deriveDocumentStatus(versions);

    // DOC-6: next review due = (last reaffirmation or effective date) + review frequency.
    let nextReviewDate: Date | null = null;
    const reviewAnchor = document.lastReviewedAt ?? effective?.effectiveDate ?? null;
    if (reviewAnchor && effective) {
      nextReviewDate = new Date(reviewAnchor);
      nextReviewDate.setUTCMonth(nextReviewDate.getUTCMonth() + document.reviewFrequencyMonths);
    }

    return {
      id: document._id.toString(),
      tenantId: document.tenantId.toString(),
      docNumber: document.docNumber,
      title: document.title,
      docType: document.docType,
      departmentId: document.departmentId.toString(),
      reviewFrequencyMonths: document.reviewFrequencyMonths,
      authorId: document.authorId,
      distributionRoleIds: document.distributionRoleIds,
      distributionDepartmentIds: document.distributionDepartmentIds,
      status,
      effectiveVersion: effective ? toVersionData(effective) : null,
      latestVersion: toVersionData(latest),
      nextReviewDate: nextReviewDate ? nextReviewDate.toISOString() : null,
      createdAt: (document as unknown as { createdAt: Date }).createdAt.toISOString(),
    };
  }

  private async createVersionDocument(
    tenantId: string,
    actor: DocumentActor,
    document: DocumentEntityDocument,
    majorVersion: number,
    minorVersion: number,
    changeSummary: string | null,
    file: UploadedDocumentFile,
    title: string,
  ): Promise<DocumentVersionDocument> {
    const version = new this.versionModel({
      tenantId,
      documentId: document._id,
      majorVersion,
      minorVersion,
      state: DocumentVersionState.DRAFT,
      title,
      changeSummary,
      fileKey: '',
      fileName: file.originalname,
      fileContentType: file.mimetype,
      fileSize: file.size,
      fileSha256: sha256Hex(file.buffer),
      createdByUserId: actor.userId,
    });
    // Key includes the version id so it is unique and immutable per version (CLAUDE.md).
    version.fileKey = `documents/${tenantId}/${version._id.toString()}/${file.originalname}`;
    await this.fileStorage.put(version.fileKey, file.buffer, file.mimetype);
    await version.save();
    this.emitVersionChanged(tenantId, document, version);
    return version;
  }

  // CHG-6: a draft version references (or stops referencing) a change request. Only an approved
  // change request (approved / being implemented) can be referenced. Audited on the document.
  async linkChangeRequest(
    tenantId: string,
    documentId: string,
    versionId: string,
    changeRequestId: string | null,
    actor: DocumentActor,
  ): Promise<DocumentVersionData> {
    const version = await this.findVersionOrThrow(tenantId, versionId);
    if (version.documentId.toString() !== documentId) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Document version not found.', HttpStatus.NOT_FOUND);
    }
    if (version.state !== DocumentVersionState.DRAFT) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Only a draft version can change its change request.', HttpStatus.BAD_REQUEST);
    }
    let changeNumber: string | null = null;
    if (changeRequestId) {
      const changeRequest = await this.changeRequestDirectory.find(tenantId, changeRequestId);
      if (!changeRequest) {
        throw new AppException(ErrorCode.VALIDATION_ERROR, 'Change request not found.', HttpStatus.BAD_REQUEST);
      }
      if (!this.changeRequestDirectory.isLinkable(changeRequest)) {
        throw new AppException(
          ErrorCode.VALIDATION_ERROR,
          `${changeRequest.changeNumber} is not approved — a revision can only reference an approved change request.`,
          HttpStatus.BAD_REQUEST,
        );
      }
      changeNumber = changeRequest.changeNumber;
    }
    const before = { version: formatVersionLabel(version.majorVersion, version.minorVersion), changeRequest: version.changeRequestNumber };
    version.changeRequestId = changeRequestId;
    version.changeRequestNumber = changeNumber;
    await version.save();
    await this.auditService.record({
      tenantId,
      actor,
      entityType: DOCUMENT_ENTITY_TYPE,
      entityId: documentId,
      action: AuditAction.DOCUMENT_CHANGE_REQUEST_LINKED,
      before,
      after: { version: before.version, changeRequest: changeNumber },
    });
    await this.emitVersionChangedById(tenantId, version);
    return toVersionData(version);
  }

  // CHG-6: for the document types a tenant designates, a new version cannot go for approval until
  // it references a change request that is (still) approved.
  private async assertChangeControlSatisfied(tenantId: string, version: DocumentVersionDocument): Promise<void> {
    const document = await this.documentModel.findOne({ _id: version.documentId, tenantId });
    if (!document) return;
    const designated = resolveChangeControlDocTypes(await this.tenantModel.findById(tenantId));
    if (!designated.includes(document.docType)) return;
    const changeRequest = version.changeRequestId ? await this.changeRequestDirectory.find(tenantId, version.changeRequestId) : null;
    if (!this.changeRequestDirectory.isLinkable(changeRequest)) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        `${document.docType.toUpperCase()} revisions are under change control: link this version to an approved change request before submitting it.`,
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  // DEV-1 / CHG-1 / CHG-5 / CHG-6: publish a version's identity and state for modules that keep a
  // local mirror (Quality). Called at every point a version is created or changes state.
  private emitVersionChanged(tenantId: string, document: DocumentEntityDocument, version: DocumentVersionDocument): void {
    this.eventEmitter.emit(DOCUMENT_VERSION_CHANGED_EVENT, toVersionChangedEvent(tenantId, document, version));
  }

  private async emitVersionChangedById(tenantId: string, version: DocumentVersionDocument): Promise<void> {
    const document = await this.documentModel.findOne({ _id: version.documentId, tenantId });
    if (document) this.emitVersionChanged(tenantId, document, version);
  }

  // Backfill (scripts/migrate-phase2.ts): the event for every existing version of a tenant, so a
  // newly deployed mirror starts complete.
  async buildVersionEvents(tenantId: string): Promise<DocumentVersionChangedEvent[]> {
    const [documents, versions] = await Promise.all([this.documentModel.find({ tenantId }), this.versionModel.find({ tenantId })]);
    const documentById = new Map(documents.map((document) => [document._id.toString(), document]));
    return versions
      .filter((version) => documentById.has(version.documentId.toString()))
      .map((version) => toVersionChangedEvent(tenantId, documentById.get(version.documentId.toString()) as DocumentEntityDocument, version));
  }

  private latestVersionOrThrow(tenantId: string, documentId: string): Promise<DocumentVersionDocument> {
    return this.versionModel
      .findOne({ tenantId, documentId })
      .sort({ majorVersion: -1, minorVersion: -1 })
      .orFail(
        () => new AppException(ErrorCode.INTERNAL_ERROR, 'Document has no versions.', HttpStatus.INTERNAL_SERVER_ERROR),
      );
  }

  // DOC-9/TRN-3: the one place that builds and emits the training-target snapshot, called
  // whenever the distribution list changes, a version becomes Effective, or the document is
  // obsoleted (nothing Effective any more, so nobody new is assigned).
  private async emitTrainingTargetChanged(tenantId: string, document: DocumentEntityDocument): Promise<void> {
    this.eventEmitter.emit(DOCUMENT_TRAINING_TARGET_CHANGED_EVENT, await this.buildTrainingTargetEvent(tenantId, document));
  }

  // PLT-6 repair (daily scheduled task): Training and Quality keep local copies of documents' data,
  // fed by events that are not retried when a handler fails. Re-sending the current state of every
  // document and version — one at a time, waiting for each — puts any lost update right: Quality
  // only upserts, and Training re-checks every mapped user without duplicating assignments.
  async republishForMirrors(tenantId: string): Promise<{ documents: number; versions: number }> {
    const documents = await this.documentModel.find({ tenantId });
    for (const document of documents) {
      await this.eventEmitter.emitAsync(DOCUMENT_TRAINING_TARGET_CHANGED_EVENT, await this.buildTrainingTargetEvent(tenantId, document));
    }
    const versionEvents = await this.buildVersionEvents(tenantId);
    for (const event of versionEvents) {
      await this.eventEmitter.emitAsync(DOCUMENT_VERSION_CHANGED_EVENT, event);
    }
    return { documents: documents.length, versions: versionEvents.length };
  }

  private async buildTrainingTargetEvent(tenantId: string, document: DocumentEntityDocument): Promise<DocumentTrainingTargetChangedEvent> {
    const effective = await this.versionModel.findOne({
      tenantId,
      documentId: document._id,
      state: DocumentVersionState.EFFECTIVE,
    });
    return {
      tenantId,
      documentId: document._id.toString(),
      docNumber: document.docNumber,
      title: document.title,
      effectiveVersionId: effective ? effective._id.toString() : null,
      effectiveVersionLabel: effective ? formatVersionLabel(effective.majorVersion, effective.minorVersion) : null,
      effectiveVersionFileSha256: effective?.fileSha256 ?? null,
      distributionRoleIds: document.distributionRoleIds,
      distributionDepartmentIds: document.distributionDepartmentIds,
    };
  }

  // PLT-3 / Iron Rule 4: the SHA-256 of the version's file as stored now. Refuses (nothing gets
  // signed) when it differs from the hash recorded at upload, i.e. the stored file was altered.
  private async verifiedFileSha256(version: DocumentVersionDocument): Promise<string> {
    const stored = await this.fileStorage.get(version.fileKey);
    const digest = sha256Hex(stored.buffer);
    if (version.fileSha256 && version.fileSha256 !== digest) {
      this.logger.error(
        `Integrity check failed: stored file ${version.fileKey} of document version ${version._id.toString()} hashes to ${digest}, uploaded as ${version.fileSha256}.`,
      );
      throw new AppException(
        ErrorCode.INTERNAL_ERROR,
        `The stored file of version ${formatVersionLabel(version.majorVersion, version.minorVersion)} no longer matches the file that was uploaded, so it cannot be signed. Contact your system administrator.`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return digest;
  }

  private assertValidFile(file: UploadedDocumentFile | undefined): asserts file is UploadedDocumentFile {
    if (!file) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'A document file (PDF/DOCX) is required.', HttpStatus.BAD_REQUEST);
    }
    if (!ALLOWED_CONTENT_TYPES.has(file.mimetype)) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'Only PDF and DOCX files are accepted.', HttpStatus.BAD_REQUEST);
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 'File exceeds the 20 MB limit.', HttpStatus.BAD_REQUEST);
    }
  }
}

// SPEC §7.1 lifecycle at document level, derived from the version states.
function deriveDocumentStatus(versions: DocumentVersionDocument[]): DocumentStatus {
  const effective = versions.find((v) => v.state === DocumentVersionState.EFFECTIVE);
  const inFlight = versions.find((v) => IN_FLIGHT_STATES.includes(v.state));

  if (effective && inFlight) return DocumentStatus.UNDER_REVISION;
  if (effective) return DocumentStatus.EFFECTIVE;
  if (inFlight) {
    if (inFlight.state === DocumentVersionState.UNDER_REVIEW) return DocumentStatus.UNDER_REVIEW;
    if (inFlight.state === DocumentVersionState.UNDER_APPROVAL) return DocumentStatus.UNDER_APPROVAL;
    if (inFlight.state === DocumentVersionState.APPROVED) return DocumentStatus.APPROVED;
    return DocumentStatus.DRAFT;
  }
  // No effective, nothing in flight: obsolete if any version was obsoleted, else draft-ish
  // (everything cancelled/superseded — treat a fully-superseded-with-no-effective doc as
  // obsolete for list purposes; it can no longer serve any controlled purpose).
  if (versions.some((v) => v.state === DocumentVersionState.OBSOLETE)) return DocumentStatus.OBSOLETE;
  // DOC-2: every version cancelled — nothing is a draft any more; a new version may be drafted.
  if (versions.every((v) => v.state === DocumentVersionState.CANCELLED)) return DocumentStatus.CANCELLED;
  return DocumentStatus.DRAFT;
}

function toVersionData(version: DocumentVersionDocument): DocumentVersionData {
  return {
    id: version._id.toString(),
    tenantId: version.tenantId.toString(),
    documentId: version.documentId.toString(),
    majorVersion: version.majorVersion,
    minorVersion: version.minorVersion,
    versionLabel: formatVersionLabel(version.majorVersion, version.minorVersion),
    state: version.state,
    title: version.title ?? null,
    changeSummary: version.changeSummary,
    fileName: version.fileName,
    fileContentType: version.fileContentType,
    fileSize: version.fileSize,
    effectiveDate: version.effectiveDate ? version.effectiveDate.toISOString() : null,
    plannedEffectiveDate: version.plannedEffectiveDate ? version.plannedEffectiveDate.toISOString() : null,
    createdByUserId: version.createdByUserId,
    createdAt: (version as unknown as { createdAt: Date }).createdAt.toISOString(),
    changeRequestId: version.changeRequestId ?? null,
    changeRequestNumber: version.changeRequestNumber ?? null,
  };
}

function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

// PLT-3 / Iron Rule 4: the signed content of one version (see buildVersionSignatureSnapshot).
function versionSignatureSnapshot(
  document: DocumentEntityDocument,
  version: DocumentVersionDocument,
  fileSha256: string,
): Record<string, unknown> {
  return {
    documentId: document._id.toString(),
    docNumber: document.docNumber,
    title: version.title ?? document.title,
    docType: document.docType,
    versionId: version._id.toString(),
    version: formatVersionLabel(version.majorVersion, version.minorVersion),
    changeSummary: version.changeSummary,
    changeRequestNumber: version.changeRequestNumber ?? null,
    file: {
      name: version.fileName,
      contentType: version.fileContentType,
      size: version.fileSize,
      sha256: fileSha256,
    },
  };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toVersionChangedEvent(tenantId: string, document: DocumentEntityDocument, version: DocumentVersionDocument): DocumentVersionChangedEvent {
  return {
    tenantId,
    documentId: document._id.toString(),
    docNumber: document.docNumber,
    title: document.title,
    docType: document.docType,
    versionId: version._id.toString(),
    versionLabel: formatVersionLabel(version.majorVersion, version.minorVersion),
    state: version.state,
    changeRequestId: version.changeRequestId ?? null,
    effectiveDate: version.effectiveDate ? version.effectiveDate.toISOString() : null,
    createdAt: ((version as unknown as { createdAt?: Date }).createdAt ?? new Date()).toISOString(),
  };
}
