import { EventEmitter2 } from '@nestjs/event-emitter';
import { createHash } from 'node:crypto';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AuditAction,
  DOCUMENT_TRAINING_TARGET_CHANGED_EVENT,
  DOCUMENT_VERSION_CHANGED_EVENT,
  DocumentStatus,
  DocumentType,
  DocumentVersionState,
  type DocumentVersionChangedEvent,
} from '@pharmaqms/shared';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Model } from 'mongoose';
import { AppException } from '../../../common/exceptions/app.exception';
import { FILE_STORAGE, type FileStorage, type StoredFile } from '../../../common/storage/file-storage.interface';
import { AuditService } from '../../../platform/audit/audit.service';
import { EsignService } from '../../../platform/esign/esign.service';
import { WorkflowService } from '../../../platform/workflow/workflow.service';
import { AuditEvent, AuditEventDocument, AuditEventSchema } from '../../../platform/audit/schemas/audit-event.schema';
import { NumberingService } from '../../../platform/numbering/numbering.service';
import { NumberingCounter, NumberingCounterSchema } from '../../../platform/numbering/schemas/numbering-counter.schema';
import { NumberingScheme, NumberingSchemeSchema } from '../../../platform/numbering/schemas/numbering-scheme.schema';
import { Department, DepartmentDocument, DepartmentSchema } from '../../../platform/tenant/schemas/department.schema';
import { DocumentsService, type UploadedDocumentFile } from '../documents.service';
import { ChangeRequestDirectoryService } from '../change-request-directory.service';
import { ChangeRequestMirror, ChangeRequestMirrorSchema } from '../schemas/change-request-mirror.schema';
import { Tenant, TenantDocument, TenantSchema } from '../../../platform/tenant/schemas/tenant.schema';
import { DocumentEntity, DocumentEntitySchema } from '../schemas/document.schema';
import { DocumentVersion, DocumentVersionDocument, DocumentVersionSchema } from '../schemas/document-version.schema';

// In-memory FileStorage — enforces the same write-once immutability as the disk implementation.
class MemoryFileStorage implements FileStorage {
  readonly files = new Map<string, StoredFile>();
  async put(key: string, buffer: Buffer, contentType: string): Promise<void> {
    if (this.files.has(key)) throw new Error(`Key already exists (immutable): ${key}`);
    this.files.set(key, { buffer, contentType });
  }
  async get(key: string): Promise<StoredFile> {
    const file = this.files.get(key);
    if (!file) throw new Error(`Not found: ${key}`);
    return file;
  }
}

describe('DOC-1 DOC-2 DOC-8 DocumentsService', () => {
  let mongod: MongoMemoryServer;
  let moduleRef: TestingModule;
  let documentsService: DocumentsService;
  let numberingService: NumberingService;
  let departmentModel: Model<DepartmentDocument>;
  let versionModel: Model<DocumentVersionDocument>;
  let auditEventModel: Model<AuditEventDocument>;
  let storage: MemoryFileStorage;

  const actor = { userId: new mongoose.Types.ObjectId().toString(), fullName: 'Quinn Author' };

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    storage = new MemoryFileStorage();
    moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongod.getUri()),
        MongooseModule.forFeature([
          { name: DocumentEntity.name, schema: DocumentEntitySchema },
          { name: DocumentVersion.name, schema: DocumentVersionSchema },
          { name: Department.name, schema: DepartmentSchema },
          { name: NumberingScheme.name, schema: NumberingSchemeSchema },
          { name: NumberingCounter.name, schema: NumberingCounterSchema },
          { name: AuditEvent.name, schema: AuditEventSchema },
          // CHG-6: the submission gate reads tenant settings and the change-request mirror.
          { name: Tenant.name, schema: TenantSchema },
          { name: ChangeRequestMirror.name, schema: ChangeRequestMirrorSchema },
        ]),
      ],
      providers: [
        DocumentsService,
        ChangeRequestDirectoryService,
        NumberingService,
        AuditService,
        { provide: FILE_STORAGE, useValue: storage },
        // DOC-3/DOC-7/DOC-9 collaborators — not exercised by this core-lifecycle spec.
        { provide: WorkflowService, useValue: {} },
        { provide: EsignService, useValue: {} },
        { provide: EventEmitter2, useValue: { emit: jest.fn(), emitAsync: jest.fn().mockResolvedValue([]) } },
      ],
    }).compile();

    documentsService = moduleRef.get(DocumentsService);
    numberingService = moduleRef.get(NumberingService);
    departmentModel = moduleRef.get(getModelToken(Department.name));
    versionModel = moduleRef.get(getModelToken(DocumentVersion.name));
    auditEventModel = moduleRef.get(getModelToken(AuditEvent.name));
  });

  afterAll(async () => {
    await moduleRef.close();
    await mongod.stop();
  });

  function id(): string {
    return new mongoose.Types.ObjectId().toString();
  }

  function pdfFile(name = 'sop.pdf'): UploadedDocumentFile {
    return { originalname: name, mimetype: 'application/pdf', size: 1234, buffer: Buffer.from('%PDF-1.7 test') };
  }

  async function seedTenant(): Promise<{ tenantId: string; departmentId: string }> {
    const tenantId = id();
    const department = await departmentModel.create({ tenantId, name: 'Quality Assurance', code: 'QA' });
    await numberingService.createScheme({
      tenantId,
      entityType: 'SOP',
      prefix: 'SOP',
      useDepartmentToken: true,
      paddingWidth: 3,
      yearlyReset: false,
    });
    return { tenantId, departmentId: department._id.toString() };
  }

  async function createSop(tenantId: string, departmentId: string, title = 'Cleaning of pH meters') {
    return documentsService.createDocument(
      tenantId,
      actor,
      { title, docType: DocumentType.SOP, departmentId, reviewFrequencyMonths: 12 },
      pdfFile(),
    );
  }

  // Walks a version through the full lifecycle to Effective via the transition map.
  async function makeEffective(tenantId: string, versionId: string) {
    await documentsService.transitionVersion(tenantId, versionId, DocumentVersionState.UNDER_REVIEW, actor, null);
    await documentsService.transitionVersion(tenantId, versionId, DocumentVersionState.UNDER_APPROVAL, actor, null);
    return documentsService.transitionVersion(tenantId, versionId, DocumentVersionState.EFFECTIVE, actor, null);
  }

  it('DOC-1: creates a document with metadata, a numbered identity (SOP-QA-001), and an immutable 1.0 draft file', async () => {
    const { tenantId, departmentId } = await seedTenant();
    const document = await createSop(tenantId, departmentId);

    expect(document.docNumber).toBe('SOP-QA-001');
    expect(document.status).toBe(DocumentStatus.DRAFT);
    expect(document.latestVersion.versionLabel).toBe('1.0');
    expect(document.latestVersion.state).toBe(DocumentVersionState.DRAFT);
    expect(document.latestVersion.changeSummary).toBeNull();

    const stored = await documentsService.getVersionFile(tenantId, document.latestVersion.id);
    expect(stored.buffer.toString()).toContain('%PDF');
    expect(stored.fileName).toBe('sop.pdf');
  });

  it('DOC-1: rejects non-PDF/DOCX uploads', async () => {
    const { tenantId, departmentId } = await seedTenant();
    await expect(
      documentsService.createDocument(
        tenantId,
        actor,
        { title: 'Bad file', docType: DocumentType.SOP, departmentId, reviewFrequencyMonths: 12 },
        { originalname: 'virus.exe', mimetype: 'application/octet-stream', size: 10, buffer: Buffer.from('x') },
      ),
    ).rejects.toThrow('Only PDF and DOCX files are accepted.');
  });

  it('DOC-8: a new version without a change summary is rejected', async () => {
    const { tenantId, departmentId } = await seedTenant();
    const document = await createSop(tenantId, departmentId);
    await makeEffective(tenantId, document.latestVersion.id);

    await expect(
      documentsService.createVersion(tenantId, actor, document.id, { bump: 'major', changeSummary: '  ' }, pdfFile()),
    ).rejects.toThrow(/change summary/i);
  });

  it('DOC-2: only one Effective version — making a new version Effective auto-Supersedes the prior one (audited)', async () => {
    const { tenantId, departmentId } = await seedTenant();
    const document = await createSop(tenantId, departmentId);
    const v1 = document.latestVersion;
    await makeEffective(tenantId, v1.id);

    const v2 = await documentsService.createVersion(
      tenantId,
      actor,
      document.id,
      { bump: 'major', changeSummary: 'Updated tolerance table per new pharmacopoeia.' },
      pdfFile('sop-v2.pdf'),
    );
    expect(v2.versionLabel).toBe('2.0');
    await makeEffective(tenantId, v2.id);

    const versions = await documentsService.listVersions(tenantId, document.id);
    const byLabel = new Map(versions.map((v) => [v.versionLabel, v.state]));
    expect(byLabel.get('1.0')).toBe(DocumentVersionState.SUPERSEDED);
    expect(byLabel.get('2.0')).toBe(DocumentVersionState.EFFECTIVE);
    expect(versions.filter((v) => v.state === DocumentVersionState.EFFECTIVE)).toHaveLength(1);

    // The auto-supersede was audited as its own status change.
    const supersedeEvents = await auditEventModel.find({
      tenantId,
      entityType: 'Document',
      entityId: document.id,
      action: AuditAction.STATUS_CHANGE,
      reason: /Superseded by version 2\.0/,
    });
    expect(supersedeEvents).toHaveLength(1);
  });

  it('DOC-2: minor bump versions increment correctly (2.0 → 2.1)', async () => {
    const { tenantId, departmentId } = await seedTenant();
    const document = await createSop(tenantId, departmentId);
    await makeEffective(tenantId, document.latestVersion.id);

    const v11 = await documentsService.createVersion(
      tenantId,
      actor,
      document.id,
      { bump: 'minor', changeSummary: 'Typo fixes only.' },
      pdfFile(),
    );
    expect(v11.versionLabel).toBe('1.1');
  });

  it('DOC-2: a document whose only version was cancelled shows as Cancelled, and a corrected version can then be drafted (1.0 → 1.1)', async () => {
    const { tenantId, departmentId } = await seedTenant();
    const document = await createSop(tenantId, departmentId);
    await documentsService.cancelDraft(tenantId, document.latestVersion.id, actor, 'Rejected: wrong template.');
    expect((await documentsService.getDocument(tenantId, document.id)).status).toBe(DocumentStatus.CANCELLED);

    const corrected = await documentsService.createVersion(tenantId, actor, document.id, { bump: 'minor', changeSummary: 'Corrected template.' }, pdfFile());
    expect(corrected.versionLabel).toBe('1.1');
    expect((await documentsService.getDocument(tenantId, document.id)).status).toBe(DocumentStatus.DRAFT);
  });

  it('DOC-3: on submission a version is Under Review — or straight Under Approval under a one-step template, whose first step is the final one', async () => {
    const { tenantId, departmentId } = await seedTenant();
    const workflow = moduleRef.get(WorkflowService) as unknown as { submit: jest.Mock };
    const submitter = { ...actor, roleId: id() };

    workflow.submit = jest.fn().mockResolvedValue({ before: null, after: { totalSteps: 2 } });
    const twoStep = await createSop(tenantId, departmentId, 'Two-step procedure');
    expect((await documentsService.submitVersion(tenantId, submitter, twoStep.latestVersion.id)).state).toBe(DocumentVersionState.UNDER_REVIEW);

    workflow.submit = jest.fn().mockResolvedValue({ before: null, after: { totalSteps: 1 } });
    const oneStep = await createSop(tenantId, departmentId, 'One-step procedure');
    expect((await documentsService.submitVersion(tenantId, submitter, oneStep.latestVersion.id)).state).toBe(DocumentVersionState.UNDER_APPROVAL);
    // Both moves are audited.
    const moves = await auditEventModel.find({ tenantId, entityId: oneStep.id, action: AuditAction.STATUS_CHANGE }).sort({ occurredAt: 1 }).lean();
    expect(moves.map((event) => (event as unknown as { changes: Array<{ field: string; newValue: unknown }> }).changes.find((change) => change.field === 'state')?.newValue)).toEqual([
      DocumentVersionState.UNDER_REVIEW,
      DocumentVersionState.UNDER_APPROVAL,
    ]);
  });

  it('DOC-2: a new version cannot be drafted while another is still in flight', async () => {
    const { tenantId, departmentId } = await seedTenant();
    const document = await createSop(tenantId, departmentId);
    // 1.0 is still DRAFT (in flight).
    await expect(
      documentsService.createVersion(tenantId, actor, document.id, { bump: 'major', changeSummary: 'x' }, pdfFile()),
    ).rejects.toThrow(/still draft/);
  });

  it('DOC-2: invalid transitions throw and change nothing — prior versions are read-only', async () => {
    const { tenantId, departmentId } = await seedTenant();
    const document = await createSop(tenantId, departmentId);
    const v1 = document.latestVersion;

    // Draft cannot jump straight to Effective.
    await expect(
      documentsService.transitionVersion(tenantId, v1.id, DocumentVersionState.EFFECTIVE, actor, null),
    ).rejects.toThrow(AppException);

    await makeEffective(tenantId, v1.id);
    const v2 = await documentsService.createVersion(
      tenantId,
      actor,
      document.id,
      { bump: 'major', changeSummary: 'Rewrite.' },
      pdfFile(),
    );
    await makeEffective(tenantId, v2.id);

    // 1.0 is now SUPERSEDED — terminal, read-only.
    await expect(
      documentsService.transitionVersion(tenantId, v1.id, DocumentVersionState.EFFECTIVE, actor, null),
    ).rejects.toThrow(/Invalid document version transition/);
    await expect(documentsService.cancelDraft(tenantId, v1.id, actor, null)).rejects.toThrow(
      /Invalid document version transition/,
    );

    const reloaded = await versionModel.findById(v1.id);
    expect(reloaded!.state).toBe(DocumentVersionState.SUPERSEDED);
  });

  it('DOC-2: document status derives correctly — Effective + new draft = Under Revision', async () => {
    const { tenantId, departmentId } = await seedTenant();
    const document = await createSop(tenantId, departmentId);
    await makeEffective(tenantId, document.latestVersion.id);

    expect((await documentsService.getDocument(tenantId, document.id)).status).toBe(DocumentStatus.EFFECTIVE);

    await documentsService.createVersion(
      tenantId,
      actor,
      document.id,
      { bump: 'major', changeSummary: 'Начало revision.' },
      pdfFile(),
    );
    expect((await documentsService.getDocument(tenantId, document.id)).status).toBe(DocumentStatus.UNDER_REVISION);
  });

  it('Iron Rule 5: documents are invisible across tenants', async () => {
    const { tenantId, departmentId } = await seedTenant();
    const document = await createSop(tenantId, departmentId);
    const otherTenant = id();

    await expect(documentsService.getDocument(otherTenant, document.id)).rejects.toThrow('Document not found.');
    await expect(documentsService.getVersionFile(otherTenant, document.latestVersion.id)).rejects.toThrow(
      'Document version not found.',
    );
  });

  it('DEV-1 / CHG-5: every version creation and state change publishes DOCUMENT_VERSION_CHANGED_EVENT for local mirrors', async () => {
    const emitter = moduleRef.get(EventEmitter2) as unknown as { emit: jest.Mock };
    emitter.emit.mockClear();
    const { tenantId, departmentId } = await seedTenant();
    const document = await createSop(tenantId, departmentId, 'Line clearance');
    await makeEffective(tenantId, document.latestVersion.id);

    const versionEvents = emitter.emit.mock.calls
      .filter(([name]) => name === DOCUMENT_VERSION_CHANGED_EVENT)
      .map(([, event]) => event as DocumentVersionChangedEvent);
    expect(versionEvents.map((event) => event.state)).toEqual([
      DocumentVersionState.DRAFT,
      DocumentVersionState.UNDER_REVIEW,
      DocumentVersionState.UNDER_APPROVAL,
      DocumentVersionState.EFFECTIVE,
    ]);
    expect(versionEvents[3]).toMatchObject({
      tenantId,
      documentId: document.id,
      docNumber: 'SOP-QA-001',
      title: 'Line clearance',
      versionLabel: '1.0',
      versionId: document.latestVersion.id,
    });
    expect(versionEvents[3].effectiveDate).not.toBeNull();

    // Back-fill for the Phase 2 migration covers every existing version of the tenant only.
    const backfill = await documentsService.buildVersionEvents(tenantId);
    expect(backfill).toHaveLength(1);
    expect(backfill[0]).toMatchObject({ versionId: document.latestVersion.id, state: DocumentVersionState.EFFECTIVE });
    expect(await documentsService.buildVersionEvents(id())).toEqual([]);
  });
  describe('PLT-3 (Iron Rule 4) document signatures are bound to the document content', () => {
    const sha256 = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex');
    const signer = () => ({ userId: id(), tenantId: '', fullName: 'Quinn QA Head' });
    function mockSignatures(): jest.Mock {
      const createSignature = jest.fn().mockResolvedValue({});
      (moduleRef.get(EsignService) as unknown as { createSignature: jest.Mock }).createSignature = createSignature;
      return createSignature;
    }

    it('PLT-3 / DOC-3: a version records its file SHA-256 at upload, and its signature snapshot is built from the stored record, file hash included', async () => {
      const { tenantId, departmentId } = await seedTenant();
      const document = await createSop(tenantId, departmentId, 'Gowning procedure');
      const version = await versionModel.findById(document.latestVersion.id);
      expect(version!.fileSha256).toBe(sha256(pdfFile().buffer));

      const snapshot = await documentsService.buildVersionSignatureSnapshot(tenantId, document.latestVersion.id);
      expect(snapshot).toEqual({
        documentId: document.id,
        docNumber: document.docNumber,
        title: 'Gowning procedure',
        docType: DocumentType.SOP,
        versionId: document.latestVersion.id,
        version: '1.0',
        changeSummary: null,
        changeRequestNumber: null,
        file: { name: 'sop.pdf', contentType: 'application/pdf', size: 1234, sha256: sha256(pdfFile().buffer) },
      });
      // Iron Rule 5: another tenant cannot build it.
      await expect(documentsService.buildVersionSignatureSnapshot(id(), document.latestVersion.id)).rejects.toThrow('Document version not found.');
    });

    it('PLT-3 (Iron Rule 4): a version whose stored file no longer matches the upload cannot be signed', async () => {
      const { tenantId, departmentId } = await seedTenant();
      const document = await createSop(tenantId, departmentId);
      const version = await versionModel.findById(document.latestVersion.id);
      storage.files.set(version!.fileKey, { buffer: Buffer.from('%PDF-1.7 altered'), contentType: 'application/pdf' });

      await expect(documentsService.buildVersionSignatureSnapshot(tenantId, document.latestVersion.id)).rejects.toThrow(
        'The stored file of version 1.0 no longer matches the file that was uploaded, so it cannot be signed.',
      );
    });

    it('PLT-3: a version uploaded before file hashes were recorded is hashed from its stored file when signed', async () => {
      const { tenantId, departmentId } = await seedTenant();
      const document = await createSop(tenantId, departmentId);
      await versionModel.updateOne({ _id: document.latestVersion.id }, { $set: { fileSha256: null } });

      const snapshot = await documentsService.buildVersionSignatureSnapshot(tenantId, document.latestVersion.id);
      expect((snapshot.file as { sha256: string }).sha256).toBe(sha256(pdfFile().buffer));
    });

    it('DOC-7 / DOC-6: obsolescence and periodic-review reaffirmation sign the content of the version they act on, file hash included', async () => {
      const { tenantId, departmentId } = await seedTenant();
      const createSignature = mockSignatures();

      const toObsolete = await createSop(tenantId, departmentId, 'Retired procedure');
      await makeEffective(tenantId, toObsolete.latestVersion.id);
      const obsoletedSnapshot = await documentsService.buildVersionSignatureSnapshot(tenantId, toObsolete.latestVersion.id);
      await documentsService.obsoleteDocument(tenantId, { ...signer(), tenantId }, toObsolete.id, 'Process discontinued.');
      expect(createSignature.mock.calls[0][0].entitySnapshot).toEqual({ action: 'obsolete', version: obsoletedSnapshot });

      const toReaffirm = await createSop(tenantId, departmentId, 'Current procedure');
      await makeEffective(tenantId, toReaffirm.latestVersion.id);
      const reaffirmedSnapshot = await documentsService.buildVersionSignatureSnapshot(tenantId, toReaffirm.latestVersion.id);
      const reaffirmed = await documentsService.reaffirmDocument(tenantId, { ...signer(), tenantId }, toReaffirm.id, 'Still accurate.');
      expect(createSignature.mock.calls[1][0].entitySnapshot).toEqual({
        action: 'periodic-review-reaffirm',
        reaffirmedVersion: reaffirmedSnapshot,
        newVersion: '1.1',
      });
      // The reaffirmed version shares the immutable file — and so its recorded hash.
      const newVersion = await versionModel.findById(reaffirmed.effectiveVersion!.id);
      expect(newVersion!.fileSha256).toBe(sha256(pdfFile().buffer));
    });
  });
  describe('DOC-7 obsolescence is final', () => {
    const signer = (tenantId: string) => ({ userId: id(), tenantId, fullName: 'Quinn QA Head' });
    function mockSignatures(): jest.Mock {
      const createSignature = jest.fn().mockResolvedValue({});
      (moduleRef.get(EsignService) as unknown as { createSignature: jest.Mock }).createSignature = createSignature;
      return createSignature;
    }

    it('DOC-7: a document cannot be obsoleted while a newer version is in progress — nothing is signed and the Effective version stays', async () => {
      const { tenantId, departmentId } = await seedTenant();
      const createSignature = mockSignatures();
      const document = await createSop(tenantId, departmentId);
      await makeEffective(tenantId, document.latestVersion.id);
      await documentsService.createVersion(tenantId, actor, document.id, { bump: 'major', changeSummary: 'Rewrite.' }, pdfFile());

      await expect(documentsService.obsoleteDocument(tenantId, signer(tenantId), document.id, 'Process discontinued.')).rejects.toThrow(
        'Version 2.0 is still draft — finish or cancel it before obsoleting this document.',
      );
      expect(createSignature).not.toHaveBeenCalled();
      expect((await versionModel.findById(document.latestVersion.id))!.state).toBe(DocumentVersionState.EFFECTIVE);
    });

    it('DOC-7: an obsolete document cannot be revised, and a draft left over on it cannot be submitted', async () => {
      const { tenantId, departmentId } = await seedTenant();
      mockSignatures();
      const document = await createSop(tenantId, departmentId);
      await makeEffective(tenantId, document.latestVersion.id);
      await documentsService.obsoleteDocument(tenantId, signer(tenantId), document.id, 'Process discontinued.');

      await expect(
        documentsService.createVersion(tenantId, actor, document.id, { bump: 'major', changeSummary: 'Bring it back.' }, pdfFile()),
      ).rejects.toThrow(`${document.docNumber} is obsolete — it cannot be revised or approved again.`);

      // A draft that existed before obsolescence was refused while a revision is in progress.
      const leftover = await versionModel.create({
        tenantId,
        documentId: document.id,
        majorVersion: 2,
        minorVersion: 0,
        state: DocumentVersionState.DRAFT,
        changeSummary: 'Rewrite.',
        fileKey: `documents/${tenantId}/leftover/sop.pdf`,
        fileName: 'sop.pdf',
        fileContentType: 'application/pdf',
        fileSize: 10,
        createdByUserId: actor.userId,
      });
      await expect(
        documentsService.submitVersion(tenantId, { ...actor, roleId: id() }, leftover._id.toString()),
      ).rejects.toThrow('is obsolete — it cannot be revised or approved again.');
      expect((await versionModel.findById(leftover._id))!.state).toBe(DocumentVersionState.DRAFT);
    });
  });
  describe('DOC-2 future effective date', () => {
    async function seedActiveTenant(timezone = 'Asia/Kolkata'): Promise<{ tenantId: string; departmentId: string }> {
      const tenant = await moduleRef.get<Model<TenantDocument>>(getModelToken(Tenant.name)).create({
        name: `Plant ${id()}`,
        slug: `plant-${id()}`,
        settings: { timezone },
      });
      const tenantId = tenant._id.toString();
      const department = await departmentModel.create({ tenantId, name: 'Quality Assurance', code: 'QA' });
      await numberingService.createScheme({ tenantId, entityType: 'SOP', prefix: 'SOP', useDepartmentToken: true, paddingWidth: 3, yearlyReset: false });
      return { tenantId, departmentId: department._id.toString() };
    }

    async function approveFor(tenantId: string, versionId: string, plannedEffectiveDate: Date) {
      await documentsService.transitionVersion(tenantId, versionId, DocumentVersionState.UNDER_REVIEW, actor, null);
      await documentsService.transitionVersion(tenantId, versionId, DocumentVersionState.UNDER_APPROVAL, actor, null);
      return documentsService.transitionVersion(tenantId, versionId, DocumentVersionState.APPROVED, actor, 'Approved.', { plannedEffectiveDate });
    }

    it('DOC-2: an Approved version waits for its date — it blocks new versions, and becomes Effective (superseding the old one) only when the date arrives', async () => {
      const { tenantId, departmentId } = await seedActiveTenant();
      const document = await createSop(tenantId, departmentId);
      await makeEffective(tenantId, document.latestVersion.id);
      const v2 = await documentsService.createVersion(tenantId, actor, document.id, { bump: 'major', changeSummary: 'New method.' }, pdfFile());
      // 20 Dec 2026, 00:00 at the plant (IST).
      const planned = new Date('2026-12-19T18:30:00.000Z');
      const approved = await approveFor(tenantId, v2.id, planned);
      expect(approved).toMatchObject({ state: DocumentVersionState.APPROVED, plannedEffectiveDate: planned.toISOString(), effectiveDate: null });
      expect((await documentsService.getDocument(tenantId, document.id)).status).toBe(DocumentStatus.UNDER_REVISION);

      await expect(
        documentsService.createVersion(tenantId, actor, document.id, { bump: 'major', changeSummary: 'Another.' }, pdfFile()),
      ).rejects.toThrow('Version 2.0 is approved and becomes Effective on 2026-12-20 — wait until then before drafting another version.');

      // A minute before plant midnight: nothing yet.
      expect(await documentsService.releaseDueVersions(new Date('2026-12-19T18:29:00.000Z'))).toBe(0);
      expect((await versionModel.findById(v2.id))!.state).toBe(DocumentVersionState.APPROVED);

      // After it: Effective from the planned instant, the old version superseded, by the system.
      expect(await documentsService.releaseDueVersions(new Date('2026-12-19T18:35:00.000Z'))).toBe(1);
      const released = await versionModel.findById(v2.id);
      expect(released!.state).toBe(DocumentVersionState.EFFECTIVE);
      expect(released!.effectiveDate!.toISOString()).toBe(planned.toISOString());
      expect((await versionModel.findById(document.latestVersion.id))!.state).toBe(DocumentVersionState.SUPERSEDED);
      const releaseEvent = await auditEventModel.findOne({ tenantId, entityId: document.id, reason: 'Effective date 2026-12-20 reached.' }).lean();
      expect(releaseEvent).toMatchObject({ actorId: null, action: AuditAction.STATUS_CHANGE });

      // Idempotent: a second run finds nothing to do.
      expect(await documentsService.releaseDueVersions(new Date('2026-12-19T18:40:00.000Z'))).toBe(0);
    });

    it('DOC-2: a document with no Effective version yet shows as Approved until its date', async () => {
      const { tenantId, departmentId } = await seedActiveTenant();
      const document = await createSop(tenantId, departmentId);
      await approveFor(tenantId, document.latestVersion.id, new Date('2026-12-19T18:30:00.000Z'));
      expect((await documentsService.getDocument(tenantId, document.id)).status).toBe(DocumentStatus.APPROVED);
    });

    it('DOC-2: an Approved version needs its date, and the release only touches versions that are due', async () => {
      const { tenantId, departmentId } = await seedActiveTenant();
      const document = await createSop(tenantId, departmentId);
      await documentsService.transitionVersion(tenantId, document.latestVersion.id, DocumentVersionState.UNDER_REVIEW, actor, null);
      await documentsService.transitionVersion(tenantId, document.latestVersion.id, DocumentVersionState.UNDER_APPROVAL, actor, null);
      await expect(
        documentsService.transitionVersion(tenantId, document.latestVersion.id, DocumentVersionState.APPROVED, actor, null),
      ).rejects.toThrow('An approved version needs its effective date.');
      expect((await versionModel.findById(document.latestVersion.id))!.state).toBe(DocumentVersionState.UNDER_APPROVAL);
    });
  });
  describe('DOC-1 / DOC-2 the title is part of the approved content', () => {
    function workflowInstances(instance: unknown): void {
      (moduleRef.get(WorkflowService) as unknown as { findInstanceForEntity: jest.Mock }).findInstanceForEntity = jest.fn().mockResolvedValue(instance);
    }

    it('DOC-1: a never-submitted first draft has its title corrected in place; after approval only a new version brings a new title, which the document takes when that version becomes Effective (audited)', async () => {
      const { tenantId, departmentId } = await seedTenant();
      workflowInstances(null);
      const document = await createSop(tenantId, departmentId, 'Gowning');

      const corrected = await documentsService.updateDocument(tenantId, document.id, { title: 'Gowning procedure' });
      expect(corrected.after.title).toBe('Gowning procedure');
      expect((await versionModel.findById(document.latestVersion.id))!.title).toBe('Gowning procedure');

      await makeEffective(tenantId, document.latestVersion.id);
      await expect(documentsService.updateDocument(tenantId, document.id, { title: 'Gowning and degowning' })).rejects.toThrow(
        `The title of ${document.docNumber} is part of its approved content — change it in a new version.`,
      );

      const v2 = await documentsService.createVersion(tenantId, actor, document.id, { bump: 'major', changeSummary: 'Adds degowning.', title: 'Gowning and degowning' }, pdfFile());
      expect(v2.title).toBe('Gowning and degowning');
      // Still the Effective title until 2.0 is in force; 2.0 is signed under its own title.
      expect((await documentsService.getDocument(tenantId, document.id)).title).toBe('Gowning procedure');
      expect((await documentsService.buildVersionSignatureSnapshot(tenantId, v2.id)).title).toBe('Gowning and degowning');

      await makeEffective(tenantId, v2.id);
      expect((await documentsService.getDocument(tenantId, document.id)).title).toBe('Gowning and degowning');
      const retitle = await auditEventModel.findOne({ tenantId, entityId: document.id, reason: 'Version 2.0 is now Effective with this title.' }).lean();
      expect(retitle).toMatchObject({ action: AuditAction.UPDATE, changes: [{ field: 'title', oldValue: 'Gowning procedure', newValue: 'Gowning and degowning' }] });
    });

    it('DOC-1: a draft that was submitted for approval (it has a workflow instance) keeps its title', async () => {
      const { tenantId, departmentId } = await seedTenant();
      const document = await createSop(tenantId, departmentId, 'Line clearance');
      workflowInstances({ id: 'instance-1', status: 'draft' });
      await expect(documentsService.updateDocument(tenantId, document.id, { title: 'Line clearance (packing)' })).rejects.toThrow('change it in a new version');
      expect((await documentsService.getDocument(tenantId, document.id)).title).toBe('Line clearance');
    });

    it('DOC-1: with nothing Effective, a new version brings its title straight to the document (e.g. a rejected 1.0 replaced by 1.1), audited old -> new', async () => {
      const { tenantId, departmentId } = await seedTenant();
      const document = await createSop(tenantId, departmentId, 'Sampling');
      await documentsService.cancelDraft(tenantId, document.latestVersion.id, actor, 'Rejected: title too vague.');
      await documentsService.createVersion(tenantId, actor, document.id, { bump: 'minor', changeSummary: 'Clearer title.', title: 'Sampling of raw materials' }, pdfFile());
      expect((await documentsService.getDocument(tenantId, document.id)).title).toBe('Sampling of raw materials');
      // Iron Rule 1: the document's title change is on its audit trail, old -> new.
      const retitled = await auditEventModel.findOne({ tenantId, entityId: document.id, action: 'update' });
      expect(retitled!.changes).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'title', oldValue: 'Sampling', newValue: 'Sampling of raw materials' })]));
    });
  });
  describe('DOC-3 withdraw', () => {
    it('DOC-3: only the author or whoever submitted a version may withdraw it, and only while it is under review or approval', async () => {
      const { tenantId, departmentId } = await seedTenant();
      const document = await createSop(tenantId, departmentId, 'Withdrawable procedure');
      const workflow = moduleRef.get(WorkflowService) as unknown as { findInstanceForEntity: jest.Mock; withdraw: jest.Mock };
      workflow.findInstanceForEntity = jest.fn().mockResolvedValue({ submittedByUserId: 'submitter-1' });
      workflow.withdraw = jest.fn().mockResolvedValue({ before: { status: 'in_progress' }, after: { status: 'draft', currentStepIndex: -1 } });

      // A draft is not in approval.
      await expect(documentsService.withdrawVersion(tenantId, { ...actor, roleId: id() }, document.id, document.latestVersion.id, 'x')).rejects.toThrow(
        'Only a version under review or approval can be withdrawn',
      );

      await documentsService.transitionVersion(tenantId, document.latestVersion.id, DocumentVersionState.UNDER_REVIEW, actor, null);
      const someoneElse = { userId: id(), fullName: 'Someone Else', roleId: id() };
      await expect(documentsService.withdrawVersion(tenantId, someoneElse, document.id, document.latestVersion.id, 'x')).rejects.toThrow(
        'Only the author of a version, or whoever submitted it, can withdraw it.',
      );
      expect(workflow.withdraw).not.toHaveBeenCalled();

      // The submitter (not the author) may.
      const submitter = { userId: 'submitter-1', fullName: 'Sam Submitter', roleId: id() };
      const withdrawn = await documentsService.withdrawVersion(tenantId, submitter, document.id, document.latestVersion.id, 'Wrong attachment.');
      expect(withdrawn.state).toBe(DocumentVersionState.DRAFT);
      const events = await auditEventModel.find({ tenantId, $or: [{ entityId: document.latestVersion.id }, { entityId: document.id }] }).lean();
      expect(events.find((event) => event.action === AuditAction.WORKFLOW_WITHDRAWN)).toMatchObject({ entityType: 'DocumentVersion', reason: 'Wrong attachment.', actorName: 'Sam Submitter' });
      expect(events.find((event) => event.reason === 'Withdrawn: Wrong attachment.')).toMatchObject({ entityType: 'Document', action: AuditAction.STATUS_CHANGE });
    });
  });
  describe('PLT-6 repair: re-sending documents data to the modules that copy it', () => {
    it('TRN-3 / CHG-5 / PLT-6: the daily re-send emits every document\'s training target and every version\'s data for that tenant only, waiting for each', async () => {
      const { tenantId, departmentId } = await seedTenant();
      const other = await seedTenant();
      const first = await createSop(tenantId, departmentId, 'First procedure');
      await makeEffective(tenantId, first.latestVersion.id);
      await createSop(tenantId, departmentId, 'Second procedure');
      await createSop(other.tenantId, other.departmentId, 'Another tenant');
      const emitter = moduleRef.get(EventEmitter2) as unknown as { emitAsync: jest.Mock };
      emitter.emitAsync.mockClear();

      expect(await documentsService.republishForMirrors(tenantId)).toEqual({ documents: 2, versions: 2 });
      const sent = emitter.emitAsync.mock.calls as Array<[string, { tenantId: string; effectiveVersionId?: string | null; title: string }]>;
      expect(sent.every(([, event]) => event.tenantId === tenantId)).toBe(true);
      const targets = sent.filter(([name]) => name === DOCUMENT_TRAINING_TARGET_CHANGED_EVENT).map(([, event]) => event);
      expect(targets.map((event) => [event.title, event.effectiveVersionId]).sort()).toEqual([
        ['First procedure', first.latestVersion.id],
        ['Second procedure', null],
      ]);
      expect(sent.filter(([name]) => name === DOCUMENT_VERSION_CHANGED_EVENT)).toHaveLength(2);
      // PLT-3 / TRN-2: Training receives the Effective version's file hash for read-and-understood.
      const firstTarget = targets.find((event) => event.title === 'First procedure') as unknown as { effectiveVersionFileSha256: string | null };
      expect(firstTarget.effectiveVersionFileSha256).toBe((await versionModel.findById(first.latestVersion.id))!.fileSha256);
      expect(firstTarget.effectiveVersionFileSha256).toMatch(/^[0-9a-f]{64}$/);
    });

    it('DOC-7 / TRN-1: obsoleting a document tells Training nothing is Effective any more, so new role holders are not assigned it', async () => {
      const { tenantId, departmentId } = await seedTenant();
      (moduleRef.get(EsignService) as unknown as { createSignature: jest.Mock }).createSignature = jest.fn().mockResolvedValue({});
      const document = await createSop(tenantId, departmentId, 'Retiring procedure');
      await makeEffective(tenantId, document.latestVersion.id);
      const emitter = moduleRef.get(EventEmitter2) as unknown as { emit: jest.Mock };
      emitter.emit.mockClear();

      await documentsService.obsoleteDocument(tenantId, { userId: id(), tenantId, fullName: 'Quinn QA Head' }, document.id, 'Process discontinued.');
      const targets = (emitter.emit.mock.calls as Array<[string, { documentId: string; effectiveVersionId: string | null }]>).filter(([name]) => name === DOCUMENT_TRAINING_TARGET_CHANGED_EVENT);
      expect(targets.map(([, event]) => event)).toEqual([expect.objectContaining({ documentId: document.id, effectiveVersionId: null })]);
    });
  });
});
