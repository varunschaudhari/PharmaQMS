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
import { AuditEvent, AuditEventDocument } from '../../audit/schemas/audit-event.schema';
import { loadAuthConfig } from '../../auth/config/auth.config';
import { Role, RoleDocument } from '../../auth/schemas/role.schema';
import { User, UserDocument } from '../../auth/schemas/user.schema';

describe('PLT-3 E-Signature HTTP surface', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let tenantId: string;
  let accessToken: string;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    const userModel = moduleFixture.get<Model<UserDocument>>(getModelToken(User.name));
    const roleModel = moduleFixture.get<Model<RoleDocument>>(getModelToken(Role.name));

    tenantId = new mongoose.Types.ObjectId().toString();
    const role = await roleModel.create({ tenantId, name: 'QA Head', permissions: ['documents:approve'] });
    const passwordHash = await bcrypt.hash('Correct1!', 10);
    await userModel.create({
      tenantId,
      email: 'qa.head@example.com',
      fullName: 'QA Head',
      passwordHash,
      roleId: role._id,
    });

    const loginResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ tenantId, email: 'qa.head@example.com', password: 'Correct1!' });
    accessToken = loginResponse.body.data.tokens.accessToken;
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('PLT-3: POST /esign/challenge issues a signing token for the correct password', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/esign/challenge')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ credential: 'Correct1!' });

    expect(response.status).toBe(HttpStatus.OK);
    expect(response.body.data.signingToken).toEqual(expect.any(String));
  });

  it('PLT-3: POST /esign/challenge rejects an incorrect password', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/esign/challenge')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ credential: 'wrong-password' });

    expect(response.status).toBe(HttpStatus.UNAUTHORIZED);
    expect(response.body.error.code).toBe('AUTH_INVALID_CREDENTIALS');
  });

  it('PLT-3: POST /esign/challenge rejects requests without a valid session', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/esign/challenge')
      .send({ credential: 'Correct1!' });

    expect(response.status).toBe(HttpStatus.UNAUTHORIZED);
  });

  it('PLT-3: creating a signature without a signingToken is rejected (session-only signing rejected)', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/esign/signatures')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        meaning: 'approved_by',
        entityType: 'Document',
        entityId: 'doc-1',
        entitySnapshot: { title: 'SOP-1' },
      });

    expect(response.status).toBe(HttpStatus.UNAUTHORIZED);
  });

  it('PLT-3: signs an entity, records the meaning, and rejects reuse of the signing token', async () => {
    const challengeResponse = await request(app.getHttpServer())
      .post('/api/v1/esign/challenge')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ credential: 'Correct1!' });
    const { signingToken } = challengeResponse.body.data;

    const signResponse = await request(app.getHttpServer())
      .post('/api/v1/esign/signatures')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        signingToken,
        meaning: 'approved_by',
        entityType: 'Document',
        entityId: 'doc-42',
        entitySnapshot: { title: 'SOP-42', version: 1 },
        reason: 'Final approval',
      });

    expect(signResponse.status).toBe(HttpStatus.CREATED);
    expect(signResponse.body.data).toMatchObject({
      meaning: 'approved_by',
      entityType: 'Document',
      entityId: 'doc-42',
      reason: 'Final approval',
      userFullName: 'QA Head',
    });

    const historyResponse = await request(app.getHttpServer())
      .get('/api/v1/esign/Document/doc-42/signatures')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(historyResponse.body.data).toHaveLength(1);
    expect(historyResponse.body.data[0].meaning).toBe('approved_by');

    // Single-use: the SAME signingToken cannot sign a second time.
    const replayResponse = await request(app.getHttpServer())
      .post('/api/v1/esign/signatures')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        signingToken,
        meaning: 'reviewed_by',
        entityType: 'Document',
        entityId: 'doc-42',
        entitySnapshot: { title: 'SOP-42', version: 1 },
      });
    expect(replayResponse.status).toBe(HttpStatus.UNAUTHORIZED);
  });

  it('PLT-3: rejects a malformed create-signature payload (unknown meaning)', async () => {
    const challengeResponse = await request(app.getHttpServer())
      .post('/api/v1/esign/challenge')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ credential: 'Correct1!' });
    const { signingToken } = challengeResponse.body.data;

    const response = await request(app.getHttpServer())
      .post('/api/v1/esign/signatures')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        signingToken,
        meaning: 'not_a_real_meaning',
        entityType: 'Document',
        entityId: 'doc-1',
        entitySnapshot: {},
      });

    expect(response.status).toBe(HttpStatus.BAD_REQUEST);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('Iron Rule 5: an outsider tenant cannot read this tenant\'s signatures for the same entityType/entityId', async () => {
    const roleModel = app.get<Model<RoleDocument>>(getModelToken(Role.name));
    const userModel = app.get<Model<UserDocument>>(getModelToken(User.name));
    const outsiderTenantId = new mongoose.Types.ObjectId().toString();
    const outsiderRole = await roleModel.create({ tenantId: outsiderTenantId, name: 'QA Head', permissions: ['documents:approve'] });
    const passwordHash = await bcrypt.hash('Correct1!', 10);
    await userModel.create({ tenantId: outsiderTenantId, email: 'outsider@else.example', fullName: 'Outsider', passwordHash, roleId: outsiderRole._id });
    const outsiderLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ tenantId: outsiderTenantId, email: 'outsider@else.example', password: 'Correct1!' });
    const outsiderToken = outsiderLogin.body.data.tokens.accessToken as string;

    // 'doc-42' was signed by tenantId (this file's own tenant) in the test above — same
    // entityType/entityId, deliberately, to prove the outsider's query is scoped by their own
    // tenantId (from the JWT) and not by the entityId string alone.
    const response = await request(app.getHttpServer())
      .get('/api/v1/esign/Document/doc-42/signatures')
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(response.status).toBe(HttpStatus.OK);
    expect(response.body.data).toEqual([]);
  });

  it('PLT-3 / SPEC §5.3: repeated wrong signature passwords lock the account (audited) and login is then refused', async () => {
    const roleModel = app.get<Model<RoleDocument>>(getModelToken(Role.name));
    const userModel = app.get<Model<UserDocument>>(getModelToken(User.name));
    const auditModel = app.get<Model<AuditEventDocument>>(getModelToken(AuditEvent.name));
    const role = await roleModel.create({ tenantId, name: 'Approver', permissions: ['documents:approve'] });
    const signer = await userModel.create({
      tenantId,
      email: 'guesser@example.com',
      fullName: 'Password Guesser',
      passwordHash: await bcrypt.hash('Correct1!', 10),
      roleId: role._id,
    });
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ tenantId, email: 'guesser@example.com', password: 'Correct1!' });
    const token = login.body.data.tokens.accessToken as string;
    const maxAttempts = loadAuthConfig().lockout.maxAttempts;

    const statuses: number[] = [];
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const response = await request(app.getHttpServer())
        .post('/api/v1/esign/challenge')
        .set('Authorization', `Bearer ${token}`)
        .send({ credential: `wrong-${attempt}` });
      statuses.push(response.status);
    }
    expect(statuses.slice(0, -1).every((status) => status === HttpStatus.UNAUTHORIZED)).toBe(true);
    expect(statuses[statuses.length - 1]).toBe(HttpStatus.FORBIDDEN);

    // Even the correct password can no longer sign...
    const correctAfterLock = await request(app.getHttpServer())
      .post('/api/v1/esign/challenge')
      .set('Authorization', `Bearer ${token}`)
      .send({ credential: 'Correct1!' });
    expect(correctAfterLock.status).toBe(HttpStatus.FORBIDDEN);
    expect(correctAfterLock.body.error.code).toBe('AUTH_ACCOUNT_LOCKED');

    // ...or log in.
    const loginAfterLock = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ tenantId, email: 'guesser@example.com', password: 'Correct1!' });
    expect(loginAfterLock.status).toBe(HttpStatus.FORBIDDEN);

    // Real audit events (not mocked): every failure, the lock itself, and the post-lock attempt.
    const actions = (await auditModel.find({ tenantId, entityType: 'User', entityId: signer._id.toString() }).sort({ occurredAt: 1, _id: 1 })).map(
      (event) => event.action,
    );
    expect(actions.filter((action) => action === AuditAction.CREDENTIAL_REAUTH_FAILED)).toHaveLength(maxAttempts);
    expect(actions).toContain(AuditAction.ACCOUNT_LOCKED);
  });
});
