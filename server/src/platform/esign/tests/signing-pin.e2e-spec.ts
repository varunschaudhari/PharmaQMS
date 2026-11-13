import { HttpStatus, INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { ALL_PERMISSION_KEYS, AuditAction, CredentialType, type AccessTokenPayload } from '@pharmaqms/shared';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Model } from 'mongoose';
import request from 'supertest';
import { AppModule } from '../../../app.module';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { AuditEvent, AuditEventDocument } from '../../audit/schemas/audit-event.schema';
import { Role, RoleDocument } from '../../auth/schemas/role.schema';
import { User, UserDocument } from '../../auth/schemas/user.schema';
import { Tenant, TenantDocument } from '../../tenant/schemas/tenant.schema';

function claims(token: string): AccessTokenPayload {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as AccessTokenPayload;
}

// PLT-3 (SPEC.md §5.2): "Signing requires re-authentication at the moment of signing: password or
// PIN re-entry (configurable per tenant)."
describe('PLT-3 signing PIN (SPEC §5.2 password-or-PIN, per tenant)', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let pinTenantId: string;
  let userModel: Model<UserDocument>;
  let auditModel: Model<AuditEventDocument>;
  let signerToken: string;
  let signerId: string;
  let adminToken: string;

  const server = () => app.getHttpServer();
  const challenge = (token: string, credential: string) =>
    request(server()).post('/api/v1/esign/challenge').set('Authorization', `Bearer ${token}`).send({ credential });

  async function seedTenant(credentialType: CredentialType, tenantModel: Model<TenantDocument>, roleModel: Model<RoleDocument>) {
    const tenant = await tenantModel.create({ name: `Tenant ${credentialType}`, slug: `tenant-${credentialType}-${Date.now()}`, settings: { signatureCredentialType: credentialType } });
    const tenantId = tenant._id.toString();
    const role = await roleModel.create({ tenantId, name: 'Tenant Admin', permissions: ALL_PERMISSION_KEYS });
    return { tenantId, roleId: role._id };
  }

  async function seedUserAndLogin(tenantId: string, roleId: unknown, email: string): Promise<{ token: string; userId: string }> {
    await userModel.create({ tenantId, email, fullName: email.split('@')[0], passwordHash: await bcrypt.hash('Correct1!', 10), roleId });
    const login = await request(server()).post('/api/v1/auth/login').send({ tenantId, email, password: 'Correct1!' });
    return { token: login.body.data.tokens.accessToken, userId: login.body.data.user.userId };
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
    auditModel = moduleFixture.get(getModelToken(AuditEvent.name));
    const tenantModel = moduleFixture.get<Model<TenantDocument>>(getModelToken(Tenant.name));
    const roleModel = moduleFixture.get<Model<RoleDocument>>(getModelToken(Role.name));

    const pinTenant = await seedTenant(CredentialType.PIN, tenantModel, roleModel);
    pinTenantId = pinTenant.tenantId;
    ({ token: signerToken, userId: signerId } = await seedUserAndLogin(pinTenantId, pinTenant.roleId, 'signer@pin.example'));
    ({ token: adminToken } = await seedUserAndLogin(pinTenantId, pinTenant.roleId, 'admin@pin.example'));
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('PLT-3: the access token tells the client this tenant signs with a PIN', () => {
    expect(claims(signerToken).signatureCredential).toBe('pin');
  });

  it('PLT-3: signing before a PIN is set is refused with SIGNING_PIN_NOT_SET and does not count as a failed attempt', async () => {
    const response = await challenge(signerToken, 'Correct1!');
    expect(response.status).toBe(HttpStatus.BAD_REQUEST);
    expect(response.body.error.code).toBe('SIGNING_PIN_NOT_SET');
    expect((await userModel.findById(signerId))?.failedLoginAttempts).toBe(0);
  });

  it('PLT-3: setting a PIN needs the current password and a non-trivial 6-digit PIN; the PIN is never audited', async () => {
    const auth = { Authorization: `Bearer ${signerToken}` };
    const trivial = await request(server()).post('/api/v1/auth/signing-pin').set(auth).send({ currentPassword: 'Correct1!', pin: '123456' });
    expect(trivial.status).toBe(HttpStatus.BAD_REQUEST);
    const short = await request(server()).post('/api/v1/auth/signing-pin').set(auth).send({ currentPassword: 'Correct1!', pin: '4802' });
    expect(short.status).toBe(HttpStatus.BAD_REQUEST);

    const wrongPassword = await request(server()).post('/api/v1/auth/signing-pin').set(auth).send({ currentPassword: 'nope', pin: '480213' });
    expect(wrongPassword.status).toBe(HttpStatus.UNAUTHORIZED);

    const ok = await request(server()).post('/api/v1/auth/signing-pin').set(auth).send({ currentPassword: 'Correct1!', pin: '480213' });
    expect(ok.status).toBe(HttpStatus.OK);
    expect(ok.body.data).toMatchObject({ isSet: true, signatureCredential: 'pin' });

    const stored = await userModel.findById(signerId).select('+pinHash');
    expect(stored?.pinHash).toMatch(/^\$2[aby]\$/); // bcrypt hash, not the PIN
    const events = await auditModel.find({ tenantId: pinTenantId, entityId: signerId, action: AuditAction.SIGNING_PIN_SET });
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0].toObject())).not.toContain('480213');
  });

  it('PLT-3: once set, signing accepts the PIN and rejects the password; a wrong PIN counts toward lockout', async () => {
    const withPassword = await challenge(signerToken, 'Correct1!');
    expect(withPassword.status).toBe(HttpStatus.UNAUTHORIZED);
    expect(withPassword.body.error.message).toBe('Incorrect PIN.');
    expect((await userModel.findById(signerId))?.failedLoginAttempts).toBe(1);

    const withPin = await challenge(signerToken, '480213');
    expect(withPin.status).toBe(HttpStatus.OK);
    expect(withPin.body.data.signingToken).toEqual(expect.any(String));
    expect((await userModel.findById(signerId))?.failedLoginAttempts).toBe(0);
  });

  it('PLT-3 / SPEC §5.1: an admin reset clears the PIN (audited with its reason) until the user sets a new one', async () => {
    const noReason = await request(server())
      .post(`/api/v1/admin/users/${signerId}/reset-signing-pin`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(noReason.status).toBe(HttpStatus.BAD_REQUEST);

    const reset = await request(server())
      .post(`/api/v1/admin/users/${signerId}/reset-signing-pin`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'User reports the PIN was seen by a colleague.' });
    expect(reset.status).toBe(HttpStatus.CREATED);
    expect(reset.body.data.hasSigningPin).toBe(false);

    const event = await auditModel.findOne({ tenantId: pinTenantId, entityId: signerId, action: AuditAction.SIGNING_PIN_RESET });
    expect(event?.reason).toBe('User reports the PIN was seen by a colleague.');

    const afterReset = await challenge(signerToken, '480213');
    expect(afterReset.body.error.code).toBe('SIGNING_PIN_NOT_SET');
  });

  it('PLT-3: a password tenant keeps signing with the password, PIN or not', async () => {
    const tenantModel = app.get<Model<TenantDocument>>(getModelToken(Tenant.name));
    const roleModel = app.get<Model<RoleDocument>>(getModelToken(Role.name));
    const passwordTenant = await seedTenant(CredentialType.PASSWORD, tenantModel, roleModel);
    const { token } = await seedUserAndLogin(passwordTenant.tenantId, passwordTenant.roleId, 'signer@password.example');
    expect(claims(token).signatureCredential).toBe('password');

    await request(server()).post('/api/v1/auth/signing-pin').set('Authorization', `Bearer ${token}`).send({ currentPassword: 'Correct1!', pin: '480213' });
    expect((await challenge(token, 'Correct1!')).status).toBe(HttpStatus.OK);
    expect((await challenge(token, '480213')).status).toBe(HttpStatus.UNAUTHORIZED);
  });
});
