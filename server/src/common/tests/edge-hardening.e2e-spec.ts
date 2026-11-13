import { HttpStatus, INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { ALL_PERMISSION_KEYS } from '@pharmaqms/shared';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Model } from 'mongoose';
import request from 'supertest';
import { AppModule } from '../../app.module';
import { Role, RoleDocument } from '../../platform/auth/schemas/role.schema';
import { User, UserDocument } from '../../platform/auth/schemas/user.schema';
import { AllExceptionsFilter } from '../filters/all-exceptions.filter';

// Iron Rule 7 (validation at the edge) + SPEC.md §5.4 (ALCOA+ original/accurate): malformed input
// is a 4xx with the standard error shape, never a 500; uploaded file names survive intact.
describe('PLT-1 TRN-7 edge hardening over HTTP', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let token: string;
  let employeeId: string;

  const server = () => app.getHttpServer();

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri();
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    const roleModel = moduleFixture.get<Model<RoleDocument>>(getModelToken(Role.name));
    const userModel = moduleFixture.get<Model<UserDocument>>(getModelToken(User.name));
    const tenantId = new mongoose.Types.ObjectId().toString();
    const role = await roleModel.create({ tenantId, name: 'QA Head', permissions: ALL_PERMISSION_KEYS });
    const passwordHash = await bcrypt.hash('Correct1!', 10);
    await userModel.create({ tenantId, email: 'qa@example.com', fullName: 'QA Head', passwordHash, roleId: role._id });
    const employee = await userModel.create({ tenantId, email: 'op@example.com', fullName: 'Olivia Operator', passwordHash, roleId: role._id });
    employeeId = employee._id.toString();
    const login = await request(server()).post('/api/v1/auth/login').send({ tenantId, email: 'qa@example.com', password: 'Correct1!' });
    token = login.body.data.tokens.accessToken;
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('Iron Rule 7: a malformed record id in the URL is a 404 NOT_FOUND, not a 500', async () => {
    for (const path of ['/api/v1/equipment/not-an-id', '/api/v1/admin/roles/123', `/api/v1/training/employees/xyz/external-records`]) {
      const response = await request(server()).get(path).set('Authorization', `Bearer ${token}`);
      expect(response.status).toBe(HttpStatus.NOT_FOUND);
      expect(response.body.error.code).toBe('NOT_FOUND');
    }
  });

  it('Iron Rule 7: authentication is still checked first, and free-form entity references are not mistaken for ids', async () => {
    expect((await request(server()).get('/api/v1/equipment/not-an-id')).status).toBe(HttpStatus.UNAUTHORIZED);
    const audit = await request(server()).get('/api/v1/audit/Document/doc-42/history').set('Authorization', `Bearer ${token}`);
    expect(audit.status).toBe(HttpStatus.OK);
  });

  it('Iron Rule 7: a malformed id inside a request body is a 400 VALIDATION_ERROR, not a 500', async () => {
    const response = await request(server())
      .patch(`/api/v1/admin/users/${employeeId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ roleId: 'not-a-role-id', reason: 'Testing input validation.' });
    expect(response.status).toBe(HttpStatus.BAD_REQUEST);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('TRN-7 / Iron Rule 7: an impossible date is rejected at the edge', async () => {
    const response = await request(server())
      .post(`/api/v1/training/employees/${employeeId}/external-records`)
      .set('Authorization', `Bearer ${token}`)
      .field('title', 'GMP Induction')
      .field('trainingProvider', 'ABC Institute')
      .field('trainingDate', '2026-02-30')
      .attach('certificate', Buffer.from('%PDF-1.7'), { filename: 'cert.pdf', contentType: 'application/pdf' });
    expect(response.status).toBe(HttpStatus.BAD_REQUEST);
  });

  it('TRN-7 / SPEC §5.4: a Hindi-named certificate keeps its real name and downloads without error', async () => {
    const hindiName = 'प्रमाणपत्र.pdf';
    const created = await request(server())
      .post(`/api/v1/training/employees/${employeeId}/external-records`)
      .set('Authorization', `Bearer ${token}`)
      .field('title', 'GMP Induction')
      .field('trainingProvider', 'ABC Institute')
      .field('trainingDate', '2026-01-15')
      .attach('certificate', Buffer.from('%PDF-1.7 certificate'), { filename: hindiName, contentType: 'application/pdf' });
    expect(created.status).toBe(HttpStatus.CREATED);
    expect(created.body.data.certificateFileName).toBe(hindiName);

    const download = await request(server())
      .get(`/api/v1/training/employees/${employeeId}/external-records/${created.body.data.id as string}/certificate`)
      .set('Authorization', `Bearer ${token}`);
    expect(download.status).toBe(HttpStatus.OK);
    expect(download.headers['content-disposition']).toContain(`filename*=UTF-8''${encodeURIComponent(hindiName)}`);
  });
});
