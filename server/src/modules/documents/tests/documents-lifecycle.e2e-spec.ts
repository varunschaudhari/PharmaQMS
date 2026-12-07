import { HttpStatus, INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { WorkflowInstance, WorkflowInstanceDocument } from '../../../platform/workflow/schemas/workflow-instance.schema';
import { Test, TestingModule } from '@nestjs/testing';
import {
  ALL_PERMISSION_KEYS,
  DocumentStatus,
  DocumentVersionState,
  SignatureMeaning,
  WorkflowAction,
  zonedWallTimeToUtcIso,
} from '@pharmaqms/shared';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Model } from 'mongoose';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { AppModule } from '../../../app.module';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { Role, RoleDocument } from '../../../platform/auth/schemas/role.schema';
import { User, UserDocument } from '../../../platform/auth/schemas/user.schema';
import { Department, DepartmentDocument } from '../../../platform/tenant/schemas/department.schema';
import { NumberingScheme, NumberingSchemeDocument } from '../../../platform/numbering/schemas/numbering-scheme.schema';
import { WorkflowEntityLabelRegistry } from '../../../platform/workflow/workflow-entity-label.registry';
import { WorkflowService } from '../../../platform/workflow/workflow.service';
import { hashEntitySnapshot } from '../../../platform/esign/snapshot-hash.util';
import { DocumentsService } from '../documents.service';
import { DocumentVersion, DocumentVersionDocument } from '../schemas/document-version.schema';
import { Tenant, TenantDocument } from '../../../platform/tenant/schemas/tenant.schema';
import { DocumentTrainingTarget, DocumentTrainingTargetDocument } from '../../training/schemas/document-training-target.schema';
import { TrainingAssignment, TrainingAssignmentDocument } from '../../training/schemas/training-assignment.schema';
import { DocumentVersionMirror, DocumentVersionMirrorDocument } from '../../quality/mirrors/document-version-mirror.schema';
import { formatDateInTimezone } from '../../../platform/notifications/due-date/due-date-scan.service';
import { createHash } from 'node:crypto';

describe('DOC-3 DOC-6 DOC-7 document lifecycle over HTTP', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let storageDir: string;
  let tenantId: string;
  let departmentId: string;
  let authorToken: string;
  let deptHeadToken: string;
  let qaHeadToken: string;

  const PASSWORD = 'Correct1!';
  const server = () => app.getHttpServer();

  async function login(email: string): Promise<string> {
    const response = await request(server()).post('/api/v1/auth/login').send({ tenantId, email, password: PASSWORD });
    return response.body.data.tokens.accessToken as string;
  }

  async function challenge(token: string): Promise<string> {
    const response = await request(server())
      .post('/api/v1/esign/challenge')
      .set('Authorization', `Bearer ${token}`)
      .send({ credential: PASSWORD });
    return response.body.data.signingToken as string;
  }

  async function createDocument(title: string): Promise<{ documentId: string; versionId: string }> {
    const response = await request(server())
      .post('/api/v1/documents')
      .set('Authorization', `Bearer ${authorToken}`)
      .field('title', title)
      .field('docType', 'sop')
      .field('departmentId', departmentId)
      .field('reviewFrequencyMonths', '12')
      .attach('file', Buffer.from(`%PDF-1.7 ${title}`), { filename: 'sop.pdf', contentType: 'application/pdf' });
    expect(response.status).toBe(HttpStatus.CREATED);
    return { documentId: response.body.data.id, versionId: response.body.data.latestVersion.id };
  }

  async function submit(documentId: string, versionId: string): Promise<string> {
    const response = await request(server())
      .post(`/api/v1/documents/${documentId}/versions/${versionId}/submit`)
      .set('Authorization', `Bearer ${authorToken}`);
    expect(response.status).toBe(HttpStatus.CREATED);
    const instance = await request(server())
      .get('/api/v1/workflow/my-pending-tasks')
      .set('Authorization', `Bearer ${deptHeadToken}`);
    const task = (instance.body.data as Array<{ id: string; entityId: string }>).find((t) => t.entityId === versionId);
    expect(task).toBeDefined();
    return task!.id;
  }

  async function act(token: string, instanceId: string, body: Record<string, unknown>) {
    return request(server())
      .post(`/api/v1/workflow/instances/${instanceId}/act`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  async function versionState(documentId: string, versionId: string): Promise<string | undefined> {
    const response = await request(server())
      .get(`/api/v1/documents/${documentId}/versions`)
      .set('Authorization', `Bearer ${authorToken}`);
    return (response.body.data as Array<{ id: string; state: string }>).find((v) => v.id === versionId)?.state;
  }

  async function waitForVersionState(documentId: string, versionId: string, state: DocumentVersionState): Promise<void> {
    for (let attempt = 0; attempt < 30; attempt++) {
      const response = await request(server())
        .get(`/api/v1/documents/${documentId}/versions`)
        .set('Authorization', `Bearer ${authorToken}`);
      const version = (response.body.data as Array<{ id: string; state: string }>).find((v) => v.id === versionId);
      if (version?.state === state) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Version ${versionId} never reached state ${state}`);
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri();
    storageDir = mkdtempSync(join(tmpdir(), 'pharmaqms-doc-wf-e2e-'));
    process.env.FILE_STORAGE_DIR = storageDir;

    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    const roleModel = moduleFixture.get<Model<RoleDocument>>(getModelToken(Role.name));
    const userModel = moduleFixture.get<Model<UserDocument>>(getModelToken(User.name));
    const departmentModel = moduleFixture.get<Model<DepartmentDocument>>(getModelToken(Department.name));
    const schemeModel = moduleFixture.get<Model<NumberingSchemeDocument>>(getModelToken(NumberingScheme.name));

    tenantId = new mongoose.Types.ObjectId().toString();
    const passwordHash = await bcrypt.hash(PASSWORD, 10);

    const authorRole = await roleModel.create({ tenantId, name: 'QA Executive', permissions: ALL_PERMISSION_KEYS });
    await userModel.create({ tenantId, email: 'author@example.com', fullName: 'QA Executive', passwordHash, roleId: authorRole._id });
    const deptHeadRole = await roleModel.create({ tenantId, name: 'Dept Head', permissions: [] });
    await userModel.create({ tenantId, email: 'dept.head@example.com', fullName: 'Dana Depthead', passwordHash, roleId: deptHeadRole._id });
    const qaHeadRole = await roleModel.create({ tenantId, name: 'QA Head', permissions: ['documents:approve'] });
    await userModel.create({ tenantId, email: 'qa.head@example.com', fullName: 'Quinn Qahead', passwordHash, roleId: qaHeadRole._id });

    const department = await departmentModel.create({ tenantId, name: 'Quality Assurance', code: 'QA' });
    departmentId = department._id.toString();
    await schemeModel.create({ tenantId, entityType: 'SOP', prefix: 'SOP', useDepartmentToken: true, paddingWidth: 3, yearlyReset: false });

    authorToken = await login('author@example.com');
    deptHeadToken = await login('dept.head@example.com');
    qaHeadToken = await login('qa.head@example.com');

    // DOC-3: configurable review→approval template for DocumentVersion entities.
    await request(server())
      .post('/api/v1/workflow/templates')
      .set('Authorization', `Bearer ${authorToken}`)
      .send({
        entityType: 'DocumentVersion',
        name: 'SOP Review & Approval',
        steps: [
          { name: 'Dept Head Review', roleId: deptHeadRole._id.toString(), signatureMeaning: SignatureMeaning.REVIEWED_BY, rejectToStepIndex: null },
          { name: 'QA Head Approval', roleId: qaHeadRole._id.toString(), signatureMeaning: SignatureMeaning.APPROVED_BY, rejectToStepIndex: 0 },
        ],
      })
      .expect(HttpStatus.CREATED);
  }, 120000);

  afterAll(async () => {
    await app.close();
    await mongod.stop();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('DOC-3: submit → review e-sign → approval e-sign carries the version to Effective with signature meanings', async () => {
    const { documentId, versionId } = await createDocument('Cleaning of pH meters');
    const instanceId = await submit(documentId, versionId);
    await waitForVersionState(documentId, versionId, DocumentVersionState.UNDER_REVIEW);

    const reviewToken = await challenge(deptHeadToken);
    await act(deptHeadToken, instanceId, {
      action: WorkflowAction.APPROVE,
      signingToken: reviewToken,
      entitySnapshot: { versionId },
    }).then((r) => expect(r.status).toBe(HttpStatus.CREATED));
    await waitForVersionState(documentId, versionId, DocumentVersionState.UNDER_APPROVAL);

    const approveToken = await challenge(qaHeadToken);
    await act(qaHeadToken, instanceId, {
      action: WorkflowAction.APPROVE,
      signingToken: approveToken,
      entitySnapshot: { versionId },
    }).then((r) => expect(r.status).toBe(HttpStatus.CREATED));
    await waitForVersionState(documentId, versionId, DocumentVersionState.EFFECTIVE);

    const document = await request(server())
      .get(`/api/v1/documents/${documentId}`)
      .set('Authorization', `Bearer ${authorToken}`);
    expect(document.body.data.status).toBe(DocumentStatus.EFFECTIVE);
    expect(document.body.data.effectiveVersion.effectiveDate).not.toBeNull();
    expect(document.body.data.nextReviewDate).not.toBeNull();

    const signatures = await request(server())
      .get(`/api/v1/esign/DocumentVersion/${versionId}/signatures`)
      .set('Authorization', `Bearer ${authorToken}`);
    const meanings = (signatures.body.data as Array<{ meaning: string }>).map((s) => s.meaning).sort();
    expect(meanings).toEqual([SignatureMeaning.APPROVED_BY, SignatureMeaning.REVIEWED_BY].sort());
  });

  it('DOC-3 acceptance (§7.1): a rejection with comment returns the version to the author as Draft, and who/when/why lands in the audit trail', async () => {
    const { documentId, versionId } = await createDocument('Balance calibration SOP');
    const instanceId = await submit(documentId, versionId);
    await waitForVersionState(documentId, versionId, DocumentVersionState.UNDER_REVIEW);

    const rejection = await act(deptHeadToken, instanceId, {
      action: WorkflowAction.REJECT,
      comment: 'Section 5 references the retired balance model.',
    });
    expect(rejection.status).toBe(HttpStatus.CREATED);
    await waitForVersionState(documentId, versionId, DocumentVersionState.DRAFT);

    const history = await request(server())
      .get(`/api/v1/audit/Document/${documentId}/history?limit=50`)
      .set('Authorization', `Bearer ${authorToken}`);
    const rejectionAudit = (history.body.data as Array<{ action: string; actorName: string | null; reason: string | null }>).find(
      (event) => event.reason === 'Section 5 references the retired balance model.',
    );
    expect(rejectionAudit).toBeDefined();
    expect(rejectionAudit!.actorName).toBe('Dana Depthead');

    // The author can resubmit the same version after revision.
    const resubmitInstance = await submit(documentId, versionId);
    expect(resubmitInstance).toBe(instanceId);
  });

  it('PLT-4 / DOC-3: each approve or reject moves the version within the same request — the answer never runs ahead of the record', async () => {
    const { documentId, versionId } = await createDocument('Sampling of raw materials');
    const instanceId = await submit(documentId, versionId);
    expect(await versionState(documentId, versionId)).toBe(DocumentVersionState.UNDER_REVIEW);

    const reviewed = await act(deptHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: await challenge(deptHeadToken), entitySnapshot: {} });
    expect(reviewed.status).toBe(HttpStatus.CREATED);
    expect(await versionState(documentId, versionId)).toBe(DocumentVersionState.UNDER_APPROVAL);

    const rejected = await act(qaHeadToken, instanceId, { action: WorkflowAction.REJECT, comment: 'Back to review: cite the sampling plan.' });
    expect(rejected.status).toBe(HttpStatus.CREATED);
    expect(await versionState(documentId, versionId)).toBe(DocumentVersionState.UNDER_REVIEW);

    await act(deptHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: await challenge(deptHeadToken), entitySnapshot: {} });
    const approved = await act(qaHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: await challenge(qaHeadToken), entitySnapshot: {} });
    expect(approved.status).toBe(HttpStatus.CREATED);
    expect(await versionState(documentId, versionId)).toBe(DocumentVersionState.EFFECTIVE);
  });

  it('PLT-4 / DOC-3: an approval the version cannot follow (its workflow was started outside the documents module) is refused before anything is signed', async () => {
    const { documentId, versionId } = await createDocument('Glassware cleaning');
    // A workflow instance for a version that never went through POST .../submit, so the version
    // is still a Draft (what the generic submit endpoint used to allow).
    await app.get(WorkflowService).submit(tenantId, 'DocumentVersion', versionId, {
      userId: new mongoose.Types.ObjectId().toString(),
      fullName: 'Someone Else',
      roleId: new mongoose.Types.ObjectId().toString(),
    });
    const workflow = await request(server())
      .get(`/api/v1/documents/${documentId}/versions/${versionId}/workflow`)
      .set('Authorization', `Bearer ${authorToken}`);
    const instanceId = workflow.body.data.id as string;

    const refused = await act(deptHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: await challenge(deptHeadToken), entitySnapshot: {} });
    expect(refused.status).toBe(HttpStatus.BAD_REQUEST);
    expect(refused.body.error.message).toContain('not awaiting approval');

    const signatures = await request(server())
      .get(`/api/v1/esign/DocumentVersion/${versionId}/signatures`)
      .set('Authorization', `Bearer ${authorToken}`);
    expect(signatures.body.data).toHaveLength(0);
    const after = await request(server())
      .get(`/api/v1/documents/${documentId}/versions/${versionId}/workflow`)
      .set('Authorization', `Bearer ${authorToken}`);
    expect(after.body.data).toMatchObject({ status: 'in_progress', currentStepIndex: 0 });
    expect(await versionState(documentId, versionId)).toBe(DocumentVersionState.DRAFT);
  });

  it('PLT-4 hardening: a user without documents:edit cannot submit a DocumentVersion via the generic workflow endpoint (bypassing DOC-3\'s own gate)', async () => {
    const { documentId, versionId } = await createDocument('Vessel washing SOP');
    // deptHeadRole holds zero permissions (see beforeAll) — it must not be able to reach the
    // same effect as POST /documents/:id/versions/:versionId/submit (documents:edit-gated) by
    // calling the generic PLT-4 endpoint directly with the version's real id.
    const bypassAttempt = await request(server())
      .post('/api/v1/workflow/instances/submit')
      .set('Authorization', `Bearer ${deptHeadToken}`)
      .send({ entityType: 'DocumentVersion', entityId: versionId });
    expect(bypassAttempt.status).toBe(HttpStatus.FORBIDDEN);

    // The version must still be untouched Draft — no half-submitted workflow instance was created.
    const versions = await request(server())
      .get(`/api/v1/documents/${documentId}/versions`)
      .set('Authorization', `Bearer ${authorToken}`);
    const version = (versions.body.data as Array<{ id: string; state: string }>).find((v) => v.id === versionId);
    expect(version!.state).toBe(DocumentVersionState.DRAFT);
  });

  it('DOC-2 / DOC-3: the final approver can set a future effective date — the version is Approved, then Effective on that date; a past date, or a date on an earlier step, is refused before anything is signed', async () => {
    const { documentId, versionId } = await createDocument('Environmental monitoring of grade C areas');
    const instanceId = await submit(documentId, versionId);
    const signatureCount = async () =>
      ((await request(server()).get(`/api/v1/esign/DocumentVersion/${versionId}/signatures`).set('Authorization', `Bearer ${authorToken}`)).body.data as unknown[]).length;
    const plantDay = (daysFromNow: number) => formatDateInTimezone(new Date(Date.now() + daysFromNow * 24 * 60 * 60 * 1000), 'Asia/Kolkata');

    const onReview = await act(deptHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: await challenge(deptHeadToken), entitySnapshot: {}, effectiveDate: plantDay(10) });
    expect(onReview.status).toBe(HttpStatus.BAD_REQUEST);
    expect(onReview.body.error.message).toBe('Only the final approval sets an effective date.');
    expect(await signatureCount()).toBe(0);
    await act(deptHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: await challenge(deptHeadToken), entitySnapshot: {} });

    const inThePast = await act(qaHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: await challenge(qaHeadToken), entitySnapshot: {}, effectiveDate: '2020-01-01' });
    expect(inThePast.status).toBe(HttpStatus.BAD_REQUEST);
    expect(inThePast.body.error.message).toContain('The effective date cannot be in the past');
    expect(await signatureCount()).toBe(1);

    const effectiveOn = plantDay(10);
    const approved = await act(qaHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: await challenge(qaHeadToken), entitySnapshot: {}, effectiveDate: effectiveOn });
    expect(approved.status).toBe(HttpStatus.CREATED);
    expect(await signatureCount()).toBe(2);
    const planned = zonedWallTimeToUtcIso(`${effectiveOn}T00:00`, 'Asia/Kolkata');
    const pending = (await request(server()).get(`/api/v1/documents/${documentId}`).set('Authorization', `Bearer ${authorToken}`)).body.data;
    expect(pending.status).toBe(DocumentStatus.APPROVED);
    expect(pending.latestVersion).toMatchObject({ state: DocumentVersionState.APPROVED, plannedEffectiveDate: planned, effectiveDate: null });

    // The scheduled release (every few minutes in production) makes it Effective once the day arrives.
    const tenantModel = app.get<Model<TenantDocument>>(getModelToken(Tenant.name));
    if (!(await tenantModel.exists({ _id: tenantId }))) await tenantModel.create({ _id: tenantId, name: 'Lifecycle Pharma', slug: 'lifecycle-pharma' });
    const documents = app.get(DocumentsService);
    expect(await documents.releaseDueVersions(new Date(Date.parse(planned) - 60_000))).toBe(0);
    expect(await documents.releaseDueVersions(new Date(Date.parse(planned) + 60_000))).toBe(1);
    const released = (await request(server()).get(`/api/v1/documents/${documentId}`).set('Authorization', `Bearer ${authorToken}`)).body.data;
    expect(released.status).toBe(DocumentStatus.EFFECTIVE);
    expect(released.effectiveVersion).toMatchObject({ id: versionId, effectiveDate: planned });
  });

  it('DOC-2: a final approval dated today (or undated) makes the version Effective at once', async () => {
    const { documentId, versionId } = await createDocument('Pest control');
    const instanceId = await submit(documentId, versionId);
    await act(deptHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: await challenge(deptHeadToken), entitySnapshot: {} });
    const today = formatDateInTimezone(new Date(), 'Asia/Kolkata');
    const approved = await act(qaHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: await challenge(qaHeadToken), entitySnapshot: {}, effectiveDate: today });
    expect(approved.status).toBe(HttpStatus.CREATED);
    expect(await versionState(documentId, versionId)).toBe(DocumentVersionState.EFFECTIVE);
  });

  it('PLT-4 / DOC-3 segregation of duties: a review step cannot be reassigned to the version author (who also submitted it)', async () => {
    const { documentId, versionId } = await createDocument('Line clearance for packing');
    const instanceId = await submit(documentId, versionId);
    const authorId = (await request(server()).get(`/api/v1/documents/${documentId}`).set('Authorization', `Bearer ${authorToken}`)).body.data.authorId as string;

    // The author also holds admin rights, so they may reassign — but never to themselves.
    const reassign = await act(authorToken, instanceId, { action: WorkflowAction.REASSIGN, userId: authorId, reason: 'Reviewer away.' });
    expect(reassign.status).toBe(HttpStatus.BAD_REQUEST);
    expect(reassign.body.error.message).toBe('This user wrote or submitted the record, so the step cannot be reassigned to them.');
    expect((await request(server()).get(`/api/v1/workflow/instances/${instanceId}`).set('Authorization', `Bearer ${authorToken}`)).body.data.overrideAssigneeUserId).toBeNull();
  });

  it('PLT-3 / DOC-3 (Iron Rule 4): every approval signature is bound to the version content — the server-built snapshot with the file SHA-256, whatever the browser sends', async () => {
    const { documentId, versionId } = await createDocument('Compressed air sampling');
    const instanceId = await submit(documentId, versionId);
    const forged = { entityType: 'DocumentVersion', entityId: versionId };
    await act(deptHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: await challenge(deptHeadToken), entitySnapshot: forged });
    await act(qaHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: await challenge(qaHeadToken), entitySnapshot: forged });

    const snapshot = await app.get(DocumentsService).buildVersionSignatureSnapshot(tenantId, versionId);
    // The bytes uploaded by createDocument().
    expect((snapshot.file as { sha256: string }).sha256).toBe(createHash('sha256').update(Buffer.from('%PDF-1.7 Compressed air sampling')).digest('hex'));
    expect(snapshot).toMatchObject({ title: 'Compressed air sampling', version: '1.0' });

    const signatures = await request(server())
      .get(`/api/v1/esign/DocumentVersion/${versionId}/signatures`)
      .set('Authorization', `Bearer ${authorToken}`);
    const hashes = (signatures.body.data as Array<{ snapshotHash: string }>).map((signature) => signature.snapshotHash);
    expect(hashes).toEqual([hashEntitySnapshot(snapshot), hashEntitySnapshot(snapshot)]);
    expect(hashes).not.toContain(hashEntitySnapshot(forged));
  });

  it('PLT-4 / DOC-3 / CHG-6: even a user with documents:edit cannot submit a DocumentVersion through the generic workflow endpoint — only the documents module submits it', async () => {
    const { documentId, versionId } = await createDocument('Hold time study protocol');
    // The author holds every permission, documents:edit included.
    const attempt = await request(server())
      .post('/api/v1/workflow/instances/submit')
      .set('Authorization', `Bearer ${authorToken}`)
      .send({ entityType: 'DocumentVersion', entityId: versionId });
    expect(attempt.status).toBe(HttpStatus.BAD_REQUEST);
    expect(attempt.body.error.message).toContain('submitted for approval from their own page');

    // No workflow instance was started and the version is untouched.
    const workflow = await request(server())
      .get(`/api/v1/documents/${documentId}/versions/${versionId}/workflow`)
      .set('Authorization', `Bearer ${authorToken}`);
    expect(workflow.body.data).toBeNull();
    expect(await versionState(documentId, versionId)).toBe(DocumentVersionState.DRAFT);
  });

  it('DOC-7: obsolescence requires a fresh e-signature, hides the document from default search, and retains it auditable', async () => {
    const { documentId, versionId } = await createDocument('Legacy gowning SOP');
    const instanceId = await submit(documentId, versionId);
    const t1 = await challenge(deptHeadToken);
    await act(deptHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: t1, entitySnapshot: {} });
    const t2 = await challenge(qaHeadToken);
    await act(qaHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: t2, entitySnapshot: {} });
    await waitForVersionState(documentId, versionId, DocumentVersionState.EFFECTIVE);

    // Session-only obsolescence attempt (no signing token) is rejected.
    const sessionOnly = await request(server())
      .post(`/api/v1/documents/${documentId}/obsolete`)
      .set('Authorization', `Bearer ${qaHeadToken}`)
      .send({ signingToken: '', reason: 'Replaced by facility SOP-QA-014.' });
    expect([HttpStatus.UNAUTHORIZED, HttpStatus.BAD_REQUEST]).toContain(sessionOnly.status);

    const signingToken = await challenge(qaHeadToken);
    const response = await request(server())
      .post(`/api/v1/documents/${documentId}/obsolete`)
      .set('Authorization', `Bearer ${qaHeadToken}`)
      .send({ signingToken, reason: 'Replaced by facility SOP-QA-014.' });
    expect(response.status).toBe(HttpStatus.CREATED);
    expect(response.body.data.status).toBe(DocumentStatus.OBSOLETE);

    // Excluded from user-facing search by default…
    const defaultList = await request(server())
      .get('/api/v1/documents?search=gowning')
      .set('Authorization', `Bearer ${authorToken}`);
    expect(defaultList.body.data).toHaveLength(0);
    // …but retained and reachable when explicitly included (auditors).
    const withObsolete = await request(server())
      .get('/api/v1/documents?search=gowning&includeObsolete=true')
      .set('Authorization', `Bearer ${authorToken}`);
    expect(withObsolete.body.data).toHaveLength(1);

    const signatures = await request(server())
      .get(`/api/v1/esign/Document/${documentId}/signatures`)
      .set('Authorization', `Bearer ${authorToken}`);
    expect((signatures.body.data as Array<{ meaning: string }>).some((s) => s.meaning === SignatureMeaning.QA_DISPOSITION)).toBe(true);
  });

  it('DOC-7: the final approval of a version of an obsolete document is refused before it is signed', async () => {
    const { documentId, versionId: v1 } = await createDocument('Bioburden testing');
    const v1Instance = await submit(documentId, v1);
    await act(deptHeadToken, v1Instance, { action: WorkflowAction.APPROVE, signingToken: await challenge(deptHeadToken), entitySnapshot: {} });
    await act(qaHeadToken, v1Instance, { action: WorkflowAction.APPROVE, signingToken: await challenge(qaHeadToken), entitySnapshot: {} });
    expect(await versionState(documentId, v1)).toBe(DocumentVersionState.EFFECTIVE);

    const revision = await request(server())
      .post(`/api/v1/documents/${documentId}/versions`)
      .set('Authorization', `Bearer ${authorToken}`)
      .field('bump', 'major')
      .field('changeSummary', 'New method.')
      .attach('file', Buffer.from('%PDF-1.7 Bioburden testing v2'), { filename: 'sop-v2.pdf', contentType: 'application/pdf' });
    const v2 = revision.body.data.id as string;
    const v2Instance = await submit(documentId, v2);
    await act(deptHeadToken, v2Instance, { action: WorkflowAction.APPROVE, signingToken: await challenge(deptHeadToken), entitySnapshot: {} });
    // The document was obsoleted while 2.0 was in approval (possible before obsolescence was
    // refused for documents with a revision in progress).
    await app.get<Model<DocumentVersionDocument>>(getModelToken(DocumentVersion.name)).updateOne({ _id: v1 }, { $set: { state: DocumentVersionState.OBSOLETE } });

    const finalApproval = await act(qaHeadToken, v2Instance, { action: WorkflowAction.APPROVE, signingToken: await challenge(qaHeadToken), entitySnapshot: {} });
    expect(finalApproval.status).toBe(HttpStatus.BAD_REQUEST);
    expect(finalApproval.body.error.message).toContain('is obsolete — it cannot be revised or approved again.');

    expect(await versionState(documentId, v2)).toBe(DocumentVersionState.UNDER_APPROVAL);
    const signatures = await request(server())
      .get(`/api/v1/esign/DocumentVersion/${v2}/signatures`)
      .set('Authorization', `Bearer ${authorToken}`);
    expect((signatures.body.data as Array<{ meaning: string }>).map((signature) => signature.meaning)).toEqual([SignatureMeaning.REVIEWED_BY]);
  });

  it('DOC-3 / DOC-7: the author withdraws a version under review back to Draft — reason required, audited, out of the reviewer\'s queue — which lets the document be obsoleted', async () => {
    const { documentId, versionId: v1 } = await createDocument('Disinfectant rotation');
    const v1Instance = await submit(documentId, v1);
    await act(deptHeadToken, v1Instance, { action: WorkflowAction.APPROVE, signingToken: await challenge(deptHeadToken), entitySnapshot: {} });
    await act(qaHeadToken, v1Instance, { action: WorkflowAction.APPROVE, signingToken: await challenge(qaHeadToken), entitySnapshot: {} });
    const revision = await request(server())
      .post(`/api/v1/documents/${documentId}/versions`)
      .set('Authorization', `Bearer ${authorToken}`)
      .field('bump', 'major')
      .field('changeSummary', 'New disinfectant.')
      .attach('file', Buffer.from('%PDF-1.7 Disinfectant rotation v2'), { filename: 'sop-v2.pdf', contentType: 'application/pdf' });
    const v2 = revision.body.data.id as string;
    await submit(documentId, v2);

    const obsolete = () =>
      challenge(qaHeadToken).then((signingToken) =>
        request(server()).post(`/api/v1/documents/${documentId}/obsolete`).set('Authorization', `Bearer ${qaHeadToken}`).send({ signingToken, reason: 'Product discontinued.' }),
      );
    expect((await obsolete()).status).toBe(HttpStatus.BAD_REQUEST);

    const withdraw = (token: string, body: Record<string, unknown>) =>
      request(server()).post(`/api/v1/documents/${documentId}/versions/${v2}/withdraw`).set('Authorization', `Bearer ${token}`).send(body);
    expect((await withdraw(authorToken, {})).status).toBe(HttpStatus.BAD_REQUEST);
    // QA Head holds documents:approve but not documents:edit.
    expect((await withdraw(qaHeadToken, { reason: 'x' })).status).toBe(HttpStatus.FORBIDDEN);
    const withdrawn = await withdraw(authorToken, { reason: 'Product is being discontinued.' });
    expect(withdrawn.status).toBe(HttpStatus.CREATED);
    expect(await versionState(documentId, v2)).toBe(DocumentVersionState.DRAFT);

    const reviewerTasks = await request(server()).get('/api/v1/workflow/my-pending-tasks').set('Authorization', `Bearer ${deptHeadToken}`);
    expect((reviewerTasks.body.data as Array<{ entityId: string }>).some((task) => task.entityId === v2)).toBe(false);
    const history = await request(server()).get(`/api/v1/audit/Document/${documentId}/history?limit=50`).set('Authorization', `Bearer ${authorToken}`);
    expect((history.body.data as Array<{ reason: string | null }>).some((event) => event.reason === 'Withdrawn: Product is being discontinued.')).toBe(true);

    await request(server())
      .post(`/api/v1/documents/${documentId}/versions/${v2}/cancel`)
      .set('Authorization', `Bearer ${authorToken}`)
      .send({ reason: 'Not needed.' })
      .expect(HttpStatus.CREATED);
    expect((await obsolete()).status).toBe(HttpStatus.CREATED);
  });

  it('DOC-6: reaffirm is e-signed, bumps a minor version sharing the same immutable file, and resets the review clock', async () => {
    const { documentId, versionId } = await createDocument('Water system monitoring SOP');
    const instanceId = await submit(documentId, versionId);
    const t1 = await challenge(deptHeadToken);
    await act(deptHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: t1, entitySnapshot: {} });
    const t2 = await challenge(qaHeadToken);
    await act(qaHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: t2, entitySnapshot: {} });
    await waitForVersionState(documentId, versionId, DocumentVersionState.EFFECTIVE);

    const before = await request(server())
      .get(`/api/v1/documents/${documentId}`)
      .set('Authorization', `Bearer ${authorToken}`);
    const reviewDateBefore = before.body.data.nextReviewDate as string;

    const signingToken = await challenge(qaHeadToken);
    const response = await request(server())
      .post(`/api/v1/documents/${documentId}/review/reaffirm`)
      .set('Authorization', `Bearer ${qaHeadToken}`)
      .send({ signingToken, note: 'Annual review 2026 — no process changes.' });
    expect(response.status).toBe(HttpStatus.CREATED);

    const after = response.body.data;
    expect(after.status).toBe(DocumentStatus.EFFECTIVE);
    expect(after.effectiveVersion.versionLabel).toBe('1.1');
    expect(after.effectiveVersion.changeSummary).toContain('reaffirmed');
    expect(new Date(after.nextReviewDate as string).getTime()).toBeGreaterThan(new Date(reviewDateBefore).getTime());

    const versions = await request(server())
      .get(`/api/v1/documents/${documentId}/versions`)
      .set('Authorization', `Bearer ${authorToken}`);
    const v10 = (versions.body.data as Array<{ versionLabel: string; state: string }>).find((v) => v.versionLabel === '1.0');
    expect(v10!.state).toBe(DocumentVersionState.SUPERSEDED);
  });

  it('PLT-4: the reviewer\'s pending task names the document version by number, version and title; the label resolves only inside the caller\'s tenant', async () => {
    const { documentId, versionId } = await createDocument('Calibration of balances');
    const docNumber = (await request(server()).get(`/api/v1/documents/${documentId}`).set('Authorization', `Bearer ${authorToken}`)).body.data.docNumber as string;
    await submit(documentId, versionId);

    const tasks = await request(server()).get('/api/v1/workflow/my-pending-tasks').set('Authorization', `Bearer ${deptHeadToken}`);
    const task = (tasks.body.data as Array<{ entityType: string; entityId: string; entityLabel: string | null }>).find((t) => t.entityId === versionId);
    expect(task).toMatchObject({ entityType: 'DocumentVersion', entityLabel: `${docNumber} v1.0 — Calibration of balances` });

    const registry = app.get(WorkflowEntityLabelRegistry);
    const refs = [{ entityType: 'DocumentVersion', entityId: versionId }];
    expect((await registry.resolve(tenantId, refs)).get(`DocumentVersion:${versionId}`)).toBe(`${docNumber} v1.0 — Calibration of balances`);
    // Iron Rule 5: another tenant asking for the same id gets nothing back.
    expect((await registry.resolve(new mongoose.Types.ObjectId().toString(), refs)).size).toBe(0);
  });

  it("PLT-4: an old approval whose record is not a real document version does not break anyone's pending-task list", async () => {
    const { documentId, versionId } = await createDocument('Line clearance');
    await submit(documentId, versionId);
    const instanceModel = app.get<Model<WorkflowInstanceDocument>>(getModelToken(WorkflowInstance.name));
    const real = await instanceModel.findOne({ tenantId, entityType: 'DocumentVersion', entityId: versionId }).lean();
    const copy: Record<string, unknown> = { ...real! };
    delete copy._id;
    // Such instances could be created through the generic submit endpoint before it refused bound types.
    await instanceModel.create({ ...copy, entityId: 'doc-42' });

    const tasks = await request(server()).get('/api/v1/workflow/my-pending-tasks').set('Authorization', `Bearer ${deptHeadToken}`);
    expect(tasks.status).toBe(HttpStatus.OK);
    expect((tasks.body.data as Array<{ entityId: string }>).some((t) => t.entityId === versionId)).toBe(true);
  });

  it('PLT-6: the reviewer\'s task notification names the document version by type, number, version and title', async () => {
    const { documentId, versionId } = await createDocument('Line clearance');
    const docNumber = (await request(server()).get(`/api/v1/documents/${documentId}`).set('Authorization', `Bearer ${authorToken}`)).body.data.docNumber as string;
    await submit(documentId, versionId);

    let notification: { title: string; body: string; entityId: string } | undefined;
    for (let attempt = 0; attempt < 30 && !notification; attempt++) {
      const response = await request(server()).get('/api/v1/notifications?limit=50').set('Authorization', `Bearer ${deptHeadToken}`);
      notification = (response.body.data as Array<{ title: string; body: string; entityId: string }>).find((n) => n.entityId === versionId);
      if (!notification) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(notification?.title).toBe(`Approval task: Document version ${docNumber} v1.0 — Line clearance`);
    expect(notification?.body).toContain('Dept Head Review');
  });

  it('PLT-3: over HTTP, an e-signed action needs a signing token and that token works only once', async () => {
    const { documentId, versionId } = await createDocument('Purified water sampling');
    const instanceId = await submit(documentId, versionId);
    const t1 = await challenge(deptHeadToken);
    await act(deptHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: t1, entitySnapshot: {} });
    const t2 = await challenge(qaHeadToken);
    await act(qaHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: t2, entitySnapshot: {} });
    await waitForVersionState(documentId, versionId, DocumentVersionState.EFFECTIVE);
    const reaffirm = (signingToken: string | undefined) =>
      request(server())
        .post(`/api/v1/documents/${documentId}/review/reaffirm`)
        .set('Authorization', `Bearer ${qaHeadToken}`)
        .send({ signingToken, note: 'Periodic review — no changes.' });

    // A valid session alone does not sign (Iron Rule 4).
    expect((await reaffirm(undefined)).status).toBe(HttpStatus.UNAUTHORIZED);

    const signingToken = await challenge(qaHeadToken);
    const first = await reaffirm(signingToken);
    expect(first.status).toBe(HttpStatus.CREATED);
    expect(first.body.data.effectiveVersion.versionLabel).toBe('1.1');

    // Replaying the same token is refused and nothing is signed a second time.
    expect((await reaffirm(signingToken)).status).toBe(HttpStatus.UNAUTHORIZED);
    const after = await request(server()).get(`/api/v1/documents/${documentId}`).set('Authorization', `Bearer ${authorToken}`);
    expect(after.body.data.effectiveVersion.versionLabel).toBe('1.1');
  });
  it("TRN-3 / CHG-5 / PLT-6: an update that never arrived is put right by the daily re-send — Training's target and assignment and Quality's copy of the version come back", async () => {
    const { documentId, versionId } = await createDocument('Hand hygiene');
    const deptHeadRole = await app.get<Model<RoleDocument>>(getModelToken(Role.name)).findOne({ tenantId, name: 'Dept Head' });
    await request(server())
      .patch(`/api/v1/documents/${documentId}/distribution`)
      .set('Authorization', `Bearer ${authorToken}`)
      .send({ roleIds: [deptHeadRole!._id.toString()], departmentIds: [] })
      .expect(HttpStatus.OK);
    const instanceId = await submit(documentId, versionId);
    await act(deptHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: await challenge(deptHeadToken), entitySnapshot: {} });
    await act(qaHeadToken, instanceId, { action: WorkflowAction.APPROVE, signingToken: await challenge(qaHeadToken), entitySnapshot: {} });
    expect(await versionState(documentId, versionId)).toBe(DocumentVersionState.EFFECTIVE);

    const targets = app.get<Model<DocumentTrainingTargetDocument>>(getModelToken(DocumentTrainingTarget.name));
    const assignments = app.get<Model<TrainingAssignmentDocument>>(getModelToken(TrainingAssignment.name));
    const versionCopies = app.get<Model<DocumentVersionMirrorDocument>>(getModelToken(DocumentVersionMirror.name));
    // Simulate the events that were lost: Training never heard of the document, Quality never
    // heard of the version.
    await targets.deleteMany({ tenantId, documentId });
    await assignments.deleteMany({ tenantId, documentId });
    await versionCopies.deleteMany({ tenantId, documentId });

    await app.get(DocumentsService).republishForMirrors(tenantId);

    expect(await targets.findOne({ tenantId, documentId }).lean()).toMatchObject({ effectiveVersionId: versionId });
    const repaired = await assignments.find({ tenantId, documentId }).lean();
    expect(repaired.map((assignment) => [assignment.versionId, assignment.status])).toEqual([[versionId, 'pending']]);
    expect(await versionCopies.findOne({ tenantId, versionId }).lean()).toMatchObject({ state: DocumentVersionState.EFFECTIVE, documentId });

    // Sending it all again changes nothing.
    await app.get(DocumentsService).republishForMirrors(tenantId);
    expect(await assignments.countDocuments({ tenantId, documentId })).toBe(1);
  });
});
