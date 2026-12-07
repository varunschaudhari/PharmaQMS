import { HttpStatus, INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { AuditAction, QualificationResult, QualificationType, SignatureMeaning, WorkflowAction } from '@pharmaqms/shared';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Model } from 'mongoose';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { AppModule } from '../../../app.module';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { AuditEvent, AuditEventDocument } from '../../../platform/audit/schemas/audit-event.schema';
import { Role, RoleDocument } from '../../../platform/auth/schemas/role.schema';
import { User, UserDocument } from '../../../platform/auth/schemas/user.schema';
import { NumberingScheme, NumberingSchemeDocument } from '../../../platform/numbering/schemas/numbering-scheme.schema';
import { QrService } from '../../../platform/qr/qr.service';
import { Department, DepartmentDocument } from '../../../platform/tenant/schemas/department.schema';
import { Tenant, TenantDocument } from '../../../platform/tenant/schemas/tenant.schema';
import { WorkflowEntityLabelRegistry } from '../../../platform/workflow/workflow-entity-label.registry';
import { WorkflowExcludedApproversRegistry } from '../../../platform/workflow/workflow-excluded-approvers.registry';
import { hashEntitySnapshot } from '../../../platform/esign/snapshot-hash.util';
import { ChangeRequestWorkflowBinding } from '../quality-workflow.bindings';
import { ChangeRequestService } from '../change-request.service';
import { ChangeRequestMirror, ChangeRequestMirrorDocument } from '../../documents/schemas/change-request-mirror.schema';
import { QualificationMirror, QualificationMirrorDocument } from '../mirrors/qualification-mirror.schema';
import { RecordDirectoryService } from '../mirrors/record-directory.service';

const PASSWORD = 'Correct1!';

describe('CHG-1 to CHG-9 Change Control HTTP surface', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let storageDir: string;
  let auditModel: Model<AuditEventDocument>;
  let recordDirectory: RecordDirectoryService;
  let tenantId: string;
  let departmentId: string;
  let equipmentId: string;
  let assessorId: string;
  let ownerId: string;
  let initiatorToken: string;
  let qaToken: string;
  let siteToken: string;
  let assessorToken: string;
  let ownerToken: string;
  let otherTenantToken: string;
  let otherTenantId: string;
  let raiserToken: string;
  let otherRaiserToken: string;
  let engineerToken: string;
  let qualificationMirror: Model<QualificationMirrorDocument>;

  const server = () => app.getHttpServer();
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const cr = (path = '') => `/api/v1/quality/change-requests${path}`;

  async function login(tenant: string, email: string): Promise<string> {
    const response = await request(server()).post('/api/v1/auth/login').send({ tenantId: tenant, email, password: PASSWORD });
    return response.body.data.tokens.accessToken as string;
  }

  async function challenge(token: string): Promise<string> {
    const response = await request(server()).post('/api/v1/esign/challenge').set(auth(token)).send({ credential: PASSWORD });
    return response.body.data.signingToken as string;
  }

  async function poll<T>(read: () => Promise<T>, done: (value: T) => boolean, what: string): Promise<T> {
    let last: T = await read();
    for (let attempt = 0; attempt < 40 && !done(last); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      last = await read();
    }
    if (!done(last)) throw new Error(`Timed out waiting for ${what}`);
    return last;
  }

  async function act(token: string, entityId: string, body: Record<string, unknown>): Promise<void> {
    const tasks = await poll(
      async () => (await request(server()).get('/api/v1/workflow/my-pending-tasks').set(auth(token))).body.data as Array<{ id: string; entityId: string }>,
      (list) => list.some((task) => task.entityId === entityId),
      `a workflow task for ${entityId}`,
    );
    const instanceId = tasks.find((task) => task.entityId === entityId)!.id;
    const response = await request(server()).post(`/api/v1/workflow/instances/${instanceId}/act`).set(auth(token)).send(body);
    expect(response.status).toBe(HttpStatus.CREATED);
  }

  async function approve(token: string, entityId: string): Promise<void> {
    await act(token, entityId, { action: WorkflowAction.APPROVE, signingToken: await challenge(token), entitySnapshot: { entityId } });
  }

  async function getChange(id: string, token = qaToken) {
    return (await request(server()).get(cr(`/${id}`)).set(auth(token))).body.data;
  }

  async function waitForStatus(id: string, status: string) {
    return poll(() => getChange(id), (change) => change?.status === status, `${id} to reach ${status}`);
  }

  async function signAllAssessments(id: string): Promise<void> {
    const change = await getChange(id);
    for (const row of change.impactAssessments as Array<{ id: string }>) {
      const response = await request(server())
        .post(cr(`/${id}/assessments/${row.id}`))
        .set(auth(assessorToken))
        .send({ signingToken: await challenge(assessorToken), impact: true, notes: 'Procedure and HMI training affected.' });
      expect(response.status).toBe(HttpStatus.CREATED);
    }
  }

  async function assignAssessor(id: string): Promise<void> {
    const change = await getChange(id);
    const response = await request(server())
      .post(cr(`/${id}/assessors`))
      .set(auth(qaToken))
      .send({ assignments: (change.impactAssessments as Array<{ id: string }>).map((row) => ({ assessmentId: row.id, assessorUserId: assessorId })) });
    expect(response.status).toBe(HttpStatus.CREATED);
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri();
    storageDir = mkdtempSync(join(tmpdir(), 'pharmaqms-chg-e2e-'));
    process.env.FILE_STORAGE_DIR = storageDir;

    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    auditModel = moduleFixture.get(getModelToken(AuditEvent.name));
    recordDirectory = moduleFixture.get(RecordDirectoryService);
    qualificationMirror = moduleFixture.get(getModelToken(QualificationMirror.name));
    const roleModel = moduleFixture.get<Model<RoleDocument>>(getModelToken(Role.name));
    const userModel = moduleFixture.get<Model<UserDocument>>(getModelToken(User.name));
    const departmentModel = moduleFixture.get<Model<DepartmentDocument>>(getModelToken(Department.name));
    const schemeModel = moduleFixture.get<Model<NumberingSchemeDocument>>(getModelToken(NumberingScheme.name));
    const tenantModel = moduleFixture.get<Model<TenantDocument>>(getModelToken(Tenant.name));
    const qrService = moduleFixture.get(QrService);
    const passwordHash = await bcrypt.hash(PASSWORD, 10);

    // CHG-6: SOPs are under change control; CHG-2: two impacted functions.
    const tenant = await tenantModel.create({
      name: 'Change Pharma',
      slug: 'change-pharma',
      settings: { changeControlDocTypes: ['sop'], changeImpactFunctions: ['Quality Assurance', 'Production'] },
    });
    tenantId = tenant._id.toString();

    const initiatorRole = await roleModel.create({
      tenantId,
      name: 'Dept Head',
      permissions: ['change_control:view', 'change_control:create', 'change_control:edit', 'documents:view', 'documents:create', 'documents:edit'],
    });
    const qaRole = await roleModel.create({
      tenantId,
      name: 'QA Head',
      permissions: ['change_control:view', 'change_control:review', 'change_control:approve', 'admin:create', 'documents:view', 'documents:approve'],
    });
    const siteRole = await roleModel.create({ tenantId, name: 'Site Head', permissions: ['change_control:view'] });
    const plainRole = await roleModel.create({ tenantId, name: 'Operator', permissions: [] });
    // May raise a change but not edit other people's (PLT-1 initiator branch).
    const raiserRole = await roleModel.create({ tenantId, name: 'Supervisor', permissions: ['change_control:create'] });
    const engineerRole = await roleModel.create({ tenantId, name: 'Engineer', permissions: ['equipment:view', 'equipment:create', 'equipment:edit'] });
    await userModel.create({ tenantId, email: 'initiator@example.com', fullName: 'Indu Initiator', passwordHash, roleId: initiatorRole._id });
    await userModel.create({ tenantId, email: 'qa@example.com', fullName: 'Quinn Qahead', passwordHash, roleId: qaRole._id });
    await userModel.create({ tenantId, email: 'site@example.com', fullName: 'Sita Sitehead', passwordHash, roleId: siteRole._id });
    assessorId = (await userModel.create({ tenantId, email: 'assessor@example.com', fullName: 'Asha Assessor', passwordHash, roleId: plainRole._id }))._id.toString();
    ownerId = (await userModel.create({ tenantId, email: 'owner@example.com', fullName: 'Oren Owner', passwordHash, roleId: plainRole._id }))._id.toString();
    await userModel.create({ tenantId, email: 'raiser@example.com', fullName: 'Rhea Raiser', passwordHash, roleId: raiserRole._id });
    await userModel.create({ tenantId, email: 'raiser2@example.com', fullName: 'Ravi Raiser', passwordHash, roleId: raiserRole._id });
    await userModel.create({ tenantId, email: 'engineer@example.com', fullName: 'Eddie Engineer', passwordHash, roleId: engineerRole._id });

    departmentId = (await departmentModel.create({ tenantId, name: 'Quality Assurance', code: 'QA' }))._id.toString();
    await schemeModel.create({ tenantId, entityType: 'CHANGE_REQUEST', prefix: 'CC', useDepartmentToken: false, paddingWidth: 4, yearlyReset: false });
    await schemeModel.create({ tenantId, entityType: 'SOP', prefix: 'SOP', useDepartmentToken: true, paddingWidth: 3, yearlyReset: false });
    await schemeModel.create({ tenantId, entityType: 'EQUIPMENT', prefix: 'EQP', useDepartmentToken: false, paddingWidth: 4, yearlyReset: false });

    equipmentId = new mongoose.Types.ObjectId().toString();
    await qrService.getOrCreateForEntity(tenantId, { entityType: 'Equipment', entityId: equipmentId, entityCode: 'EQP-0009', entityName: 'Fluid bed dryer' });

    const other = await tenantModel.create({ name: 'Other Pharma', slug: 'other-pharma-chg' });
    otherTenantId = other._id.toString();
    const otherRole = await roleModel.create({ tenantId: other._id, name: 'QA Head', permissions: ['change_control:view', 'change_control:edit', 'change_control:review'] });
    await userModel.create({ tenantId: other._id, email: 'other@example.com', fullName: 'Other QA', passwordHash, roleId: otherRole._id });

    initiatorToken = await login(tenantId, 'initiator@example.com');
    qaToken = await login(tenantId, 'qa@example.com');
    siteToken = await login(tenantId, 'site@example.com');
    assessorToken = await login(tenantId, 'assessor@example.com');
    ownerToken = await login(tenantId, 'owner@example.com');
    otherTenantToken = await login(other._id.toString(), 'other@example.com');
    raiserToken = await login(tenantId, 'raiser@example.com');
    otherRaiserToken = await login(tenantId, 'raiser2@example.com');
    engineerToken = await login(tenantId, 'engineer@example.com');

    // CHG-3: minor → QA Head; major → QA Head then Site Head. DOC-3: a one-step SOP approval.
    const step = (name: string, roleId: unknown, rejectToStepIndex: number | null = null) => ({
      name,
      roleId: String(roleId),
      signatureMeaning: SignatureMeaning.APPROVED_BY,
      rejectToStepIndex,
    });
    for (const template of [
      { entityType: 'ChangeRequest:minor', name: 'Minor change', steps: [step('QA Head', qaRole._id)] },
      { entityType: 'ChangeRequest:major', name: 'Major change', steps: [step('QA Head', qaRole._id), step('Site Head', siteRole._id, 0)] },
      { entityType: 'DocumentVersion', name: 'SOP approval', steps: [step('QA Head', qaRole._id)] },
    ]) {
      await request(server()).post('/api/v1/workflow/templates').set(auth(qaToken)).send(template).expect(HttpStatus.CREATED);
    }
  }, 120000);

  afterAll(async () => {
    await app.close();
    await mongod.stop();
    rmSync(storageDir, { recursive: true, force: true });
  });

  let changeId: string;

  it('CHG-1: an initiator raises a numbered change request linking equipment that will need requalification', async () => {
    const response = await request(server())
      .post(cr())
      .set(auth(initiatorToken))
      .send({
        title: 'Replace dryer inlet filter housing',
        description: 'Swap the cracked housing for the new model and update SOP for filter change.',
        justification: 'Cracked housing found during PM; supplier discontinued the old model.',
        changeType: 'equipment',
        duration: 'permanent',
        proposedImplementationDate: '2027-01-15',
        links: [{ entityType: 'Equipment', entityId: equipmentId, requalificationRequired: true }],
      });
    expect(response.status).toBe(HttpStatus.CREATED);
    changeId = response.body.data.id;
    expect(response.body.data).toMatchObject({ changeNumber: 'CC-0001', status: 'draft', initiatorName: 'Indu Initiator' });
    expect(response.body.data.links).toEqual([
      expect.objectContaining({ entityType: 'Equipment', entityCode: 'EQP-0009', requalificationRequired: true, requalifiedOn: null }),
    ]);
    expect(await auditModel.countDocuments({ tenantId, entityType: 'ChangeRequest', entityId: changeId, action: AuditAction.CREATE })).toBe(1);
  });

  it('CHG-1: unknown links and missing justification are rejected; raising needs change_control:create', async () => {
    const base = { title: 'X', description: 'Y', changeType: 'process', duration: 'temporary', proposedImplementationDate: '2027-01-15' };
    expect((await request(server()).post(cr()).set(auth(initiatorToken)).send(base)).status).toBe(HttpStatus.BAD_REQUEST);
    const unknownLink = await request(server())
      .post(cr())
      .set(auth(initiatorToken))
      .send({ ...base, justification: 'Z', links: [{ entityType: 'Equipment', entityId: new mongoose.Types.ObjectId().toString() }] });
    expect(unknownLink.status).toBe(HttpStatus.BAD_REQUEST);
    expect((await request(server()).post(cr()).set(auth(ownerToken)).send({ ...base, justification: 'Z' })).status).toBe(HttpStatus.FORBIDDEN);
  });

  it('CHG-4: an invalid transition (starting implementation of a draft) is rejected', async () => {
    expect((await request(server()).post(cr(`/${changeId}/start-implementation`)).set(auth(initiatorToken))).status).toBe(HttpStatus.BAD_REQUEST);
  });

  it('CHG-4: implementation tasks can be planned before approval', async () => {
    const response = await request(server())
      .post(cr(`/${changeId}/tasks`))
      .set(auth(initiatorToken))
      .send({ description: 'Install new housing and leak-test', ownerUserId: ownerId, dueDate: '2027-01-20' });
    expect(response.status).toBe(HttpStatus.CREATED);
    expect(response.body.data.tasks).toHaveLength(1);
  });

  it('CHG-2: submission creates one assessment per configured function; only reviewers assign assessors', async () => {
    const submitted = await request(server()).post(cr(`/${changeId}/submit-assessment`)).set(auth(initiatorToken));
    expect(submitted.status).toBe(HttpStatus.CREATED);
    expect(submitted.body.data.status).toBe('impact_assessment');
    expect(submitted.body.data.impactAssessments.map((row: { function: string }) => row.function)).toEqual(['Quality Assurance', 'Production']);

    const denied = await request(server())
      .post(cr(`/${changeId}/assessors`))
      .set(auth(initiatorToken))
      .send({ assignments: [{ assessmentId: submitted.body.data.impactAssessments[0].id, assessorUserId: assessorId }] });
    expect(denied.status).toBe(HttpStatus.FORBIDDEN);
    await assignAssessor(changeId);
  });

  it('CHG-2 / Iron Rule 4: only the assigned assessor signs a function ("Reviewed by")', async () => {
    const change = await getChange(changeId);
    const rowId = change.impactAssessments[0].id;
    const intruder = await request(server())
      .post(cr(`/${changeId}/assessments/${rowId}`))
      .set(auth(ownerToken))
      .send({ signingToken: await challenge(ownerToken), impact: false, notes: 'No impact.' });
    expect(intruder.status).toBe(HttpStatus.FORBIDDEN);
    const unsigned = await request(server()).post(cr(`/${changeId}/assessments/${rowId}`)).set(auth(assessorToken)).send({ impact: true, notes: 'x' });
    expect(unsigned.status).toBe(HttpStatus.UNAUTHORIZED);

    await signAllAssessments(changeId);
    const signatures = await request(server()).get(`/api/v1/esign/ChangeRequest/${changeId}/signatures`).set(auth(qaToken));
    expect(signatures.body.data.filter((s: { meaning: string }) => s.meaning === SignatureMeaning.REVIEWED_BY)).toHaveLength(2);
  });

  it('CHG-3: approval needs a risk classification; a minor change goes to the minor template and a rejection returns it with the comment', async () => {
    expect((await request(server()).post(cr(`/${changeId}/submit-approval`)).set(auth(qaToken))).status).toBe(HttpStatus.BAD_REQUEST);
    await request(server()).post(cr(`/${changeId}/risk`)).set(auth(qaToken)).send({ risk: 'minor', rationale: 'Like-for-like.' }).expect(HttpStatus.CREATED);
    const submitted = await request(server()).post(cr(`/${changeId}/submit-approval`)).set(auth(qaToken));
    expect(submitted.status).toBe(HttpStatus.CREATED);
    expect(submitted.body.data.status).toBe('pending_approval');

    await act(qaToken, changeId, { action: WorkflowAction.REJECT, comment: 'Not like-for-like: the new housing changes airflow — classify as major.' });
    const rejected = await waitForStatus(changeId, 'rejected');
    expect(rejected.rejectionComment).toContain('classify as major');
  });

  it('CHG-3: after revision and reassessment, a major change follows the two-step major template to Approved', async () => {
    await request(server()).post(cr(`/${changeId}/revise`)).set(auth(initiatorToken)).expect(HttpStatus.CREATED);
    const resubmitted = await request(server()).post(cr(`/${changeId}/submit-assessment`)).set(auth(initiatorToken));
    expect(resubmitted.body.data.impactAssessments.every((row: { assessedAt: string | null }) => row.assessedAt === null)).toBe(true);
    await assignAssessor(changeId);
    await signAllAssessments(changeId);
    await request(server()).post(cr(`/${changeId}/risk`)).set(auth(qaToken)).send({ risk: 'major', rationale: 'Airflow change.' }).expect(HttpStatus.CREATED);
    await request(server()).post(cr(`/${changeId}/submit-approval`)).set(auth(qaToken)).expect(HttpStatus.CREATED);

    await approve(qaToken, changeId);
    expect((await getChange(changeId)).status).toBe('pending_approval'); // still needs the Site Head
    await approve(siteToken, changeId);
    // CHG-3 / PLT-4: approved within the final approval request itself — no background sync.
    const approved = await getChange(changeId);
    expect(approved.status).toBe('approved');
    expect(approved.approvedAt).not.toBeNull();
    // PLT-3 (Iron Rule 4): both approvals sign the change, its assessments and risk as stored on the server.
    const changeSnapshot = await app.get(ChangeRequestWorkflowBinding).buildSignatureSnapshot(tenantId, changeId);
    expect(changeSnapshot).toMatchObject({ changeId, riskClassification: 'major', riskRationale: 'Airflow change.' });
    const approvals = ((await request(server()).get(`/api/v1/esign/ChangeRequest/${changeId}/signatures`).set(auth(qaToken))).body.data as Array<{ meaning: string; snapshotHash: string; signedAt: string }>)
      .filter((signature) => signature.meaning === SignatureMeaning.APPROVED_BY)
      .sort((a, b) => (a.signedAt < b.signedAt ? 1 : -1))
      .slice(0, 2);
    expect(approvals.map((signature) => signature.snapshotHash)).toEqual([hashEntitySnapshot(changeSnapshot), hashEntitySnapshot(changeSnapshot)]);
  });

  let documentId: string;
  let versionId: string;

  it('CHG-6: a new SOP version cannot be submitted until it references an approved change request', async () => {
    const created = await request(server())
      .post('/api/v1/documents')
      .set(auth(initiatorToken))
      .field('title', 'Changing the dryer inlet filter')
      .field('docType', 'sop')
      .field('departmentId', departmentId)
      .field('reviewFrequencyMonths', '12')
      .attach('file', Buffer.from('%PDF-1.7 filter SOP'), { filename: 'sop.pdf', contentType: 'application/pdf' });
    expect(created.status).toBe(HttpStatus.CREATED);
    documentId = created.body.data.id;
    versionId = created.body.data.latestVersion.id;

    const blocked = await request(server()).post(`/api/v1/documents/${documentId}/versions/${versionId}/submit`).set(auth(initiatorToken));
    expect(blocked.status).toBe(HttpStatus.BAD_REQUEST);
    expect(blocked.body.error.message).toContain('change control');

    // Documents learns about the approved change request from the Quality module's event.
    const options = await poll(
      async () => (await request(server()).get('/api/v1/documents/change-requests').set(auth(initiatorToken))).body.data as Array<{ changeRequestId: string }>,
      (list) => list.some((option) => option.changeRequestId === changeId),
      'the approved change request in the Documents mirror',
    );
    expect(options[0]).toMatchObject({ changeNumber: 'CC-0001', status: 'approved' });

    const linked = await request(server())
      .post(`/api/v1/documents/${documentId}/versions/${versionId}/change-request`)
      .set(auth(initiatorToken))
      .send({ changeRequestId: changeId });
    expect(linked.status).toBe(HttpStatus.CREATED);
    expect(linked.body.data.changeRequestNumber).toBe('CC-0001');

    await request(server()).post(`/api/v1/documents/${documentId}/versions/${versionId}/submit`).set(auth(initiatorToken)).expect(HttpStatus.CREATED);
  });

  it('CHG-4: the task owner completes the task (evidence first); the change then goes for closure verification', async () => {
    await request(server()).post(cr(`/${changeId}/start-implementation`)).set(auth(initiatorToken)).expect(HttpStatus.CREATED);
    const change = await getChange(changeId);
    const taskId = change.tasks[0].id;

    const noEvidence = await request(server()).post(cr(`/${changeId}/tasks/${taskId}/complete`)).set(auth(ownerToken)).send({ completionNote: 'Done.' });
    expect(noEvidence.status).toBe(HttpStatus.BAD_REQUEST);
    const notOwner = await request(server()).post(cr(`/${changeId}/tasks/${taskId}/complete`)).set(auth(initiatorToken)).send({ completionNote: 'Done.' });
    expect(notOwner.status).toBe(HttpStatus.FORBIDDEN);

    await request(server())
      .post(cr(`/${changeId}/tasks/${taskId}/evidence`))
      .set(auth(ownerToken))
      .attach('file', Buffer.from('%PDF-1.7 leak test'), { filename: 'leak-test.pdf', contentType: 'application/pdf' })
      .expect(HttpStatus.CREATED);
    const done = await request(server()).post(cr(`/${changeId}/tasks/${taskId}/complete`)).set(auth(ownerToken)).send({ completionNote: 'Installed; leak test passed.' });
    expect(done.body.data.tasks[0].status).toBe('completed');

    await request(server()).post(cr(`/${changeId}/submit-closure`)).set(auth(initiatorToken)).expect(HttpStatus.CREATED);
  });

  it('CHG-5 / CHG-8: closure is refused while the linked SOP revision is not Effective and requalification is missing', async () => {
    const refused = await request(server()).post(cr(`/${changeId}/verify-closure`)).set(auth(qaToken)).send({ signingToken: await challenge(qaToken) });
    expect(refused.status).toBe(HttpStatus.BAD_REQUEST);
    expect(refused.body.error.message).toContain('SOP-QA-001 v1.0');
    expect(refused.body.error.message).toContain('EQP-0009');
  });

  it('CHG-5 / CHG-7 / CHG-8: once the SOP is Effective and the dryer requalified, QA closes the change with an e-signature', async () => {
    await approve(qaToken, versionId);
    const withRevision = await poll(
      () => getChange(changeId),
      (change) => change.documentRevisions?.[0]?.state === 'effective',
      'the SOP revision to become Effective in the Quality mirror',
    );
    expect(withRevision.documentRevisions[0]).toMatchObject({ docNumber: 'SOP-QA-001', versionLabel: '1.0' });

    // CHG-7: training completion of the linked version (from Training's events).
    await recordDirectory.applyAssignment({
      tenantId,
      assignmentId: new mongoose.Types.ObjectId().toString(),
      userId: ownerId,
      documentId,
      versionId,
      status: 'completed',
      assignedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
    });
    expect((await getChange(changeId)).documentRevisions[0].training).toEqual({ assigned: 1, completed: 1 });

    // CHG-8: a passing requalification performed after approval (from Equipment's event).
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await recordDirectory.applyQualification({
      tenantId,
      recordId: new mongoose.Types.ObjectId().toString(),
      equipmentId,
      qualificationType: 'oq',
      performedDate: `${tomorrow}T00:00:00.000Z`,
      result: 'pass',
    });

    const denied = await request(server()).post(cr(`/${changeId}/verify-closure`)).set(auth(initiatorToken)).send({ signingToken: await challenge(initiatorToken) });
    expect(denied.status).toBe(HttpStatus.FORBIDDEN);

    const closed = await request(server())
      .post(cr(`/${changeId}/verify-closure`))
      .set(auth(qaToken))
      .send({ signingToken: await challenge(qaToken), comment: 'Implementation verified.' });
    expect(closed.status).toBe(HttpStatus.CREATED);
    expect(closed.body.data.status).toBe('closed');
    expect(closed.body.data.links[0].requalifiedOn).not.toBeNull();
    const signatures = await request(server()).get(`/api/v1/esign/ChangeRequest/${changeId}/signatures`).set(auth(qaToken));
    expect(signatures.body.data.map((s: { meaning: string }) => s.meaning)).toContain(SignatureMeaning.VERIFIED_BY);
  });

  it('CHG-8: the equipment shows "change in progress" only while a change is open', async () => {
    const other = await request(server())
      .post(cr())
      .set(auth(initiatorToken))
      .send({
        title: 'Dryer control software update',
        description: 'Firmware 4.2',
        justification: 'Vendor security fix',
        changeType: 'computerized_system',
        duration: 'permanent',
        proposedImplementationDate: '2027-02-01',
        links: [{ entityType: 'Equipment', entityId: equipmentId }],
      });
    const openFor = `${cr('/open-for')}?entityType=Equipment&entityId=${equipmentId}`;
    // A draft is not yet "in progress"; the closed one no longer is.
    expect((await request(server()).get(openFor).set(auth(ownerToken))).body.data).toEqual([]);
    await request(server()).post(cr(`/${other.body.data.id}/submit-assessment`)).set(auth(initiatorToken)).expect(HttpStatus.CREATED);
    const open = await request(server()).get(openFor).set(auth(ownerToken));
    expect(open.body.data).toEqual([expect.objectContaining({ changeNumber: 'CC-0002', status: 'impact_assessment' })]);
  });

  it('CHG-9: the register lists, ages and exports change requests', async () => {
    const list = await request(server()).get(cr('?changeType=equipment')).set(auth(qaToken));
    expect(list.body.meta.total).toBe(1);
    const ageing = await request(server()).get(cr('/ageing')).set(auth(qaToken));
    expect(ageing.body.data).toMatchObject({ total: 2, open: 1, closed: 1 });
    const csv = await request(server()).get(cr('/export?format=csv')).set(auth(qaToken));
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('CC-0001');
    expect(csv.text).toContain('SOP-QA-001 v1.0');
    expect((await request(server()).get(cr()).set(auth(ownerToken))).status).toBe(HttpStatus.FORBIDDEN);
  });

  it('CHG-5 / PLT-3: the closed change request prints as a PDF record with its signature manifest, for whoever may view it', async () => {
    const parse = (res: request.Response, callback: (error: Error | null, body: Buffer) => void) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => callback(null, Buffer.concat(chunks)));
    };
    const pdf = await request(server()).get(cr(`/${changeId}/record.pdf`)).set(auth(qaToken)).buffer(true).parse(parse);
    expect(pdf.status).toBe(HttpStatus.OK);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['content-disposition']).toContain('CC-0001.pdf');
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    // A task owner (no change-control permissions) may print it; another tenant may not see it.
    expect((await request(server()).get(cr(`/${changeId}/record.pdf`)).set(auth(ownerToken)).buffer(true).parse(parse)).status).toBe(HttpStatus.OK);
    expect((await request(server()).get(cr(`/${changeId}/record.pdf`)).set(auth(otherTenantToken))).status).toBe(HttpStatus.NOT_FOUND);
  }, 60000);

  it('PLT-8 tenant isolation: another tenant cannot read, list or change these change requests', async () => {
    expect((await request(server()).get(cr(`/${changeId}`)).set(auth(otherTenantToken))).status).toBe(HttpStatus.NOT_FOUND);
    expect((await request(server()).get(cr()).set(auth(otherTenantToken))).body.meta.total).toBe(0);
    expect((await request(server()).post(cr(`/${changeId}/risk`)).set(auth(otherTenantToken)).send({ risk: 'minor', rationale: 'x' })).status).toBe(HttpStatus.NOT_FOUND);
  });

  it('PLT-2: the change history records every step, including both approval rounds', async () => {
    const history = await request(server()).get(`/api/v1/audit/ChangeRequest/${changeId}/history?limit=100`).set(auth(qaToken));
    const actions = (history.body.data as Array<{ action: string }>).map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        AuditAction.CREATE,
        AuditAction.CHANGE_TASK_ADDED,
        AuditAction.CHANGE_ASSESSORS_ASSIGNED,
        AuditAction.CHANGE_IMPACT_ASSESSED,
        AuditAction.CHANGE_RISK_CLASSIFIED,
        AuditAction.CHANGE_TASK_COMPLETED,
        AuditAction.CHANGE_CLOSURE_VERIFIED,
        AuditAction.STATUS_CHANGE,
      ]),
    );
    const documentHistory = await auditModel.find({ tenantId, entityType: 'Document', entityId: documentId, action: AuditAction.DOCUMENT_CHANGE_REQUEST_LINKED });
    expect(documentHistory).toHaveLength(1);
  });

  it('CHG-1 / PLT-1: only the initiator or a change_control:edit holder may change a request or move it along', async () => {
    const raised = await request(server())
      .post(cr())
      .set(auth(raiserToken))
      .send({
        title: 'Relabel the granulator control panel',
        description: 'New label layout for the HMI panel.',
        justification: 'Current labels are illegible.',
        changeType: 'equipment',
        duration: 'permanent',
        proposedImplementationDate: '2027-03-01',
      });
    expect(raised.status).toBe(HttpStatus.CREATED);
    const id = raised.body.data.id as string;
    const linkPath = cr(`/${id}/links/Equipment/${equipmentId}`);

    // Every route guarded by the initiator-or-editor check, whatever the request's state.
    const attempts: Array<[string, (token: string) => request.Test]> = [
      ['edit the draft', (token) => request(server()).patch(cr(`/${id}`)).set(auth(token)).send({ title: 'Changed by someone else' })],
      ['add a link', (token) => request(server()).post(cr(`/${id}/links`)).set(auth(token)).send({ entityType: 'Equipment', entityId: equipmentId })],
      ['flag requalification', (token) => request(server()).patch(linkPath).set(auth(token)).send({ requalificationRequired: true })],
      ['remove a link', (token) => request(server()).delete(linkPath).set(auth(token))],
      ['cancel', (token) => request(server()).post(cr(`/${id}/cancel`)).set(auth(token)).send({ reason: 'Not mine to cancel.' })],
      ['submit for assessment', (token) => request(server()).post(cr(`/${id}/submit-assessment`)).set(auth(token))],
      ['revise', (token) => request(server()).post(cr(`/${id}/revise`)).set(auth(token))],
      ['start implementation', (token) => request(server()).post(cr(`/${id}/start-implementation`)).set(auth(token))],
      ['submit for closure', (token) => request(server()).post(cr(`/${id}/submit-closure`)).set(auth(token))],
    ];
    // Ravi can raise changes but did not raise this one; Sita only views; Oren has no change-control permission.
    for (const token of [otherRaiserToken, siteToken, ownerToken]) {
      for (const [what, attempt] of attempts) {
        const response = await attempt(token);
        expect({ what, status: response.status }).toEqual({ what, status: HttpStatus.FORBIDDEN });
      }
    }
    expect(await auditModel.countDocuments({ tenantId, entityType: 'ChangeRequest', entityId: id, action: { $ne: AuditAction.CREATE } })).toBe(0);

    // Rhea holds only change_control:create, yet as the initiator she may work on her own request.
    const edited = await request(server()).patch(cr(`/${id}`)).set(auth(raiserToken)).send({ title: 'Relabel the granulator HMI panel' });
    expect(edited.status).toBe(HttpStatus.OK);
    expect(edited.body.data.title).toBe('Relabel the granulator HMI panel');
    const linked = await request(server()).post(cr(`/${id}/links`)).set(auth(raiserToken)).send({ entityType: 'Equipment', entityId: equipmentId });
    expect(linked.status).toBe(HttpStatus.CREATED);
    const cancelled = await request(server()).post(cr(`/${id}/cancel`)).set(auth(raiserToken)).send({ reason: 'Folded into a wider HMI change.' });
    expect(cancelled.body.data.status).toBe('cancelled');
  });

  it('CHG-1 / PLT-1: searching equipment, rooms and lots to link needs change_control:create or edit, and stays in the tenant', async () => {
    const path = '/api/v1/quality/lookups/entities?entityType=Equipment&search=dryer';
    for (const token of [ownerToken, siteToken]) {
      expect((await request(server()).get(path).set(auth(token))).status).toBe(HttpStatus.FORBIDDEN);
    }
    for (const token of [initiatorToken, raiserToken]) {
      const found = await request(server()).get(path).set(auth(token));
      expect(found.status).toBe(HttpStatus.OK);
      expect(found.body.data).toEqual([{ entityType: 'Equipment', entityId: equipmentId, entityCode: 'EQP-0009', entityName: 'Fluid bed dryer' }]);
    }
    // Iron Rule 5: another tenant's editor finds nothing of ours.
    const foreign = await request(server()).get(path).set(auth(otherTenantToken));
    expect(foreign.status).toBe(HttpStatus.OK);
    expect(foreign.body.data).toEqual([]);
  });

  it('CHG-8: a qualification recorded in the Equipment module reaches the Quality requalification check (passes only, own tenant only)', async () => {
    const created = await request(server())
      .post('/api/v1/equipment')
      .set(auth(engineerToken))
      .send({ name: 'Blister packing machine', location: 'Packing hall 2', departmentId, isGmpCritical: true });
    expect(created.status).toBe(HttpStatus.CREATED);
    const realEquipmentId = created.body.data.id as string;
    const since = new Date();
    const today = since.toISOString().slice(0, 10);
    const recordQualification = (result: QualificationResult) =>
      request(server())
        .post(`/api/v1/equipment/${realEquipmentId}/qualification-records`)
        .set(auth(engineerToken))
        .field('qualificationType', QualificationType.REQUALIFICATION)
        .field('performedDate', today)
        .field('result', result)
        .attach('protocol', Buffer.from('%PDF-1.7 requalification protocol'), { filename: 'rq-protocol.pdf', contentType: 'application/pdf' });

    // A failed requalification is mirrored but does not satisfy the check.
    const failed = await recordQualification(QualificationResult.FAIL);
    expect(failed.status).toBe(HttpStatus.CREATED);
    await poll(
      () => qualificationMirror.countDocuments({ tenantId, recordId: failed.body.data.id }).exec(),
      (count) => count === 1,
      'the failed qualification in the Quality mirror',
    );
    expect(await recordDirectory.passingQualificationSince(tenantId, realEquipmentId, since)).toBeNull();

    const passed = await recordQualification(QualificationResult.PASS);
    expect(passed.status).toBe(HttpStatus.CREATED);
    const requalifiedOn = await poll(
      () => recordDirectory.passingQualificationSince(tenantId, realEquipmentId, since),
      (value) => value !== null,
      'the passing qualification in the Quality mirror',
    );
    expect(requalifiedOn?.toISOString().slice(0, 10)).toBe(today);
    const mirrored = await qualificationMirror.findOne({ tenantId, recordId: passed.body.data.id });
    expect(mirrored).toMatchObject({ equipmentId: realEquipmentId, qualificationType: QualificationType.REQUALIFICATION, result: QualificationResult.PASS });

    // Iron Rule 5: the event carries its tenant; nothing lands in another tenant's view.
    expect(await recordDirectory.passingQualificationSince(otherTenantId, realEquipmentId, since)).toBeNull();
    expect(await qualificationMirror.countDocuments({ tenantId: otherTenantId })).toBe(0);
  });

  it('PLT-4: the approver\'s pending task names the change request by number and title; the label resolves only inside the caller\'s tenant', async () => {
    const created = await request(server())
      .post(cr())
      .set(auth(initiatorToken))
      .send({
        title: 'Relabel dryer HMI alarm texts',
        description: 'Correct two alarm texts on the dryer HMI.',
        justification: 'Operators misread the current wording.',
        changeType: 'computerized_system',
        duration: 'permanent',
        proposedImplementationDate: '2027-03-01',
        links: [],
      });
    expect(created.status).toBe(HttpStatus.CREATED);
    const id = created.body.data.id as string;
    const changeNumber = created.body.data.changeNumber as string;
    await request(server()).post(cr(`/${id}/submit-assessment`)).set(auth(initiatorToken)).expect(HttpStatus.CREATED);
    await assignAssessor(id);
    await signAllAssessments(id);
    await request(server()).post(cr(`/${id}/risk`)).set(auth(qaToken)).send({ risk: 'minor', rationale: 'Text only.' }).expect(HttpStatus.CREATED);
    await request(server()).post(cr(`/${id}/submit-approval`)).set(auth(qaToken)).expect(HttpStatus.CREATED);

    const tasks = await poll(
      async () => (await request(server()).get('/api/v1/workflow/my-pending-tasks').set(auth(qaToken))).body.data as Array<{ entityId: string; entityLabel: string | null }>,
      (list) => list.some((task) => task.entityId === id),
      `a workflow task for ${id}`,
    );
    expect(tasks.find((task) => task.entityId === id)?.entityLabel).toBe(`${changeNumber} — Relabel dryer HMI alarm texts`);

    const registry = app.get(WorkflowEntityLabelRegistry);
    const refs = [{ entityType: 'ChangeRequest', entityId: id }];
    expect((await registry.resolve(tenantId, refs)).get(`ChangeRequest:${id}`)).toBe(`${changeNumber} — Relabel dryer HMI alarm texts`);
    // Iron Rule 5: another tenant asking for the same id gets nothing back.
    expect((await registry.resolve(otherTenantId, refs)).size).toBe(0);
  });

  it("CHG-3 / PLT-4 segregation of duties: a change request's initiator never approves it — but the QA Head who submits it for approval still may", async () => {
    const change = await getChange(changeId);
    const rules = app.get(WorkflowExcludedApproversRegistry);
    const qaSubmitter = new mongoose.Types.ObjectId().toString();
    expect(await rules.resolve(tenantId, 'ChangeRequest', changeId, qaSubmitter)).toEqual([change.initiatorUserId]);
    expect(await rules.resolve(new mongoose.Types.ObjectId().toString(), 'ChangeRequest', changeId, null)).toEqual([]);
  });
  it('CHG-3 / PLT-4: a change request is submitted only through its own module — the generic workflow endpoint refuses it, even to a user with change_control:edit', async () => {
    const attempt = await request(server()).post('/api/v1/workflow/instances/submit').set(auth(initiatorToken)).send({ entityType: 'ChangeRequest', entityId: changeId });
    expect(attempt.status).toBe(HttpStatus.BAD_REQUEST);
    expect(attempt.body.error.message).toContain('submitted for approval from their own page');
  });
  it("CHG-6 / PLT-6: Documents' copy of a change request that never arrived is put right by the daily re-send, with its current status", async () => {
    const copies = app.get<Model<ChangeRequestMirrorDocument>>(getModelToken(ChangeRequestMirror.name));
    await copies.deleteMany({ tenantId });
    const current = await getChange(changeId);

    expect(await app.get(ChangeRequestService).republishChangeRequests(tenantId)).toBeGreaterThanOrEqual(1);
    expect(await copies.findOne({ tenantId, changeRequestId: changeId }).lean()).toMatchObject({ changeNumber: current.changeNumber, status: current.status });
  });
});
