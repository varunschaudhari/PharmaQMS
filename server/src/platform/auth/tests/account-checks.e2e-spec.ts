import { HttpStatus, INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Model } from 'mongoose';
import request from 'supertest';
import { AppModule } from '../../../app.module';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { AuditEvent, AuditEventDocument } from '../../audit/schemas/audit-event.schema';
import { Role, RoleDocument } from '../schemas/role.schema';
import { User, UserDocument } from '../schemas/user.schema';

const PASSWORD = 'Correct1!';
const DAY = 24 * 60 * 60 * 1000;

// PLT-1 (SPEC.md §5.3): the account is checked on every request — deactivation, role and permission
// changes and password resets take effect at once — and an expired or administrator-set password
// must be changed before anything else can be done.
describe('PLT-1 account checks on every request (SPEC §5.3)', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let tenantId: string;
  let userModel: Model<UserDocument>;
  let roleModel: Model<RoleDocument>;
  let auditModel: Model<AuditEventDocument>;
  let adminToken: string;

  const server = () => app.getHttpServer();
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function signIn(email: string, password = PASSWORD) {
    return request(server()).post('/api/v1/auth/login').send({ tenantId, email, password });
  }
  async function tokenFor(email: string, password = PASSWORD): Promise<string> {
    return (await signIn(email, password)).body.data.tokens.accessToken as string;
  }
  async function seedUser(email: string, permissions: string[], extra: Partial<Record<string, unknown>> = {}) {
    const role = await roleModel.create({ tenantId, name: `Role for ${email}`, permissions });
    const user = await userModel.create({ tenantId, email, fullName: email.split('@')[0], passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: role._id, ...extra });
    return { user, role };
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri();
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    userModel = moduleFixture.get(getModelToken(User.name));
    roleModel = moduleFixture.get(getModelToken(Role.name));
    auditModel = moduleFixture.get(getModelToken(AuditEvent.name));
    tenantId = new mongoose.Types.ObjectId().toString();
    await seedUser('admin@example.com', ['admin:view', 'admin:create', 'admin:edit']);
    adminToken = await tokenFor('admin@example.com');
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('PLT-1: deactivating someone signs them out on their very next request, not when their token expires', async () => {
    const { user } = await seedUser('leaver@example.com', ['documents:view']);
    const token = await tokenFor('leaver@example.com');
    expect((await request(server()).get('/api/v1/documents').set(auth(token))).status).toBe(HttpStatus.OK);

    await request(server()).patch(`/api/v1/admin/users/${user._id.toString()}`).set(auth(adminToken)).send({ isActive: false, reason: 'Left the company.' }).expect(HttpStatus.OK);
    const after = await request(server()).get('/api/v1/documents').set(auth(token));
    expect(after.status).toBe(HttpStatus.UNAUTHORIZED);
    expect(after.body.error.code).toBe('AUTH_ACCOUNT_INACTIVE');
  });

  it('PLT-1: removing a permission from a role, or moving someone to another role, applies to their next request', async () => {
    const { user, role } = await seedUser('mover@example.com', ['documents:view']);
    const token = await tokenFor('mover@example.com');
    expect((await request(server()).get('/api/v1/documents').set(auth(token))).status).toBe(HttpStatus.OK);

    await roleModel.updateOne({ _id: role._id }, { $set: { permissions: [] } });
    expect((await request(server()).get('/api/v1/documents').set(auth(token))).status).toBe(HttpStatus.FORBIDDEN);

    const viewer = await roleModel.create({ tenantId, name: 'Document viewer', permissions: ['documents:view'] });
    await request(server()).patch(`/api/v1/admin/users/${user._id.toString()}`).set(auth(adminToken)).send({ roleId: viewer._id.toString(), reason: 'Moved to QA.' }).expect(HttpStatus.OK);
    expect((await request(server()).get('/api/v1/documents').set(auth(token))).status).toBe(HttpStatus.OK);
  });

  it('PLT-1: an expired password allows only changing it (and signing out); the new one must differ', async () => {
    await seedUser('expired@example.com', ['documents:view'], { passwordChangedAt: new Date(Date.now() - 400 * DAY) });
    const first = await signIn('expired@example.com');
    expect(first.body.data.mustChangePassword).toBe(true);
    const token = first.body.data.tokens.accessToken as string;

    const blocked = await request(server()).get('/api/v1/documents').set(auth(token));
    expect(blocked.status).toBe(HttpStatus.FORBIDDEN);
    expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await request(server()).post('/api/v1/auth/heartbeat').set(auth(token))).status).toBe(HttpStatus.OK);

    const same = await request(server()).post('/api/v1/auth/change-password').set(auth(token)).send({ currentPassword: PASSWORD, newPassword: PASSWORD });
    expect(same.status).toBe(HttpStatus.BAD_REQUEST);
    expect(same.body.error.message).toBe('Choose a password different from your current one.');

    await request(server()).post('/api/v1/auth/change-password').set(auth(token)).send({ currentPassword: PASSWORD, newPassword: 'Renewed1!' }).expect(HttpStatus.OK);
    // The session that changed it began before the change: sign in again.
    expect((await request(server()).get('/api/v1/documents').set(auth(token))).status).toBe(HttpStatus.UNAUTHORIZED);
    const again = await signIn('expired@example.com', 'Renewed1!');
    expect(again.body.data.mustChangePassword).toBe(false);
    expect((await request(server()).get('/api/v1/documents').set(auth(again.body.data.tokens.accessToken))).status).toBe(HttpStatus.OK);
  });

  it('PLT-1: an administrator resets a password to a temporary one — audited with the reason (never the password), sessions end, lockout clears, and the user must change it', async () => {
    const { user } = await seedUser('forgetful@example.com', ['documents:view'], { failedLoginAttempts: 5, lockedUntil: new Date(Date.now() + 30 * 60_000) });
    await userModel.updateOne({ _id: user._id }, { $set: { failedLoginAttempts: 0, lockedUntil: null } });
    const token = await tokenFor('forgetful@example.com');
    await userModel.updateOne({ _id: user._id }, { $set: { failedLoginAttempts: 5, lockedUntil: new Date(Date.now() + 30 * 60_000) } });

    const self = await request(server()).post(`/api/v1/admin/users/${(await userModel.findOne({ tenantId, email: 'admin@example.com' }))!._id.toString()}/reset-password`).set(auth(adminToken)).send({ temporaryPassword: 'Temp0rary!', reason: 'x' });
    expect(self.status).toBe(HttpStatus.BAD_REQUEST);
    const weak = await request(server()).post(`/api/v1/admin/users/${user._id.toString()}/reset-password`).set(auth(adminToken)).send({ temporaryPassword: 'short', reason: 'Forgot password.' });
    expect(weak.status).toBe(HttpStatus.BAD_REQUEST);

    const reset = await request(server()).post(`/api/v1/admin/users/${user._id.toString()}/reset-password`).set(auth(adminToken)).send({ temporaryPassword: 'Temp0rary!', reason: 'Forgot password (ticket 42).' });
    expect(reset.status).toBe(HttpStatus.CREATED);

    // Their existing session ended with the reset.
    expect((await request(server()).get('/api/v1/documents').set(auth(token))).status).toBe(HttpStatus.UNAUTHORIZED);
    // Lockout cleared; the temporary password works but must be changed first.
    const next = await signIn('forgetful@example.com', 'Temp0rary!');
    expect(next.body.data.mustChangePassword).toBe(true);
    expect((await request(server()).get('/api/v1/documents').set(auth(next.body.data.tokens.accessToken))).body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');

    const event = await auditModel.findOne({ tenantId, entityId: user._id.toString(), action: 'password_reset' });
    expect(event!.reason).toBe('Forgot password (ticket 42).');
    expect(JSON.stringify(event)).not.toContain('Temp0rary!');
    expect(JSON.stringify(event)).not.toContain('passwordHash');
  });

  it('PLT-1: a new account created by an administrator starts with a temporary password the user must change', async () => {
    const role = await roleModel.create({ tenantId, name: 'Operator', permissions: ['documents:view'] });
    await request(server()).post('/api/v1/admin/users').set(auth(adminToken)).send({ email: 'newbie@example.com', fullName: 'New Bie', password: 'Temp0rary!', roleId: role._id.toString() }).expect(HttpStatus.CREATED);
    const first = await signIn('newbie@example.com', 'Temp0rary!');
    expect(first.body.data.mustChangePassword).toBe(true);
    expect((await request(server()).get('/api/v1/documents').set(auth(first.body.data.tokens.accessToken))).status).toBe(HttpStatus.FORBIDDEN);
  });

  it('PLT-1: signing in to a deactivated account names it only after the password checks out, and the refusal is audited', async () => {
    const { user } = await seedUser('gone@example.com', ['documents:view'], { isActive: false });
    const wrong = await signIn('gone@example.com', 'Wrong1!');
    expect(wrong.status).toBe(HttpStatus.UNAUTHORIZED);
    expect(wrong.body.error.code).toBe('AUTH_INVALID_CREDENTIALS');
    const right = await signIn('gone@example.com');
    expect(right.status).toBe(HttpStatus.UNAUTHORIZED);
    expect(right.body.error.code).toBe('AUTH_ACCOUNT_INACTIVE');
    const refused = await auditModel.findOne({ tenantId, entityId: user._id.toString(), action: 'login_failure', reason: 'Login rejected: account is inactive.' });
    expect(refused).not.toBeNull();
  });
});
