import { HttpStatus, INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { AuditAction, DocumentType, DocumentVersionState, SignatureMeaning, WorkflowAction } from '@pharmaqms/shared';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Model } from 'mongoose';
import request from 'supertest';
import { AppModule } from '../../../app.module';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { AuditEvent, AuditEventDocument } from '../../../platform/audit/schemas/audit-event.schema';
import { Role, RoleDocument } from '../../../platform/auth/schemas/role.schema';
import { User, UserDocument } from '../../../platform/auth/schemas/user.schema';
import { NumberingScheme, NumberingSchemeDocument } from '../../../platform/numbering/schemas/numbering-scheme.schema';
import { Tenant, TenantDocument } from '../../../platform/tenant/schemas/tenant.schema';
import { DocumentDirectoryService } from '../mirrors/document-directory.service';

const PASSWORD = 'Correct1!';

describe('CAPA-6 CAPA-7 retraining and document-revision actions', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let auditModel: Model<AuditEventDocument>;
  let documentDirectory: DocumentDirectoryService;
  let tenantId: string;
  let qaToken: string;
  let ownerToken: string;
  let traineeToken: string;
  let operatorToken: string;
  let ownerId: string;
  let traineeId: string;
  let operatorRoleId: string;
  const documentId = new mongoose.Types.ObjectId().toString();
  const effectiveVersionId = new mongoose.Types.ObjectId().toString();
  const revisionId = new mongoose.Types.ObjectId().toString();
  const otherDocumentVersionId = new mongoose.Types.ObjectId().toString();

  const server = () => app.getHttpServer();
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function login(email: string): Promise<string> {
    const response = await request(server()).post('/api/v1/auth/login').send({ tenantId, email, password: PASSWORD });
    return response.body.data.tokens.accessToken as string;
  }

  async function challenge(token: string): Promise<string> {
    return (await request(server()).post('/api/v1/esign/challenge').set(auth(token)).send({ credential: PASSWORD })).body.data.signingToken as string;
  }

  async function poll<T>(read: () => Promise<T>, done: (value: T) => boolean, what: string): Promise<T> {
    let last = await read();
    for (let attempt = 0; attempt < 40 && !done(last); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      last = await read();
    }
    if (!done(last)) throw new Error(`Timed out waiting for ${what}`);
    return last;
  }

  function versionEvent(versionId: string, state: DocumentVersionState, versionLabel: string, docId = documentId, docNumber = 'SOP-PROD-007') {
    return {
      tenantId,
      documentId: docId,
      docNumber,
      title: 'Granulator cleaning',
      docType: DocumentType.SOP,
      versionId,
      versionLabel,
      state,
      changeRequestId: null,
      effectiveDate: state === DocumentVersionState.EFFECTIVE ? new Date().toISOString() : null,
      createdAt: new Date().toISOString(),
    };
  }

  async function approvedCapa(actions: Array<Record<string, unknown>>): Promise<{ id: string; actions: Array<{ id: string }> }> {
    const created = await request(server())
      .post('/api/v1/quality/capas')
      .set(auth(qaToken))
      .send({
        title: 'Prevent residue on granulator',
        source: 'audit',
        problemStatement: 'Residue found after cleaning.',
        ownerUserId: ownerId,
        targetDate: '2027-03-01',
        effectivenessCriteria: 'No residue findings in 3 months.',
        effectivenessCheckDate: '2027-06-01',
        actions,
      });
    expect(created.status).toBe(HttpStatus.CREATED);
    const capaId = created.body.data.id as string;
    await request(server()).post(`/api/v1/quality/capas/${capaId}/submit`).set(auth(qaToken)).expect(HttpStatus.CREATED);
    const tasks = await poll(
      async () => (await request(server()).get('/api/v1/workflow/my-pending-tasks').set(auth(qaToken))).body.data as Array<{ id: string; entityId: string }>,
      (list) => list.some((task) => task.entityId === capaId),
      'the CAPA plan approval task',
    );
    await request(server())
      .post(`/api/v1/workflow/instances/${tasks.find((task) => task.entityId === capaId)!.id}/act`)
      .set(auth(qaToken))
      .send({ action: WorkflowAction.APPROVE, signingToken: await challenge(qaToken), entitySnapshot: { capaId } })
      .expect(HttpStatus.CREATED);
    return poll(
      async () => (await request(server()).get(`/api/v1/quality/capas/${capaId}`).set(auth(qaToken))).body.data,
      (capa) => capa.status === 'in_progress',
      'the CAPA to be in progress',
    );
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri();
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    auditModel = moduleFixture.get(getModelToken(AuditEvent.name));
    documentDirectory = moduleFixture.get(DocumentDirectoryService);
    const roleModel = moduleFixture.get<Model<RoleDocument>>(getModelToken(Role.name));
    const userModel = moduleFixture.get<Model<UserDocument>>(getModelToken(User.name));
    const schemeModel = moduleFixture.get<Model<NumberingSchemeDocument>>(getModelToken(NumberingScheme.name));
    const tenantModel = moduleFixture.get<Model<TenantDocument>>(getModelToken(Tenant.name));
    const passwordHash = await bcrypt.hash(PASSWORD, 10);

    tenantId = (await tenantModel.create({ name: 'Linkage Pharma', slug: 'linkage-pharma' }))._id.toString();
    const qaRole = await roleModel.create({
      tenantId,
      name: 'QA Head',
      permissions: ['capa:view', 'capa:create', 'capa:edit', 'capa:approve', 'admin:create', 'documents:view'],
    });
    const plainRole = await roleModel.create({ tenantId, name: 'Engineer', permissions: [] });
    const operatorRole = await roleModel.create({ tenantId, name: 'Operator', permissions: [] });
    operatorRoleId = operatorRole._id.toString();
    await userModel.create({ tenantId, email: 'qa@example.com', fullName: 'Quinn Qahead', passwordHash, roleId: qaRole._id });
    ownerId = (await userModel.create({ tenantId, email: 'owner@example.com', fullName: 'Oren Owner', passwordHash, roleId: plainRole._id }))._id.toString();
    traineeId = (await userModel.create({ tenantId, email: 'trainee@example.com', fullName: 'Tara Trainee', passwordHash, roleId: plainRole._id }))._id.toString();
    await userModel.create({ tenantId, email: 'operator@example.com', fullName: 'Omkar Operator', passwordHash, roleId: operatorRole._id });
    await schemeModel.create({ tenantId, entityType: 'CAPA', prefix: 'CAPA', useDepartmentToken: false, paddingWidth: 4, yearlyReset: false });

    qaToken = await login('qa@example.com');
    ownerToken = await login('owner@example.com');
    traineeToken = await login('trainee@example.com');
    operatorToken = await login('operator@example.com');

    await request(server())
      .post('/api/v1/workflow/templates')
      .set(auth(qaToken))
      .send({ entityType: 'Capa', name: 'CAPA plan', steps: [{ name: 'QA', roleId: qaRole._id.toString(), signatureMeaning: SignatureMeaning.APPROVED_BY, rejectToStepIndex: null }] })
      .expect(HttpStatus.CREATED);

    // The Quality module's view of documents (normally fed by Documents' events).
    await documentDirectory.apply(versionEvent(effectiveVersionId, DocumentVersionState.EFFECTIVE, '2.0'));
    await documentDirectory.apply(versionEvent(otherDocumentVersionId, DocumentVersionState.EFFECTIVE, '1.0', new mongoose.Types.ObjectId().toString(), 'SOP-QC-001'));
  }, 120000);

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  const retrainingAction = (overrides: Record<string, unknown> = {}) => ({
    type: 'preventive',
    kind: 'retraining',
    description: 'Retrain on the revised cleaning SOP',
    ownerUserId: ownerId,
    dueDate: '2027-02-01',
    documentVersionId: effectiveVersionId,
    userIds: [traineeId],
    roleIds: [operatorRoleId],
    ...overrides,
  });

  it('CAPA-6: a retraining action needs a current document version and at least one user or role', async () => {
    const base = { title: 'x', source: 'audit', problemStatement: 'y', ownerUserId: ownerId, targetDate: '2027-03-01' };
    const noPeople = await request(server()).post('/api/v1/quality/capas').set(auth(qaToken)).send({ ...base, actions: [retrainingAction({ userIds: [], roleIds: [] })] });
    expect(noPeople.status).toBe(HttpStatus.BAD_REQUEST);
    await documentDirectory.apply(versionEvent(revisionId, DocumentVersionState.DRAFT, '3.0'));
    const notCurrent = await request(server()).post('/api/v1/quality/capas').set(auth(qaToken)).send({ ...base, actions: [retrainingAction({ documentVersionId: revisionId })] });
    expect(notCurrent.status).toBe(HttpStatus.BAD_REQUEST);
  });

  it('CAPA-6: on plan approval Training assigns the version to the chosen users and role holders; the owner can sign only once everyone has trained', async () => {
    const capa = await approvedCapa([retrainingAction()]);
    const actionId = capa.actions[0].id;

    // Training created pending assignments for the trainee and the operator (by role).
    for (const token of [traineeToken, operatorToken]) {
      await poll(
        async () => (await request(server()).get('/api/v1/training/my-assignments').set(auth(token))).body.data as Array<{ versionId: string; status: string }>,
        (list) => list.some((assignment) => assignment.versionId === effectiveVersionId && assignment.status === 'pending'),
        'the retraining assignment',
      );
    }
    const requested = await auditModel.findOne({ tenantId, entityType: 'Capa', entityId: capa.id, action: AuditAction.CAPA_RETRAINING_REQUESTED });
    expect(requested).not.toBeNull();
    expect(requested?.changes).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'users', newValue: 2 })]));

    const early = await request(server())
      .post(`/api/v1/quality/capas/${capa.id}/actions/${actionId}/complete`)
      .set(auth(ownerToken))
      .send({ signingToken: await challenge(ownerToken), completionNote: 'All retrained.' });
    expect(early.status).toBe(HttpStatus.BAD_REQUEST);
    expect(early.body.error.message).toContain('2 of 2');

    for (const token of [traineeToken, operatorToken]) {
      const mine = (await request(server()).get('/api/v1/training/my-assignments').set(auth(token))).body.data as Array<{ id: string; versionId: string }>;
      const assignment = mine.find((entry) => entry.versionId === effectiveVersionId)!;
      await request(server())
        .post(`/api/v1/training/assignments/${assignment.id}/complete`)
        .set(auth(token))
        .send({ signingToken: await challenge(token) })
        .expect(HttpStatus.CREATED);
    }

    const progressed = await poll(
      async () => (await request(server()).get(`/api/v1/quality/capas/${capa.id}`).set(auth(ownerToken))).body.data,
      (data) => data.actions[0].retraining?.trained === 2,
      'retraining progress to reach 2 of 2',
    );
    expect(progressed.actions[0].retraining).toMatchObject({ total: 2, trained: 2, docNumber: 'SOP-PROD-007', versionLabel: '2.0' });

    const signed = await request(server())
      .post(`/api/v1/quality/capas/${capa.id}/actions/${actionId}/complete`)
      .set(auth(ownerToken))
      .send({ signingToken: await challenge(ownerToken), completionNote: 'Everyone retrained on v2.0.' });
    expect(signed.status).toBe(HttpStatus.CREATED);
    expect(signed.body.data.actions[0].status).toBe('completed');
  });

  it('CAPA-7: the owner links a revision of the action\'s document; completion waits until the revision is Effective', async () => {
    const capa = await approvedCapa([
      { type: 'corrective', kind: 'document_revision', description: 'Revise the cleaning SOP', ownerUserId: ownerId, dueDate: '2027-02-15', documentId },
    ]);
    const actionId = capa.actions[0].id;
    const actionUrl = `/api/v1/quality/capas/${capa.id}/actions/${actionId}`;

    const wrongDocument = await request(server()).post(`${actionUrl}/revision`).set(auth(ownerToken)).send({ versionId: otherDocumentVersionId });
    expect(wrongDocument.status).toBe(HttpStatus.BAD_REQUEST);
    const intruder = await request(server()).post(`${actionUrl}/revision`).set(auth(traineeToken)).send({ versionId: revisionId });
    expect(intruder.status).toBe(HttpStatus.FORBIDDEN);

    const linked = await request(server()).post(`${actionUrl}/revision`).set(auth(ownerToken)).send({ versionId: revisionId });
    expect(linked.status).toBe(HttpStatus.CREATED);
    expect(linked.body.data.actions[0].revision).toMatchObject({ docNumber: 'SOP-PROD-007', versionLabel: '3.0', state: 'draft' });

    const early = await request(server()).post(`${actionUrl}/complete`).set(auth(ownerToken)).send({ signingToken: await challenge(ownerToken), completionNote: 'Revised.' });
    expect(early.status).toBe(HttpStatus.BAD_REQUEST);
    expect(early.body.error.message).toContain('not Effective');

    await documentDirectory.apply(versionEvent(revisionId, DocumentVersionState.EFFECTIVE, '3.0'));
    const done = await request(server()).post(`${actionUrl}/complete`).set(auth(ownerToken)).send({ signingToken: await challenge(ownerToken), completionNote: 'v3.0 is Effective.' });
    expect(done.status).toBe(HttpStatus.CREATED);
    expect(done.body.data.status).toBe('pending_effectiveness_check');
    expect(await auditModel.countDocuments({ tenantId, entityId: capa.id, action: AuditAction.CAPA_ACTION_REVISION_LINKED })).toBe(1);
  });
});
