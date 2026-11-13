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
import { Role, RoleDocument } from '../schemas/role.schema';
import { User, UserDocument } from '../schemas/user.schema';

describe('PLT-1 Auth HTTP surface', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let tenantId: string;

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
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('PLT-1: POST /auth/login succeeds with correct credentials and returns tokens', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ tenantId, email: 'qa.head@example.com', password: 'Correct1!' });

    expect(response.status).toBe(HttpStatus.OK);
    expect(response.body.data.tokens.accessToken).toEqual(expect.any(String));
    expect(response.body.data.tokens.refreshToken).toEqual(expect.any(String));
    expect(response.body.data.user.email).toBe('qa.head@example.com');
    expect(response.body.data.user.tenantId).toBe(tenantId);
  });

  it('PLT-1: POST /auth/login rejects an incorrect password with AUTH_INVALID_CREDENTIALS', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ tenantId, email: 'qa.head@example.com', password: 'wrong-password' });

    expect(response.status).toBe(HttpStatus.UNAUTHORIZED);
    expect(response.body.error.code).toBe('AUTH_INVALID_CREDENTIALS');
  });

  it('PLT-1: POST /auth/login returns a validation error for a malformed email', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ tenantId, email: 'not-an-email', password: 'Correct1!' });

    expect(response.status).toBe(HttpStatus.BAD_REQUEST);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('PLT-1: POST /auth/refresh returns new tokens for a valid refresh token', async () => {
    const loginResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ tenantId, email: 'qa.head@example.com', password: 'Correct1!' });
    const { refreshToken } = loginResponse.body.data.tokens;

    const refreshResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken });

    expect(refreshResponse.status).toBe(HttpStatus.OK);
    expect(refreshResponse.body.data.tokens.refreshToken).not.toBe(refreshToken);
  });

  it('PLT-1: POST /auth/refresh rejects a malformed refresh token', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: 'not-a-real-token' });

    expect(response.status).toBe(HttpStatus.UNAUTHORIZED);
    expect(response.body.error.code).toBe('AUTH_INVALID_REFRESH_TOKEN');
  });

  it('PLT-1: POST /auth/refresh returns a validation error when refreshToken is missing', async () => {
    const response = await request(app.getHttpServer()).post('/api/v1/auth/refresh').send({});

    expect(response.status).toBe(HttpStatus.BAD_REQUEST);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('PLT-1 (SPEC §5.3/§7.3): POST /auth/unlock resumes an idle-locked session with the correct password and audits who unlocked it', async () => {
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ tenantId, email: 'qa.head@example.com', password: 'Correct1!', rememberDevice: true });
    const token = login.body.data.tokens.accessToken as string;
    const userId = login.body.data.user.userId as string;
    const auditModel = app.get<Model<AuditEventDocument>>(getModelToken(AuditEvent.name));

    const wrong = await request(app.getHttpServer())
      .post('/api/v1/auth/unlock')
      .set('Authorization', `Bearer ${token}`)
      .send({ credential: 'not-my-password' });
    expect(wrong.status).toBe(HttpStatus.UNAUTHORIZED);
    expect(wrong.body.error.code).toBe('AUTH_INVALID_CREDENTIALS');

    const right = await request(app.getHttpServer())
      .post('/api/v1/auth/unlock')
      .set('Authorization', `Bearer ${token}`)
      .send({ credential: 'Correct1!' });
    expect(right.status).toBe(HttpStatus.OK);
    expect(right.body.data).toEqual({ unlocked: true });

    // Real audit events (not mocked): the failed attempt, then the attributable unlock.
    const actions = (await auditModel.find({ tenantId, entityType: 'User', entityId: userId }).sort({ occurredAt: 1, _id: 1 })).map((e) => e.action);
    expect(actions).toContain(AuditAction.CREDENTIAL_REAUTH_FAILED);
    expect(actions[actions.length - 1]).toBe(AuditAction.CREDENTIAL_REAUTH_SUCCEEDED);
  });

  it('PLT-1: POST /auth/unlock requires an authenticated session and a credential', async () => {
    const anonymous = await request(app.getHttpServer()).post('/api/v1/auth/unlock').send({ credential: 'Correct1!' });
    expect(anonymous.status).toBe(HttpStatus.UNAUTHORIZED);

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ tenantId, email: 'qa.head@example.com', password: 'Correct1!' });
    const missing = await request(app.getHttpServer())
      .post('/api/v1/auth/unlock')
      .set('Authorization', `Bearer ${login.body.data.tokens.accessToken as string}`)
      .send({});
    expect(missing.status).toBe(HttpStatus.BAD_REQUEST);
  });
});
