import { HttpStatus, INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { ALL_PERMISSION_KEYS, AuditAction, type AccessTokenPayload } from '@pharmaqms/shared';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Model } from 'mongoose';
import request from 'supertest';
import { AppModule } from '../../../app.module';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { AuditEvent, AuditEventDocument } from '../../audit/schemas/audit-event.schema';
import { Role, RoleDocument } from '../../auth/schemas/role.schema';
import { User, UserDocument } from '../../auth/schemas/user.schema';

function claims(token: string): AccessTokenPayload {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as AccessTokenPayload;
}

describe('PLT-1 PLT-8 Role / permission-matrix administration (SPEC §5.3)', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let tenantId: string;
  let adminToken: string;
  let operatorRoleId: string;
  let adminRoleId: string;
  let roleModel: Model<RoleDocument>;
  let userModel: Model<UserDocument>;
  let auditModel: Model<AuditEventDocument>;

  const server = () => app.getHttpServer();

  async function seedUser(tid: string, email: string, roleId: unknown, isActive = true): Promise<void> {
    await userModel.create({ tenantId: tid, email, fullName: email.split('@')[0], passwordHash: await bcrypt.hash('Correct1!', 10), roleId, isActive });
  }

  async function login(tid: string, email: string): Promise<{ accessToken: string; refreshToken: string }> {
    const response = await request(server()).post('/api/v1/auth/login').send({ tenantId: tid, email, password: 'Correct1!' });
    return response.body.data.tokens;
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri();
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    roleModel = moduleFixture.get(getModelToken(Role.name));
    userModel = moduleFixture.get(getModelToken(User.name));
    auditModel = moduleFixture.get(getModelToken(AuditEvent.name));

    tenantId = new mongoose.Types.ObjectId().toString();
    const adminRole = await roleModel.create({ tenantId, name: 'Tenant Admin', permissions: ALL_PERMISSION_KEYS });
    const operatorRole = await roleModel.create({ tenantId, name: 'Operator', permissions: ['equipment:view'] });
    adminRoleId = adminRole._id.toString();
    operatorRoleId = operatorRole._id.toString();
    await seedUser(tenantId, 'admin@example.com', adminRole._id);
    await seedUser(tenantId, 'operator@example.com', operatorRole._id);
    adminToken = (await login(tenantId, 'admin@example.com')).accessToken;
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('PLT-8 (SPEC §5.3): an admin creates a role from the permission matrix and lists it with its user count', async () => {
    const created = await request(server())
      .post('/api/v1/admin/roles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'QC Analyst', permissions: ['documents:view', 'equipment:view', 'documents:view'] });
    expect(created.status).toBe(HttpStatus.CREATED);
    expect(created.body.data.permissions).toEqual(['documents:view', 'equipment:view']);

    const list = await request(server()).get('/api/v1/admin/roles').set('Authorization', `Bearer ${adminToken}`);
    expect(list.status).toBe(HttpStatus.OK);
    const operator = list.body.data.find((r: { name: string }) => r.name === 'Operator');
    expect(operator.userCount).toBe(1);
    expect(list.body.data.map((r: { name: string }) => r.name)).toContain('QC Analyst');
  });

  it('PLT-2 / SPEC §5.1: editing a role requires a reason, and the old → new permissions and reason are audited', async () => {
    const noReason = await request(server())
      .patch(`/api/v1/admin/roles/${operatorRoleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permissions: ['equipment:view', 'equipment:create'] });
    expect(noReason.status).toBe(HttpStatus.BAD_REQUEST);

    const edited = await request(server())
      .patch(`/api/v1/admin/roles/${operatorRoleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permissions: ['equipment:view', 'equipment:create'], reason: 'Operators now register new equipment.' });
    expect(edited.status).toBe(HttpStatus.OK);
    expect(edited.body.data.permissions).toEqual(['equipment:create', 'equipment:view']);

    const event = await auditModel.findOne({ tenantId, entityType: 'Role', entityId: operatorRoleId, action: AuditAction.UPDATE });
    expect(event?.reason).toBe('Operators now register new equipment.');
    expect(event?.changes.some((change) => change.field === 'permissions')).toBe(true);
  });

  it('PLT-1: a permission change reaches the user at their next token refresh', async () => {
    const operator = await login(tenantId, 'operator@example.com');
    expect(claims(operator.accessToken).permissions).not.toContain('documents:view');

    await request(server())
      .patch(`/api/v1/admin/roles/${operatorRoleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permissions: ['equipment:view', 'equipment:create', 'documents:view'], reason: 'Operators read SOPs in-app.' });

    const refreshed = await request(server()).post('/api/v1/auth/refresh').send({ refreshToken: operator.refreshToken });
    expect(claims(refreshed.body.data.tokens.accessToken).permissions).toContain('documents:view');
  });

  it('Iron Rule 7: unknown permission keys and duplicate role names are rejected', async () => {
    const badKey = await request(server())
      .post('/api/v1/admin/roles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Bogus', permissions: ['documents:delete'] });
    expect(badKey.status).toBe(HttpStatus.BAD_REQUEST);

    const duplicate = await request(server())
      .post('/api/v1/admin/roles')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Operator', permissions: [] });
    expect(duplicate.status).toBe(HttpStatus.CONFLICT);
    expect(duplicate.body.error.code).toBe('CONFLICT');
  });

  it('PLT-1: removing admin:edit from the only admin role is refused, so the tenant can never lock itself out', async () => {
    const withoutAdminEdit = ALL_PERMISSION_KEYS.filter((key) => key !== 'admin:edit');
    const refused = await request(server())
      .patch(`/api/v1/admin/roles/${adminRoleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permissions: withoutAdminEdit, reason: 'Trying to drop admin.' });
    expect(refused.status).toBe(HttpStatus.BAD_REQUEST);
    expect(refused.body.error.message).toContain('admin:edit');

    // An INACTIVE admin elsewhere doesn't count…
    const spare = await roleModel.create({ tenantId, name: 'Backup Admin', permissions: ['admin:view', 'admin:edit'] });
    await seedUser(tenantId, 'former.admin@example.com', spare._id, false);
    const stillRefused = await request(server())
      .patch(`/api/v1/admin/roles/${adminRoleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permissions: withoutAdminEdit, reason: 'Trying to drop admin.' });
    expect(stillRefused.status).toBe(HttpStatus.BAD_REQUEST);

    // …an ACTIVE one does.
    await seedUser(tenantId, 'backup.admin@example.com', spare._id, true);
    const allowed = await request(server())
      .patch(`/api/v1/admin/roles/${adminRoleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permissions: withoutAdminEdit, reason: 'Admin duties moved to the Backup Admin role.' });
    expect(allowed.status).toBe(HttpStatus.OK);
  });

  it('PLT-1: deactivating the last active admin, or moving them to a non-admin role, is refused too', async () => {
    const soloTenantId = new mongoose.Types.ObjectId().toString();
    const soloAdminRole = await roleModel.create({ tenantId: soloTenantId, name: 'Tenant Admin', permissions: ALL_PERMISSION_KEYS });
    const viewerRole = await roleModel.create({ tenantId: soloTenantId, name: 'Viewer', permissions: ['documents:view'] });
    await seedUser(soloTenantId, 'solo.admin@example.com', soloAdminRole._id);
    const soloAdmin = await userModel.findOne({ tenantId: soloTenantId, email: 'solo.admin@example.com' });
    const soloToken = (await login(soloTenantId, 'solo.admin@example.com')).accessToken;
    const patchSelf = (body: Record<string, unknown>) =>
      request(server()).patch(`/api/v1/admin/users/${soloAdmin?._id.toString() as string}`).set('Authorization', `Bearer ${soloToken}`).send(body);

    const deactivate = await patchSelf({ isActive: false, reason: 'Leaving.' });
    expect(deactivate.status).toBe(HttpStatus.BAD_REQUEST);
    expect(deactivate.body.error.message).toContain('admin:edit');

    const demote = await patchSelf({ roleId: viewerRole._id.toString(), reason: 'Stepping down.' });
    expect(demote.status).toBe(HttpStatus.BAD_REQUEST);

    // Once a second active admin exists, the same change is allowed.
    await seedUser(soloTenantId, 'second.admin@example.com', soloAdminRole._id);
    expect((await patchSelf({ roleId: viewerRole._id.toString(), reason: 'Handing over to the second admin.' })).status).toBe(HttpStatus.OK);
  });

  it('PLT-1: a user without admin permissions cannot list or edit roles', async () => {
    const operator = await login(tenantId, 'operator@example.com');
    const list = await request(server()).get('/api/v1/admin/roles').set('Authorization', `Bearer ${operator.accessToken}`);
    expect(list.status).toBe(HttpStatus.FORBIDDEN);
    const edit = await request(server())
      .patch(`/api/v1/admin/roles/${operatorRoleId}`)
      .set('Authorization', `Bearer ${operator.accessToken}`)
      .send({ permissions: ALL_PERMISSION_KEYS, reason: 'Self-promotion attempt.' });
    expect(edit.status).toBe(HttpStatus.FORBIDDEN);
  });

  it("Iron Rule 5: another tenant's admin can neither see nor edit this tenant's roles", async () => {
    const otherTenantId = new mongoose.Types.ObjectId().toString();
    const otherAdminRole = await roleModel.create({ tenantId: otherTenantId, name: 'Tenant Admin', permissions: ALL_PERMISSION_KEYS });
    await seedUser(otherTenantId, 'outsider@else.example', otherAdminRole._id);
    const outsider = await login(otherTenantId, 'outsider@else.example');

    const list = await request(server()).get('/api/v1/admin/roles').set('Authorization', `Bearer ${outsider.accessToken}`);
    expect(list.body.data.map((r: { id: string }) => r.id)).not.toContain(operatorRoleId);

    const edit = await request(server())
      .patch(`/api/v1/admin/roles/${operatorRoleId}`)
      .set('Authorization', `Bearer ${outsider.accessToken}`)
      .send({ permissions: [], reason: 'Cross-tenant attempt.' });
    expect(edit.status).toBe(HttpStatus.NOT_FOUND);
  });
});
