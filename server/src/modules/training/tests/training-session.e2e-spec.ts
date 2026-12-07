import { HttpStatus, INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { AuditAction } from '@pharmaqms/shared';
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
import { TRAINING_SESSION_NUMBERING_TYPE } from '../training-entity-types';

const PASSWORD = 'Correct1!';

// TRN-8: trainer-led sessions + QR attendance capture. Self-contained (no document-approval-
// workflow scaffolding needed, same reasoning as external-training.e2e-spec.ts).
describe('TRN-8 Training Session HTTP surface', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let auditEventModel: Model<AuditEventDocument>;
  let tenantId: string;
  let qaToken: string;
  let attendeeToken: string;
  let outsiderInSameTenantToken: string;

  const server = () => app.getHttpServer();

  async function login(tenant: string, email: string): Promise<string> {
    const response = await request(server()).post('/api/v1/auth/login').send({ tenantId: tenant, email, password: PASSWORD });
    return response.body.data.tokens.accessToken as string;
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri();

    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    auditEventModel = moduleFixture.get<Model<AuditEventDocument>>(getModelToken(AuditEvent.name));
    const roleModel = moduleFixture.get<Model<RoleDocument>>(getModelToken(Role.name));
    const userModel = moduleFixture.get<Model<UserDocument>>(getModelToken(User.name));
    const schemeModel = moduleFixture.get<Model<NumberingSchemeDocument>>(getModelToken(NumberingScheme.name));

    tenantId = new mongoose.Types.ObjectId().toString();
    const passwordHash = await bcrypt.hash(PASSWORD, 10);

    const qaRole = await roleModel.create({ tenantId, name: 'QA Executive', permissions: ['training:view', 'training:create'] });
    await userModel.create({ tenantId, email: 'qa@example.com', fullName: 'Quinn QA', passwordHash, roleId: qaRole._id });

    const attendeeRole = await roleModel.create({ tenantId, name: 'Operator', permissions: [] });
    await userModel.create({ tenantId, email: 'attendee@example.com', fullName: 'Eve Attendee', passwordHash, roleId: attendeeRole._id });

    const outsiderRole = await roleModel.create({ tenantId, name: 'Another Operator', permissions: [] });
    await userModel.create({ tenantId, email: 'other-operator@example.com', fullName: 'Otto Operator', passwordHash, roleId: outsiderRole._id });

    await schemeModel.create({ tenantId, entityType: TRAINING_SESSION_NUMBERING_TYPE, prefix: 'TRS', useDepartmentToken: false, paddingWidth: 4, yearlyReset: false });

    qaToken = await login(tenantId, 'qa@example.com');
    attendeeToken = await login(tenantId, 'attendee@example.com');
    outsiderInSameTenantToken = await login(tenantId, 'other-operator@example.com');
  }, 180000);

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  let sessionId: string;
  let scanCode: string;

  // Runs first on purpose: the next test asserts the first VALID session is TRS-0001, which proves
  // these rejected requests consumed no PLT-5 number (no gap in the sequence).
  it('TRN-8 / PLT-5 / Iron Rule 7: an invalid scheduledAt is rejected at the edge and consumes no session number', async () => {
    for (const scheduledAt of ['not-a-date', '2026-02-30T10:00:00Z', '2026-08-05T10:00']) {
      const response = await request(server())
        .post('/api/v1/training/sessions')
        .set('Authorization', `Bearer ${qaToken}`)
        .send({ title: 'Bad date', trainerName: 'Quinn QA', scheduledAt });
      expect(response.status).toBe(HttpStatus.BAD_REQUEST);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('TRN-8: QA (training:create) schedules a trainer-led session with a PLT-5 code and a QR code', async () => {
    const response = await request(server())
      .post('/api/v1/training/sessions')
      .set('Authorization', `Bearer ${qaToken}`)
      .send({ title: 'GMP Awareness Refresher', trainerName: 'Quinn QA', scheduledAt: new Date().toISOString(), location: 'Training Room A' });

    expect(response.status).toBe(HttpStatus.CREATED);
    expect(response.body.data.sessionCode).toBe('TRS-0001');
    expect(response.body.data.qr.code).toBeTruthy();
    sessionId = response.body.data.id;
    scanCode = response.body.data.qr.code;

    const auditEvents = await auditEventModel.find({ tenantId, entityType: 'TrainingSession', action: AuditAction.TRAINING_SESSION_CREATED });
    expect(auditEvents.length).toBe(1);
  });

  it('TRN-8: an operator without training:create cannot schedule a session', async () => {
    const response = await request(server())
      .post('/api/v1/training/sessions')
      .set('Authorization', `Bearer ${outsiderInSameTenantToken}`)
      .send({ title: 'Unauthorized Session', trainerName: 'Nobody', scheduledAt: '2026-08-07T09:00:00.000Z' });

    expect(response.status).toBe(HttpStatus.FORBIDDEN);
  });

  it("TRN-8: an attendee scans the session's QR code and marks their own presence", async () => {
    const resolved = await request(server()).get(`/api/v1/qr/resolve/${scanCode}`).set('Authorization', `Bearer ${attendeeToken}`);
    expect(resolved.status).toBe(HttpStatus.OK);
    expect(resolved.body.data.entityType).toBe('TrainingSession');
    expect(resolved.body.data.entityId).toBe(sessionId);

    const beforeScan = await request(server()).get(`/api/v1/training/sessions/${sessionId}/scan-view`).set('Authorization', `Bearer ${attendeeToken}`);
    expect(beforeScan.body.data.hasCheckedIn).toBe(false);
    expect(beforeScan.body.data.checkInOpen).toBe(true);

    const marked = await request(server()).post(`/api/v1/training/sessions/${sessionId}/attendance`).set('Authorization', `Bearer ${attendeeToken}`);
    expect(marked.status).toBe(HttpStatus.CREATED);

    // A re-scan is idempotent — same attendance record, not a duplicate/error.
    const markedAgain = await request(server()).post(`/api/v1/training/sessions/${sessionId}/attendance`).set('Authorization', `Bearer ${attendeeToken}`);
    expect(markedAgain.status).toBe(HttpStatus.CREATED);
    expect(markedAgain.body.data.id).toBe(marked.body.data.id);

    const afterScan = await request(server()).get(`/api/v1/training/sessions/${sessionId}/scan-view`).set('Authorization', `Bearer ${attendeeToken}`);
    expect(afterScan.body.data.hasCheckedIn).toBe(true);
    expect(afterScan.body.data.attendeeCount).toBe(1);
  });

  it('TRN-8: a session from an earlier day refuses check-in — a photo of its QR cannot be reused later', async () => {
    const past = await request(server())
      .post('/api/v1/training/sessions')
      .set('Authorization', `Bearer ${qaToken}`)
      .send({ title: 'Last Month', trainerName: 'Quinn QA', scheduledAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString() });
    const refused = await request(server()).post(`/api/v1/training/sessions/${past.body.data.id}/attendance`).set('Authorization', `Bearer ${attendeeToken}`);
    expect(refused.status).toBe(HttpStatus.BAD_REQUEST);
    expect(refused.body.error.message).toMatch(/^Check-in for this session closed at /);
  });

  it('TRN-8: QA sees the resolved attendee name in the roster', async () => {
    const response = await request(server()).get(`/api/v1/training/sessions/${sessionId}/attendees`).set('Authorization', `Bearer ${qaToken}`);
    expect(response.status).toBe(HttpStatus.OK);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0].userFullName).toBe('Eve Attendee');
  });

  it('TRN-8: an operator without training:view cannot list sessions or view the attendee roster', async () => {
    const list = await request(server()).get('/api/v1/training/sessions').set('Authorization', `Bearer ${outsiderInSameTenantToken}`);
    expect(list.status).toBe(HttpStatus.FORBIDDEN);

    const attendees = await request(server()).get(`/api/v1/training/sessions/${sessionId}/attendees`).set('Authorization', `Bearer ${outsiderInSameTenantToken}`);
    expect(attendees.status).toBe(HttpStatus.FORBIDDEN);
  });

  it('Iron Rule 5: a cross-tenant scan cannot resolve the code, and the session is invisible to an outsider', async () => {
    const otherTenant = new mongoose.Types.ObjectId().toString();
    const roleModel = app.get<Model<RoleDocument>>(getModelToken(Role.name));
    const userModel = app.get<Model<UserDocument>>(getModelToken(User.name));
    const passwordHash = await bcrypt.hash(PASSWORD, 10);
    const outsiderRole = await roleModel.create({ tenantId: otherTenant, name: 'Outsider', permissions: ['training:view'] });
    await userModel.create({ tenantId: otherTenant, email: 'outsider@else.example', fullName: 'Outsider', passwordHash, roleId: outsiderRole._id });
    const outsiderToken = await login(otherTenant, 'outsider@else.example');

    const scanAttempt = await request(server()).get(`/api/v1/qr/resolve/${scanCode}`).set('Authorization', `Bearer ${outsiderToken}`);
    expect(scanAttempt.status).toBe(HttpStatus.NOT_FOUND);

    const getAttempt = await request(server()).get(`/api/v1/training/sessions/${sessionId}`).set('Authorization', `Bearer ${outsiderToken}`);
    expect(getAttempt.status).toBe(HttpStatus.NOT_FOUND);
  });
});
