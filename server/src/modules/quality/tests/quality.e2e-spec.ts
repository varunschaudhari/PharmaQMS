import { HttpStatus, INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { AuditAction, DocumentType, DocumentVersionState, SignatureMeaning, WorkflowAction } from '@pharmaqms/shared';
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
import { WorkflowService } from '../../../platform/workflow/workflow.service';
import { hashEntitySnapshot } from '../../../platform/esign/snapshot-hash.util';
import { CapaWorkflowBinding, DeviationWorkflowBinding } from '../quality-workflow.bindings';
import { DocumentDirectoryService } from '../mirrors/document-directory.service';

const PASSWORD = 'Correct1!';

describe('DEV CAPA Quality module HTTP surface', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let storageDir: string;
  let auditEventModel: Model<AuditEventDocument>;
  let tenantId: string;
  let otherTenantId: string;
  let departmentId: string;
  let equipmentId: string;
  let qaHeadId: string;
  let investigatorId: string;
  let ownerId: string;
  let operatorToken: string;
  let qaHeadToken: string;
  let investigatorToken: string;
  let ownerToken: string;
  let otherTenantToken: string;
  let documentDirectory: DocumentDirectoryService;

  const server = () => app.getHttpServer();
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function login(tenant: string, email: string): Promise<string> {
    const response = await request(server()).post('/api/v1/auth/login').send({ tenantId: tenant, email, password: PASSWORD });
    return response.body.data.tokens.accessToken as string;
  }

  async function challenge(token: string): Promise<string> {
    const response = await request(server()).post('/api/v1/esign/challenge').set(auth(token)).send({ credential: PASSWORD });
    return response.body.data.signingToken as string;
  }

  async function pendingTaskFor(token: string, entityId: string): Promise<string> {
    for (let attempt = 0; attempt < 20; attempt++) {
      const response = await request(server()).get('/api/v1/workflow/my-pending-tasks').set(auth(token));
      const task = (response.body.data as Array<{ id: string; entityId: string }>).find((t) => t.entityId === entityId);
      if (task) return task.id;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`No pending workflow task for ${entityId}`);
  }

  async function approve(token: string, entityId: string): Promise<void> {
    const instanceId = await pendingTaskFor(token, entityId);
    const signingToken = await challenge(token);
    const response = await request(server())
      .post(`/api/v1/workflow/instances/${instanceId}/act`)
      .set(auth(token))
      .send({ action: WorkflowAction.APPROVE, signingToken, entitySnapshot: { entityId } });
    expect(response.status).toBe(HttpStatus.CREATED);
  }

  async function report(token: string, extra: Record<string, unknown> = {}) {
    return request(server())
      .post('/api/v1/quality/deviations')
      .set(auth(token))
      .send({
        title: 'Granulator temperature excursion',
        description: 'Inlet air temperature exceeded 65 °C for 12 minutes during batch B-104.',
        occurredAt: '2026-11-10T09:30:00.000Z',
        discoveredOn: '2026-11-10',
        departmentId,
        productBatchRef: 'B-104',
        ...extra,
      });
  }

  async function triage(deviationId: string, body: Record<string, unknown> = {}) {
    const signingToken = await challenge(qaHeadToken);
    return request(server())
      .post(`/api/v1/quality/deviations/${deviationId}/triage`)
      .set(auth(qaHeadToken))
      .send({
        signingToken,
        classification: 'major',
        immediateAction: 'Batch placed on hold; granulator tagged.',
        initialImpactAssessment: 'Possible effect on granule moisture.',
        investigatorUserId: investigatorId,
        ...body,
      });
  }

  async function completeInvestigation(deviationId: string) {
    const response = await request(server())
      .patch(`/api/v1/quality/deviations/${deviationId}/investigation`)
      .set(auth(investigatorToken))
      .send({
        rootCauseMethod: 'five_why',
        rootCauseAnalysis: 'Why 1… Why 5: the temperature controller setpoint was not locked.',
        rootCauseCategory: 'equipment',
        productImpactAssessment: 'Moisture results within specification; no product impact.',
      });
    expect(response.status).toBe(HttpStatus.OK);
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri();
    storageDir = mkdtempSync(join(tmpdir(), 'pharmaqms-quality-e2e-'));
    process.env.FILE_STORAGE_DIR = storageDir;

    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    auditEventModel = moduleFixture.get<Model<AuditEventDocument>>(getModelToken(AuditEvent.name));
    const roleModel = moduleFixture.get<Model<RoleDocument>>(getModelToken(Role.name));
    const userModel = moduleFixture.get<Model<UserDocument>>(getModelToken(User.name));
    const departmentModel = moduleFixture.get<Model<DepartmentDocument>>(getModelToken(Department.name));
    const schemeModel = moduleFixture.get<Model<NumberingSchemeDocument>>(getModelToken(NumberingScheme.name));
    const tenantModel = moduleFixture.get<Model<TenantDocument>>(getModelToken(Tenant.name));
    const qrService = moduleFixture.get(QrService);
    documentDirectory = moduleFixture.get(DocumentDirectoryService);

    const passwordHash = await bcrypt.hash(PASSWORD, 10);
    const tenant = await tenantModel.create({ name: 'Quality Pharma', slug: 'quality-pharma', settings: { deviationDueDaysMajor: 20 } });
    tenantId = tenant._id.toString();

    const operatorRole = await roleModel.create({ tenantId, name: 'Operator', permissions: ['equipment:view'] });
    await userModel.create({ tenantId, email: 'operator@example.com', fullName: 'Omkar Operator', passwordHash, roleId: operatorRole._id });
    const qaHeadRole = await roleModel.create({
      tenantId,
      name: 'QA Head',
      permissions: ['deviations:view', 'deviations:edit', 'deviations:approve', 'capa:view', 'capa:create', 'capa:edit', 'capa:approve', 'admin:create', 'documents:view'],
    });
    const qaHead = await userModel.create({ tenantId, email: 'qa.head@example.com', fullName: 'Quinn Qahead', passwordHash, roleId: qaHeadRole._id });
    qaHeadId = qaHead._id.toString();
    const deptRole = await roleModel.create({ tenantId, name: 'Dept Head', permissions: ['deviations:view', 'capa:view'] });
    const investigator = await userModel.create({ tenantId, email: 'investigator@example.com', fullName: 'Ira Investigator', passwordHash, roleId: deptRole._id });
    investigatorId = investigator._id.toString();
    const owner = await userModel.create({ tenantId, email: 'owner@example.com', fullName: 'Oscar Owner', passwordHash, roleId: operatorRole._id });
    ownerId = owner._id.toString();

    const department = await departmentModel.create({ tenantId, name: 'Production', code: 'PROD', headUserId: qaHeadId });
    departmentId = department._id.toString();
    await schemeModel.create({ tenantId, entityType: 'DEVIATION', prefix: 'DEV', useDepartmentToken: false, paddingWidth: 4, yearlyReset: false });
    await schemeModel.create({ tenantId, entityType: 'CAPA', prefix: 'CAPA', useDepartmentToken: false, paddingWidth: 4, yearlyReset: false });

    equipmentId = new mongoose.Types.ObjectId().toString();
    await qrService.getOrCreateForEntity(tenantId, { entityType: 'Equipment', entityId: equipmentId, entityCode: 'EQP-0007', entityName: 'Rapid mixer granulator' });

    // A second tenant, for isolation checks.
    const other = await tenantModel.create({ name: 'Other Pharma', slug: 'other-pharma' });
    otherTenantId = other._id.toString();
    const otherRole = await roleModel.create({ tenantId: otherTenantId, name: 'QA Head', permissions: ['deviations:view', 'deviations:edit', 'deviations:approve', 'capa:view', 'capa:edit'] });
    await userModel.create({ tenantId: otherTenantId, email: 'qa.other@example.com', fullName: 'Other QA', passwordHash, roleId: otherRole._id });

    operatorToken = await login(tenantId, 'operator@example.com');
    qaHeadToken = await login(tenantId, 'qa.head@example.com');
    investigatorToken = await login(tenantId, 'investigator@example.com');
    ownerToken = await login(tenantId, 'owner@example.com');
    otherTenantToken = await login(otherTenantId, 'qa.other@example.com');

    // DEV-6 / CAPA-3: one-step QA workflows.
    for (const [entityType, name, meaning] of [
      ['Deviation', 'Deviation QA Closure', SignatureMeaning.APPROVED_BY],
      ['Capa', 'CAPA Plan Approval', SignatureMeaning.APPROVED_BY],
    ] as const) {
      await request(server())
        .post('/api/v1/workflow/templates')
        .set(auth(qaHeadToken))
        .send({ entityType, name, steps: [{ name: 'QA Head', roleId: qaHeadRole._id.toString(), signatureMeaning: meaning, rejectToStepIndex: null }] })
        .expect(HttpStatus.CREATED);
    }
  }, 120000);

  afterAll(async () => {
    await app.close();
    await mongod.stop();
    rmSync(storageDir, { recursive: true, force: true });
  });

  let deviationId: string;

  it('DEV-1 / DEV-2: any signed-in user (an operator without deviation permissions) can report a deviation linked to scanned equipment', async () => {
    const response = await report(operatorToken, { equipmentId });
    expect(response.status).toBe(HttpStatus.CREATED);
    const data = response.body.data;
    deviationId = data.id;
    expect(data.deviationNumber).toBe('DEV-0001');
    expect(data.status).toBe('logged');
    expect(data.reportedByName).toBe('Omkar Operator');
    expect(data.links).toEqual([{ entityType: 'Equipment', entityId: equipmentId, entityCode: 'EQP-0007', entityName: 'Rapid mixer granulator' }]);

    // The reporter can read their own report but not the register.
    const own = await request(server()).get(`/api/v1/quality/deviations/${deviationId}`).set(auth(operatorToken));
    expect(own.status).toBe(HttpStatus.OK);
    const register = await request(server()).get('/api/v1/quality/deviations').set(auth(operatorToken));
    expect(register.status).toBe(HttpStatus.FORBIDDEN);

    const events = await auditEventModel.find({ tenantId, entityType: 'Deviation', entityId: deviationId, action: AuditAction.CREATE });
    expect(events).toHaveLength(1);
  });

  it('DEV-8: a deviation raised from a failed calibration must link the equipment, and is findable by its calibration record', async () => {
    const calibrationRecordId = new mongoose.Types.ObjectId().toString();
    const withoutEquipment = await report(qaHeadToken, { calibrationRecordId });
    expect(withoutEquipment.status).toBe(HttpStatus.BAD_REQUEST);

    const raised = await report(qaHeadToken, { calibrationRecordId, equipmentId, title: 'pH meter calibration failed' });
    expect(raised.status).toBe(HttpStatus.CREATED);
    expect(raised.body.data.calibrationRecordId).toBe(calibrationRecordId);

    const found = await request(server()).get(`/api/v1/quality/deviations?calibrationRecordId=${calibrationRecordId}`).set(auth(qaHeadToken));
    expect(found.body.data.map((d: { id: string }) => d.id)).toEqual([raised.body.data.id]);
  });

  it('DEV-1: a link to an entity that is not in the QR registry is rejected', async () => {
    const response = await report(operatorToken, { equipmentId: new mongoose.Types.ObjectId().toString() });
    expect(response.status).toBe(HttpStatus.BAD_REQUEST);
  });

  it('DEV-1: invalid input (missing description, malformed date) is rejected at the edge', async () => {
    const response = await report(operatorToken, { description: '', occurredAt: 'not-a-date' });
    expect(response.status).toBe(HttpStatus.BAD_REQUEST);
  });

  it('DEV-3 / PLT-1: triage needs deviations:approve — the investigator cannot triage', async () => {
    const signingToken = await challenge(investigatorToken);
    const response = await request(server())
      .post(`/api/v1/quality/deviations/${deviationId}/triage`)
      .set(auth(investigatorToken))
      .send({ signingToken, classification: 'minor', immediateAction: 'x', initialImpactAssessment: 'y', investigatorUserId: investigatorId });
    expect(response.status).toBe(HttpStatus.FORBIDDEN);
  });

  it('DEV-3 / Iron Rule 4: triage without a fresh signing token is refused', async () => {
    const response = await request(server())
      .post(`/api/v1/quality/deviations/${deviationId}/triage`)
      .set(auth(qaHeadToken))
      .send({ classification: 'major', immediateAction: 'x', initialImpactAssessment: 'y', investigatorUserId: investigatorId });
    expect(response.status).toBe(HttpStatus.UNAUTHORIZED);
  });

  it('DEV-3: e-signed triage sets the class, investigator and the tenant default due date for the class', async () => {
    const response = await triage(deviationId);
    expect(response.status).toBe(HttpStatus.CREATED);
    const data = response.body.data;
    expect(data.status).toBe('under_investigation');
    expect(data.classification).toBe('major');
    expect(data.investigatorName).toBe('Ira Investigator');
    // Tenant default for Major is configured as 20 days in this test tenant.
    const days = Math.round((new Date(data.dueDate).getTime() - Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate())) / 86_400_000);
    expect(days).toBeGreaterThanOrEqual(19);
    expect(days).toBeLessThanOrEqual(21);

    const signatures = await request(server()).get(`/api/v1/esign/Deviation/${deviationId}/signatures`).set(auth(qaHeadToken));
    expect(signatures.body.data.map((s: { meaning: string }) => s.meaning)).toEqual([SignatureMeaning.REVIEWED_BY]);
    const audit = await auditEventModel.find({ tenantId, entityType: 'Deviation', entityId: deviationId, action: AuditAction.DEVIATION_TRIAGED });
    expect(audit).toHaveLength(1);
  });

  it('DEV-3: an invalid transition (triaging twice) is rejected', async () => {
    const response = await triage(deviationId);
    expect(response.status).toBe(HttpStatus.BAD_REQUEST);
  });

  it('DEV-4: the assigned investigator records the investigation and attaches evidence; others without deviations:edit cannot', async () => {
    const denied = await request(server())
      .patch(`/api/v1/quality/deviations/${deviationId}/investigation`)
      .set(auth(operatorToken))
      .send({ rootCauseCategory: 'personnel' });
    expect(denied.status).toBe(HttpStatus.FORBIDDEN);

    await completeInvestigation(deviationId);
    const upload = await request(server())
      .post(`/api/v1/quality/deviations/${deviationId}/attachments`)
      .set(auth(investigatorToken))
      .attach('file', Buffer.from('%PDF-1.7 trend'), { filename: 'temperature-trend.pdf', contentType: 'application/pdf' });
    expect(upload.status).toBe(HttpStatus.CREATED);
    expect(upload.body.data.attachments).toHaveLength(1);

    const attachmentId = upload.body.data.attachments[0].id;
    const download = await request(server()).get(`/api/v1/quality/deviations/${deviationId}/attachments/${attachmentId}`).set(auth(investigatorToken));
    expect(download.status).toBe(HttpStatus.OK);
    expect(download.headers['content-type']).toContain('application/pdf');
  });

  it('DEV-7: extending the due date needs deviations:approve and a reason, and must move the date later', async () => {
    const current = (await request(server()).get(`/api/v1/quality/deviations/${deviationId}`).set(auth(qaHeadToken))).body.data;
    const later = new Date(new Date(current.dueDate).getTime() + 10 * 86_400_000).toISOString().slice(0, 10);

    const denied = await request(server()).post(`/api/v1/quality/deviations/${deviationId}/due-date`).set(auth(investigatorToken)).send({ dueDate: later, reason: 'More time' });
    expect(denied.status).toBe(HttpStatus.FORBIDDEN);
    const noReason = await request(server()).post(`/api/v1/quality/deviations/${deviationId}/due-date`).set(auth(qaHeadToken)).send({ dueDate: later });
    expect(noReason.status).toBe(HttpStatus.BAD_REQUEST);
    const earlier = await request(server())
      .post(`/api/v1/quality/deviations/${deviationId}/due-date`)
      .set(auth(qaHeadToken))
      .send({ dueDate: '2026-01-01', reason: 'Pull in' });
    expect(earlier.status).toBe(HttpStatus.BAD_REQUEST);

    const ok = await request(server())
      .post(`/api/v1/quality/deviations/${deviationId}/due-date`)
      .set(auth(qaHeadToken))
      .send({ dueDate: later, reason: 'Waiting on vendor service report.' });
    expect(ok.status).toBe(HttpStatus.CREATED);
    const audit = await auditEventModel.findOne({ tenantId, entityId: deviationId, action: AuditAction.DEVIATION_DUE_DATE_EXTENDED });
    expect(audit?.reason).toBe('Waiting on vendor service report.');
  });

  let capaId: string;

  it('DEV-5 / CAPA-1: a CAPA raised from the deviation is numbered, linked on both sides and required for closure', async () => {
    const response = await request(server())
      .post('/api/v1/quality/capas')
      .set(auth(qaHeadToken))
      .send({
        title: 'Lock granulator temperature setpoints',
        source: 'deviation',
        problemStatement: 'Setpoints could be changed by operators during a batch.',
        deviationIds: [deviationId],
        ownerUserId: ownerId,
        departmentId,
        targetDate: '2027-02-01',
        actions: [{ type: 'corrective', description: 'Enable setpoint lock in HMI.', ownerUserId: ownerId, dueDate: '2027-01-15' }],
      });
    expect(response.status).toBe(HttpStatus.CREATED);
    capaId = response.body.data.id;
    expect(response.body.data.capaNumber).toBe('CAPA-0001');
    expect(response.body.data.status).toBe('draft');
    expect(response.body.data.deviationNumbers).toEqual(['DEV-0001']);

    const deviation = (await request(server()).get(`/api/v1/quality/deviations/${deviationId}`).set(auth(qaHeadToken))).body.data;
    expect(deviation.capaLinks).toEqual([expect.objectContaining({ capaId, capaNumber: 'CAPA-0001', requiredForClosure: true })]);
  });

  it('DEV-5: the deviation cannot go for closure while a required CAPA is open', async () => {
    const response = await request(server()).post(`/api/v1/quality/deviations/${deviationId}/submit-closure`).set(auth(investigatorToken));
    expect(response.status).toBe(HttpStatus.BAD_REQUEST);
    expect(response.body.error.message).toContain('CAPA-0001');
  });

  it('CAPA-4 / CAPA-3: the plan cannot be submitted without effectiveness criteria and a check date', async () => {
    const response = await request(server()).post(`/api/v1/quality/capas/${capaId}/submit`).set(auth(qaHeadToken));
    expect(response.status).toBe(HttpStatus.BAD_REQUEST);
    expect(response.body.error.message).toContain('effectiveness criteria');
  });

  it('CAPA-3: the completed plan is approved through the PLT-4 workflow and moves to In Progress; the plan is then locked', async () => {
    const update = await request(server())
      .patch(`/api/v1/quality/capas/${capaId}`)
      .set(auth(qaHeadToken))
      .send({ effectivenessCriteria: 'No temperature excursions in the next 10 batches.', effectivenessCheckDate: '2027-04-01' });
    expect(update.status).toBe(HttpStatus.OK);

    const submit = await request(server()).post(`/api/v1/quality/capas/${capaId}/submit`).set(auth(qaHeadToken));
    expect(submit.status).toBe(HttpStatus.CREATED);
    expect(submit.body.data.status).toBe('pending_plan_approval');

    await approve(qaHeadToken, capaId);
    // CAPA-3 / PLT-4: the plan moves within the approval request itself — no background sync.
    expect((await request(server()).get(`/api/v1/quality/capas/${capaId}`).set(auth(qaHeadToken))).body.data.status).toBe('in_progress');
    // PLT-3 (Iron Rule 4): the approval signs the plan as stored on the server, not the browser's snapshot.
    const planSnapshot = await app.get(CapaWorkflowBinding).buildSignatureSnapshot(tenantId, capaId);
    const planSignatures = (await request(server()).get(`/api/v1/esign/Capa/${capaId}/signatures`).set(auth(qaHeadToken))).body.data as Array<{ snapshotHash: string }>;
    expect(planSignatures.map((signature) => signature.snapshotHash)).toEqual([hashEntitySnapshot(planSnapshot)]);
    expect(planSnapshot).toMatchObject({ capaId, effectivenessCriteria: 'No temperature excursions in the next 10 batches.' });

    const locked = await request(server())
      .post(`/api/v1/quality/capas/${capaId}/actions`)
      .set(auth(qaHeadToken))
      .send({ type: 'preventive', description: 'Late addition', ownerUserId: ownerId, dueDate: '2027-01-20' });
    expect(locked.status).toBe(HttpStatus.BAD_REQUEST);
  });

  it('CAPA-2: only the action owner completes an action, evidence first, then an e-signature ("Action completed by")', async () => {
    const capa = (await request(server()).get(`/api/v1/quality/capas/${capaId}`).set(auth(ownerToken))).body.data;
    const actionId = capa.actions[0].id;

    const noEvidenceToken = await challenge(ownerToken);
    const noEvidence = await request(server())
      .post(`/api/v1/quality/capas/${capaId}/actions/${actionId}/complete`)
      .set(auth(ownerToken))
      .send({ signingToken: noEvidenceToken, completionNote: 'Done.' });
    expect(noEvidence.status).toBe(HttpStatus.BAD_REQUEST);

    const notOwner = await request(server())
      .post(`/api/v1/quality/capas/${capaId}/actions/${actionId}/evidence`)
      .set(auth(qaHeadToken))
      .attach('file', Buffer.from('%PDF-1.7'), { filename: 'hmi.pdf', contentType: 'application/pdf' });
    expect(notOwner.status).toBe(HttpStatus.FORBIDDEN);

    const evidence = await request(server())
      .post(`/api/v1/quality/capas/${capaId}/actions/${actionId}/evidence`)
      .set(auth(ownerToken))
      .attach('file', Buffer.from('%PDF-1.7 HMI screenshot'), { filename: 'hmi-lock.pdf', contentType: 'application/pdf' });
    expect(evidence.status).toBe(HttpStatus.CREATED);

    // The server refuses anyone else's signature, even a valid one from a CAPA approver.
    const otherSigner = await request(server())
      .post(`/api/v1/quality/capas/${capaId}/actions/${actionId}/complete`)
      .set(auth(qaHeadToken))
      .send({ signingToken: await challenge(qaHeadToken), completionNote: 'Completed on behalf of the owner.' });
    expect(otherSigner.status).toBe(HttpStatus.FORBIDDEN);

    const signingToken = await challenge(ownerToken);
    const complete = await request(server())
      .post(`/api/v1/quality/capas/${capaId}/actions/${actionId}/complete`)
      .set(auth(ownerToken))
      .send({ signingToken, completionNote: 'Setpoint lock enabled and verified on HMI.' });
    expect(complete.status).toBe(HttpStatus.CREATED);
    expect(complete.body.data.actions[0].status).toBe('completed');
    // The last action completed → waiting for the effectiveness check.
    expect(complete.body.data.status).toBe('pending_effectiveness_check');

    const signatures = await request(server()).get(`/api/v1/esign/Capa/${capaId}/signatures`).set(auth(qaHeadToken));
    const completions = (signatures.body.data as Array<{ meaning: string; userFullName: string }>).filter((s) => s.meaning === SignatureMeaning.ACTION_COMPLETED);
    expect(completions.map((s) => s.userFullName)).toEqual(['Oscar Owner']);
  });

  it('CAPA-5: extending the effectiveness-check date needs capa:approve and a reason', async () => {
    const denied = await request(server())
      .post(`/api/v1/quality/capas/${capaId}/due-date`)
      .set(auth(ownerToken))
      .send({ target: 'effectiveness', dueDate: '2027-05-01', reason: 'More batches' });
    expect(denied.status).toBe(HttpStatus.FORBIDDEN);

    const ok = await request(server())
      .post(`/api/v1/quality/capas/${capaId}/due-date`)
      .set(auth(qaHeadToken))
      .send({ target: 'effectiveness', dueDate: '2027-05-01', reason: 'Production campaign delayed; fewer batches run.' });
    expect(ok.status).toBe(HttpStatus.CREATED);
    expect(ok.body.data.effectivenessCheckDate.slice(0, 10)).toBe('2027-05-01');
  });

  let followUpId: string;

  it('CAPA-4: QA records "not effective" (e-signed) — the CAPA closes as such and a linked follow-up CAPA is raised', async () => {
    const signingToken = await challenge(qaHeadToken);
    const response = await request(server())
      .post(`/api/v1/quality/capas/${capaId}/effectiveness`)
      .set(auth(qaHeadToken))
      .send({ signingToken, outcome: 'not_effective', justification: 'Two excursions recurred in batches B-110 and B-112.' });
    expect(response.status).toBe(HttpStatus.CREATED);
    expect(response.body.data.status).toBe('closed_not_effective');
    followUpId = response.body.data.followUpCapaId;
    expect(followUpId).toBeTruthy();

    const followUp = (await request(server()).get(`/api/v1/quality/capas/${followUpId}`).set(auth(qaHeadToken))).body.data;
    expect(followUp.status).toBe('draft');
    expect(followUp.predecessorCapaId).toBe(capaId);
    expect(followUp.deviationIds).toEqual([deviationId]);

    // The follow-up takes over as a required CAPA on the still-open deviation.
    const deviation = (await request(server()).get(`/api/v1/quality/deviations/${deviationId}`).set(auth(qaHeadToken))).body.data;
    expect(deviation.capaLinks.map((link: { capaId: string }) => link.capaId)).toEqual([capaId, followUpId]);
  });

  it('DEV-5 / DEV-6: once the follow-up is cancelled the deviation goes through the QA closure workflow and becomes read-only', async () => {
    const cancel = await request(server()).post(`/api/v1/quality/capas/${followUpId}/cancel`).set(auth(qaHeadToken)).send({ reason: 'Superseded by a site-wide HMI change.' });
    expect(cancel.status).toBe(HttpStatus.CREATED);

    const submit = await request(server()).post(`/api/v1/quality/deviations/${deviationId}/submit-closure`).set(auth(investigatorToken));
    expect(submit.status).toBe(HttpStatus.CREATED);
    expect(submit.body.data.status).toBe('pending_qa_closure');

    await approve(qaHeadToken, deviationId);
    // DEV-6 / PLT-4: closed within the approval request itself — no background sync.
    const closed = (await request(server()).get(`/api/v1/quality/deviations/${deviationId}`).set(auth(qaHeadToken))).body.data;
    expect(closed.status).toBe('closed');
    expect(closed.closedAt).not.toBeNull();
    // PLT-3 (Iron Rule 4): the closure signs the investigation as stored on the server.
    const closureSnapshot = await app.get(DeviationWorkflowBinding).buildSignatureSnapshot(tenantId, deviationId);
    const closureSignatures = (await request(server()).get(`/api/v1/esign/Deviation/${deviationId}/signatures`).set(auth(qaHeadToken))).body.data as Array<{ meaning: string; snapshotHash: string }>;
    expect(closureSignatures.find((signature) => signature.meaning === SignatureMeaning.APPROVED_BY)?.snapshotHash).toBe(hashEntitySnapshot(closureSnapshot));
    expect(closureSnapshot).toMatchObject({ deviationId, rootCauseMethod: expect.any(String), capaLinks: expect.any(Array) });

    // Closed is read-only: no investigation edits, no attachments — addenda only.
    const edit = await request(server()).patch(`/api/v1/quality/deviations/${deviationId}/investigation`).set(auth(qaHeadToken)).send({ rootCauseCategory: 'personnel' });
    expect(edit.status).toBe(HttpStatus.BAD_REQUEST);
    const addendum = await request(server())
      .post(`/api/v1/quality/deviations/${deviationId}/addenda`)
      .set(auth(qaHeadToken))
      .send({ text: 'Correction: batch reference should read B-104A.' });
    expect(addendum.status).toBe(HttpStatus.CREATED);
    expect(addendum.body.data.addenda).toHaveLength(1);
  });

  it('DEV-1: a draft that was never logged can be cancelled with a reason — never deleted', async () => {
    const draft = await report(operatorToken, { saveAsDraft: true });
    expect(draft.body.data.status).toBe('draft');
    const noReason = await request(server()).post(`/api/v1/quality/deviations/${draft.body.data.id}/cancel`).set(auth(operatorToken)).send({});
    expect(noReason.status).toBe(HttpStatus.BAD_REQUEST);
    const cancelled = await request(server())
      .post(`/api/v1/quality/deviations/${draft.body.data.id}/cancel`)
      .set(auth(operatorToken))
      .send({ reason: 'Duplicate of DEV-0001.' });
    expect(cancelled.body.data.status).toBe('cancelled');
  });

  it('DEV-1 / PLT-1: only the reporter or a deviations:edit holder may edit, log or cancel a draft', async () => {
    const draft = (await report(operatorToken, { saveAsDraft: true, title: 'Torn sieve found at start-up' })).body.data;
    const path = `/api/v1/quality/deviations/${draft.id}`;

    // Oscar (no deviation permissions) and Ira (deviations:view only) are neither the reporter nor editors.
    for (const token of [ownerToken, investigatorToken]) {
      expect((await request(server()).patch(path).set(auth(token)).send({ title: 'Changed by someone else' })).status).toBe(HttpStatus.FORBIDDEN);
      expect((await request(server()).post(`${path}/log`).set(auth(token))).status).toBe(HttpStatus.FORBIDDEN);
      expect((await request(server()).post(`${path}/cancel`).set(auth(token)).send({ reason: 'Not mine to cancel.' })).status).toBe(HttpStatus.FORBIDDEN);
    }
    expect((await request(server()).get(path).set(auth(qaHeadToken))).body.data).toMatchObject({ status: 'draft', title: 'Torn sieve found at start-up' });
    expect(await auditEventModel.countDocuments({ tenantId, entityType: 'Deviation', entityId: draft.id, action: { $ne: AuditAction.CREATE } })).toBe(0);

    // The reporter may edit their own draft; a deviations:edit holder may log someone else's.
    const edited = await request(server()).patch(path).set(auth(operatorToken)).send({ productBatchRef: 'B-105' });
    expect(edited.status).toBe(HttpStatus.OK);
    expect(edited.body.data.productBatchRef).toBe('B-105');
    const logged = await request(server()).post(`${path}/log`).set(auth(qaHeadToken));
    expect(logged.status).toBe(HttpStatus.CREATED);
    expect(logged.body.data.status).toBe('logged');
  });

  it('DEV-9: the register filters, trends and exports as CSV', async () => {
    const list = await request(server()).get('/api/v1/quality/deviations?classification=major').set(auth(qaHeadToken));
    expect(list.status).toBe(HttpStatus.OK);
    expect(list.body.meta.total).toBe(1);

    const trend = await request(server()).get('/api/v1/quality/deviations/trend').set(auth(qaHeadToken));
    expect(trend.body.data.byClassification.major).toBe(1);
    expect(trend.body.data.byRootCauseCategory.equipment).toBe(1);

    const csv = await request(server()).get('/api/v1/quality/deviations/export?format=csv').set(auth(qaHeadToken));
    expect(csv.status).toBe(HttpStatus.OK);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text.split('\n')[0]).toContain('deviationNumber');
    expect(csv.text).toContain('DEV-0001');
  });

  it('CAPA-8: metrics report closure and effectiveness rates; the register exports as CSV', async () => {
    const metrics = await request(server()).get('/api/v1/quality/capas/metrics').set(auth(qaHeadToken));
    expect(metrics.status).toBe(HttpStatus.OK);
    expect(metrics.body.data.closed).toBe(1);
    expect(metrics.body.data.effectivenessRate).toBe(0);

    const csv = await request(server()).get('/api/v1/quality/capas/export?format=csv').set(auth(qaHeadToken));
    expect(csv.text).toContain('CAPA-0001');
  });

  it('PLT-8 tenant isolation: another tenant cannot read, list or change these deviations and CAPAs', async () => {
    const read = await request(server()).get(`/api/v1/quality/deviations/${deviationId}`).set(auth(otherTenantToken));
    expect(read.status).toBe(HttpStatus.NOT_FOUND);
    const list = await request(server()).get('/api/v1/quality/deviations').set(auth(otherTenantToken));
    expect(list.body.meta.total).toBe(0);
    const capa = await request(server()).get(`/api/v1/quality/capas/${capaId}`).set(auth(otherTenantToken));
    expect(capa.status).toBe(HttpStatus.NOT_FOUND);
    const addendum = await request(server()).post(`/api/v1/quality/deviations/${deviationId}/addenda`).set(auth(otherTenantToken)).send({ text: 'x' });
    expect(addendum.status).toBe(HttpStatus.NOT_FOUND);
    const link = await request(server()).post(`/api/v1/quality/deviations/${deviationId}/capas`).set(auth(otherTenantToken)).send({ capaId });
    expect(link.status).toBe(HttpStatus.NOT_FOUND);
  });

  it('PLT-2: the deviation history carries every step with actors', async () => {
    const history = await request(server()).get(`/api/v1/audit/Deviation/${deviationId}/history?limit=100`).set(auth(qaHeadToken));
    const actions = (history.body.data as Array<{ action: string }>).map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        AuditAction.CREATE,
        AuditAction.DEVIATION_TRIAGED,
        AuditAction.DEVIATION_ATTACHMENT_ADDED,
        AuditAction.DEVIATION_DUE_DATE_EXTENDED,
        AuditAction.DEVIATION_CAPA_LINKED,
        AuditAction.STATUS_CHANGE,
        AuditAction.DEVIATION_ADDENDUM_ADDED,
      ]),
    );
  });

  it('DEV-1: a deviation links a current document version from the Quality mirror, labelled; unknown or foreign versions are refused', async () => {
    const versionId = new mongoose.Types.ObjectId().toString();
    const base = {
      documentId: new mongoose.Types.ObjectId().toString(),
      docNumber: 'SOP-PROD-004',
      title: 'Granulation of tablets',
      docType: DocumentType.SOP,
      versionLabel: '3.0',
      changeRequestId: null,
      effectiveDate: '2026-10-01T00:00:00.000Z',
      createdAt: '2026-09-20T00:00:00.000Z',
    };
    await documentDirectory.apply({ ...base, tenantId, versionId, state: DocumentVersionState.EFFECTIVE });
    const foreignVersionId = new mongoose.Types.ObjectId().toString();
    await documentDirectory.apply({ ...base, tenantId: otherTenantId, versionId: foreignVersionId, state: DocumentVersionState.EFFECTIVE });

    const search = await request(server()).get('/api/v1/quality/lookups/document-versions?search=granulation').set(auth(qaHeadToken));
    expect(search.status).toBe(HttpStatus.OK);
    expect(search.body.data.map((v: { versionId: string }) => v.versionId)).toEqual([versionId]);
    // Picking documents needs documents:view.
    const denied = await request(server()).get('/api/v1/quality/lookups/document-versions').set(auth(operatorToken));
    expect(denied.status).toBe(HttpStatus.FORBIDDEN);

    const linked = await report(qaHeadToken, { documentVersionId: versionId });
    expect(linked.status).toBe(HttpStatus.CREATED);
    expect(linked.body.data.documentVersionLabel).toBe('SOP-PROD-004 v3.0 — Granulation of tablets');

    expect((await report(qaHeadToken, { documentVersionId: foreignVersionId })).status).toBe(HttpStatus.BAD_REQUEST);
    expect((await report(qaHeadToken, { documentVersionId: new mongoose.Types.ObjectId().toString() })).status).toBe(HttpStatus.BAD_REQUEST);
  });

  it('DEV-6 / CAPA-4 / PLT-3: closed deviations and CAPAs print as a PDF record with their signature manifest, for whoever may view them', async () => {
    const binary = (response: request.Response) => response.body as Buffer;
    const parse = (res: request.Response, callback: (error: Error | null, body: Buffer) => void) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => callback(null, Buffer.concat(chunks)));
    };

    const deviationPdf = await request(server()).get(`/api/v1/quality/deviations/${deviationId}/record.pdf`).set(auth(qaHeadToken)).buffer(true).parse(parse);
    expect(deviationPdf.status).toBe(HttpStatus.OK);
    expect(deviationPdf.headers['content-type']).toBe('application/pdf');
    expect(deviationPdf.headers['content-disposition']).toContain('DEV-0001.pdf');
    expect(binary(deviationPdf).subarray(0, 5).toString()).toBe('%PDF-');

    // The reporter (no deviation permissions) may print their own report; an unrelated user may not.
    expect((await request(server()).get(`/api/v1/quality/deviations/${deviationId}/record.pdf`).set(auth(operatorToken)).buffer(true).parse(parse)).status).toBe(HttpStatus.OK);
    expect((await request(server()).get(`/api/v1/quality/deviations/${deviationId}/record.pdf`).set(auth(ownerToken))).status).toBe(HttpStatus.FORBIDDEN);
    expect((await request(server()).get(`/api/v1/quality/deviations/${deviationId}/record.pdf`).set(auth(otherTenantToken))).status).toBe(HttpStatus.NOT_FOUND);

    // The CAPA owner may print the CAPA; someone with no CAPA role in it may not.
    const capaPdf = await request(server()).get(`/api/v1/quality/capas/${capaId}/record.pdf`).set(auth(ownerToken)).buffer(true).parse(parse);
    expect(capaPdf.status).toBe(HttpStatus.OK);
    expect(binary(capaPdf).subarray(0, 5).toString()).toBe('%PDF-');
    expect((await request(server()).get(`/api/v1/quality/capas/${capaId}/record.pdf`).set(auth(operatorToken))).status).toBe(HttpStatus.FORBIDDEN);
  }, 60000);

  it('DEV-1 / DEV-3: lookups give every reporter the departments, but the user directory only to people who assign work', async () => {
    const operator = await request(server()).get('/api/v1/quality/lookups').set(auth(operatorToken));
    expect(operator.status).toBe(HttpStatus.OK);
    expect(operator.body.data.departments.map((d: { code: string }) => d.code)).toEqual(['PROD']);
    expect(operator.body.data.users).toEqual([]);

    const qa = await request(server()).get('/api/v1/quality/lookups').set(auth(qaHeadToken));
    expect(qa.body.data.users.map((u: { fullName: string }) => u.fullName)).toEqual(
      expect.arrayContaining(['Ira Investigator', 'Oscar Owner', 'Quinn Qahead']),
    );
    // Iron Rule 5: never another tenant's people.
    expect(qa.body.data.users.map((u: { fullName: string }) => u.fullName)).not.toContain('Other QA');
  });

  it('PLT-4: the approver\'s pending task names the CAPA by number and title; deviation and CAPA labels resolve only inside the caller\'s tenant', async () => {
    const created = await request(server())
      .post('/api/v1/quality/capas')
      .set(auth(qaHeadToken))
      .send({
        title: 'Add a second inlet temperature probe',
        source: 'audit',
        problemStatement: 'A single probe gives no cross-check on inlet temperature.',
        ownerUserId: ownerId,
        departmentId,
        targetDate: '2027-03-01',
        effectivenessCriteria: 'Probe readings agree within 1 °C over 10 batches.',
        effectivenessCheckDate: '2027-05-01',
        actions: [{ type: 'preventive', description: 'Install and qualify the second probe.', ownerUserId: ownerId, dueDate: '2027-02-15' }],
      });
    expect(created.status).toBe(HttpStatus.CREATED);
    const newCapaId = created.body.data.id as string;
    const capaNumber = created.body.data.capaNumber as string;
    await request(server()).post(`/api/v1/quality/capas/${newCapaId}/submit`).set(auth(qaHeadToken)).expect(HttpStatus.CREATED);

    const tasks = (await request(server()).get('/api/v1/workflow/my-pending-tasks').set(auth(qaHeadToken))).body.data as Array<{ entityId: string; entityLabel: string | null }>;
    expect(tasks.find((task) => task.entityId === newCapaId)?.entityLabel).toBe(`${capaNumber} — Add a second inlet temperature probe`);

    const registry = app.get(WorkflowEntityLabelRegistry);
    const refs = [
      { entityType: 'Deviation', entityId: deviationId },
      { entityType: 'Capa', entityId: newCapaId },
    ];
    const own = await registry.resolve(tenantId, refs);
    expect(own.get(`Deviation:${deviationId}`)).toBe('DEV-0001 — Granulator temperature excursion');
    expect(own.get(`Capa:${newCapaId}`)).toBe(`${capaNumber} — Add a second inlet temperature probe`);
    // Iron Rule 5: another tenant asking for the same ids gets nothing back.
    expect((await registry.resolve(otherTenantId, refs)).size).toBe(0);
  });
  it("DEV-6 / CAPA-3 / PLT-4 segregation of duties: a deviation's investigator never approves its closure and a CAPA's owner never approves its plan — named only inside the record's tenant", async () => {
    const rules = app.get(WorkflowExcludedApproversRegistry);
    expect(await rules.resolve(tenantId, 'Deviation', deviationId, qaHeadId)).toEqual([investigatorId]);
    expect(await rules.resolve(tenantId, 'Capa', capaId, qaHeadId)).toEqual([ownerId]);
    // The submitter is not excluded here: QA may submit and sign.
    expect(await rules.resolve(tenantId, 'Capa', capaId, qaHeadId)).not.toContain(qaHeadId);
    // Iron Rule 5: another tenant asking about the same records gets nobody.
    expect(await rules.resolve(otherTenantId, 'Deviation', deviationId, null)).toEqual([]);
    expect(await rules.resolve(otherTenantId, 'Capa', capaId, null)).toEqual([]);
  });
  it('DEV-6 / CAPA-3 / PLT-4: deviations and CAPAs are submitted only through their own module — the generic workflow endpoint refuses them, even to a user with edit permission', async () => {
    const fresh = await report(qaHeadToken, { title: 'Label printer misprint' });
    const freshId = fresh.body.data.id as string;
    for (const [entityType, entityId] of [['Deviation', freshId], ['Capa', capaId]] as const) {
      const attempt = await request(server()).post('/api/v1/workflow/instances/submit').set(auth(qaHeadToken)).send({ entityType, entityId });
      expect(attempt.status).toBe(HttpStatus.BAD_REQUEST);
      expect(attempt.body.error.message).toContain('submitted for approval from their own page');
    }
    expect(await app.get(WorkflowService).findInstanceForEntity(tenantId, 'Deviation', freshId)).toBeNull();
  });

  it('DEV-6 / PLT-4: an approval a deviation cannot follow (its workflow was started outside the module, so it is not pending closure) is refused before anything is signed — the deviation can still be closed properly later', async () => {
    const fresh = await report(qaHeadToken, { title: 'Torn gowning bag' });
    const freshId = fresh.body.data.id as string;
    // What the generic endpoint used to allow: a closure workflow for a deviation that never went
    // through submit-closure.
    await app.get(WorkflowService).submit(tenantId, 'Deviation', freshId, { userId: new mongoose.Types.ObjectId().toString(), fullName: 'Someone', roleId: new mongoose.Types.ObjectId().toString() });
    const instanceId = await pendingTaskFor(qaHeadToken, freshId);
    const refused = await request(server())
      .post(`/api/v1/workflow/instances/${instanceId}/act`)
      .set(auth(qaHeadToken))
      .send({ action: WorkflowAction.APPROVE, signingToken: await challenge(qaHeadToken), entitySnapshot: {} });
    expect(refused.status).toBe(HttpStatus.BAD_REQUEST);
    expect(refused.body.error.message).toContain('not awaiting QA closure');
    expect((await request(server()).get(`/api/v1/esign/Deviation/${freshId}/signatures`).set(auth(qaHeadToken))).body.data).toHaveLength(0);
    expect((await request(server()).get(`/api/v1/workflow/instances/${instanceId}`).set(auth(qaHeadToken))).body.data.status).toBe('in_progress');
  });
});
