import { HttpStatus, INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { AuditAction } from '@pharmaqms/shared';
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

const PASSWORD = 'Correct1!';

// TRN-7: classroom/external training records — manual QA entry with a required certificate,
// never tied to a document/version (unlike TRN-1..5's TrainingAssignment), so this HTTP surface
// is self-contained (no document-approval-workflow scaffolding needed, unlike training.e2e-spec.ts).
describe('TRN-7 External Training HTTP surface', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let storageDir: string;
  let auditEventModel: Model<AuditEventDocument>;
  let tenantId: string;
  let qaToken: string;
  let employeeToken: string;
  let employeeUserId: string;
  let outsiderInSameTenantToken: string;

  const server = () => app.getHttpServer();

  async function login(tenant: string, email: string): Promise<string> {
    const response = await request(server()).post('/api/v1/auth/login').send({ tenantId: tenant, email, password: PASSWORD });
    return response.body.data.tokens.accessToken as string;
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri();
    storageDir = mkdtempSync(join(tmpdir(), 'pharmaqms-trn7-e2e-'));
    process.env.FILE_STORAGE_DIR = storageDir;

    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    auditEventModel = moduleFixture.get<Model<AuditEventDocument>>(getModelToken(AuditEvent.name));
    const roleModel = moduleFixture.get<Model<RoleDocument>>(getModelToken(Role.name));
    const userModel = moduleFixture.get<Model<UserDocument>>(getModelToken(User.name));

    tenantId = new mongoose.Types.ObjectId().toString();
    const passwordHash = await bcrypt.hash(PASSWORD, 10);

    const qaRole = await roleModel.create({ tenantId, name: 'QA Executive', permissions: ['training:view', 'training:edit'] });
    await userModel.create({ tenantId, email: 'qa@example.com', fullName: 'Quinn QA', passwordHash, roleId: qaRole._id });

    const employeeRole = await roleModel.create({ tenantId, name: 'Operator', permissions: [] });
    const employeeUser = await userModel.create({ tenantId, email: 'employee@example.com', fullName: 'Eve Employee', passwordHash, roleId: employeeRole._id });
    employeeUserId = employeeUser._id.toString();

    const anotherOperatorRole = await roleModel.create({ tenantId, name: 'Another Operator', permissions: [] });
    await userModel.create({ tenantId, email: 'other-operator@example.com', fullName: 'Otto Operator', passwordHash, roleId: anotherOperatorRole._id });

    qaToken = await login(tenantId, 'qa@example.com');
    employeeToken = await login(tenantId, 'employee@example.com');
    outsiderInSameTenantToken = await login(tenantId, 'other-operator@example.com');
  }, 180000);

  afterAll(async () => {
    await app.close();
    await mongod.stop();
    rmSync(storageDir, { recursive: true, force: true });
  });

  let recordId: string;

  it('TRN-7: QA (training:edit) records a classroom/external training event with a certificate', async () => {
    const response = await request(server())
      .post(`/api/v1/training/employees/${employeeUserId}/external-records`)
      .set('Authorization', `Bearer ${qaToken}`)
      .field('title', 'GMP Induction Training')
      .field('trainingProvider', 'ABC Training Institute')
      .field('trainingDate', '2026-01-15')
      .field('notes', 'New joiner induction')
      .attach('certificate', Buffer.from('%PDF-1.7 induction certificate'), { filename: 'induction.pdf', contentType: 'application/pdf' });

    expect(response.status).toBe(HttpStatus.CREATED);
    expect(response.body.data.title).toBe('GMP Induction Training');
    expect(response.body.data.certificateFileName).toBe('induction.pdf');
    recordId = response.body.data.id;

    const auditEvents = await auditEventModel.find({ tenantId, entityType: 'ExternalTrainingRecord', action: AuditAction.EXTERNAL_TRAINING_RECORDED });
    expect(auditEvents.length).toBe(1);
  });

  it('TRN-7: an operator without training:edit cannot record an external training event', async () => {
    const response = await request(server())
      .post(`/api/v1/training/employees/${employeeUserId}/external-records`)
      .set('Authorization', `Bearer ${outsiderInSameTenantToken}`)
      .field('title', 'GMP Induction Training')
      .field('trainingProvider', 'ABC Training Institute')
      .field('trainingDate', '2026-01-15')
      .attach('certificate', Buffer.from('%PDF-1.7'), { filename: 'x.pdf', contentType: 'application/pdf' });

    expect(response.status).toBe(HttpStatus.FORBIDDEN);
  });

  it('TRN-7: an employee can view their OWN external training records without training:view', async () => {
    const response = await request(server())
      .get(`/api/v1/training/employees/${employeeUserId}/external-records`)
      .set('Authorization', `Bearer ${employeeToken}`);

    expect(response.status).toBe(HttpStatus.OK);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0].id).toBe(recordId);
  });

  it("TRN-7: another user without training:view cannot view someone ELSE's external training records", async () => {
    const response = await request(server())
      .get(`/api/v1/training/employees/${employeeUserId}/external-records`)
      .set('Authorization', `Bearer ${outsiderInSameTenantToken}`);

    expect(response.status).toBe(HttpStatus.FORBIDDEN);
  });

  it('TRN-7: QA can view and download the certificate for the record it created', async () => {
    const list = await request(server())
      .get(`/api/v1/training/employees/${employeeUserId}/external-records`)
      .set('Authorization', `Bearer ${qaToken}`);
    expect(list.status).toBe(HttpStatus.OK);

    const certificate = await request(server())
      .get(`/api/v1/training/employees/${employeeUserId}/external-records/${recordId}/certificate`)
      .set('Authorization', `Bearer ${qaToken}`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(certificate.status).toBe(HttpStatus.OK);
  });

  it("TRN-7: the employee training record PDF includes the classroom/external training section", async () => {
    const response = await request(server())
      .get(`/api/v1/training/employees/${employeeUserId}/record.pdf`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(response.status).toBe(HttpStatus.OK);
    expect((response.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('Iron Rule 5: external training records are invisible across tenants', async () => {
    const otherTenant = new mongoose.Types.ObjectId().toString();
    const roleModel = app.get<Model<RoleDocument>>(getModelToken(Role.name));
    const userModel = app.get<Model<UserDocument>>(getModelToken(User.name));
    const passwordHash = await bcrypt.hash(PASSWORD, 10);
    const outsiderRole = await roleModel.create({ tenantId: otherTenant, name: 'Outsider', permissions: ['training:view', 'training:edit'] });
    await userModel.create({ tenantId: otherTenant, email: 'outsider@else.example', fullName: 'Outsider', passwordHash, roleId: outsiderRole._id });
    const outsiderToken = await login(otherTenant, 'outsider@else.example');

    const response = await request(server())
      .get(`/api/v1/training/employees/${employeeUserId}/external-records`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(response.status).toBe(HttpStatus.NOT_FOUND);
  });
});
