import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { AuditAction, ErrorCode } from '@pharmaqms/shared';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Model } from 'mongoose';
import { AppException } from '../../../common/exceptions/app.exception';
import { AuditModule } from '../../audit/audit.module';
import { AuditEvent, AuditEventDocument } from '../../audit/schemas/audit-event.schema';
import { Tenant, TenantSchema } from '../../tenant/schemas/tenant.schema';
import { AuthService } from '../auth.service';
import { AuthSession, AuthSessionSchema } from '../schemas/auth-session.schema';
import { SessionService } from '../session.service';
import { authConfig, loadAuthConfig } from '../config/auth.config';
import { ReauthenticationModule } from '../reauthentication.module';
import { ReauthenticationService } from '../reauthentication.service';
import { Role, RoleDocument, RoleSchema } from '../schemas/role.schema';
import { User, UserDocument, UserSchema } from '../schemas/user.schema';

const MAX_ATTEMPTS = loadAuthConfig().lockout.maxAttempts;

async function expectAppError(promise: Promise<unknown>, code: ErrorCode): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(AppException);
  await promise.catch((error: AppException) => {
    expect((error.getResponse() as { code: string }).code).toBe(code);
  });
}

describe('PLT-1 PLT-3 ReauthenticationService (SPEC §5.3 lockout on re-authentication)', () => {
  let mongod: MongoMemoryServer;
  let moduleRef: TestingModule;
  let reauth: ReauthenticationService;
  let authService: AuthService;
  let userModel: Model<UserDocument>;
  let roleModel: Model<RoleDocument>;
  let auditModel: Model<AuditEventDocument>;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [authConfig] }),
        JwtModule.register({}),
        MongooseModule.forRoot(mongod.getUri()),
        ReauthenticationModule,
        MongooseModule.forFeature([
          { name: User.name, schema: UserSchema },
          { name: Role.name, schema: RoleSchema },
          { name: Tenant.name, schema: TenantSchema },
          { name: AuthSession.name, schema: AuthSessionSchema },
        ]),
        AuditModule,
      ],
      providers: [AuthService, SessionService],
    }).compile();

    reauth = moduleRef.get(ReauthenticationService);
    authService = moduleRef.get(AuthService);
    userModel = moduleRef.get(getModelToken(User.name));
    roleModel = moduleRef.get(getModelToken(Role.name));
    auditModel = moduleRef.get(getModelToken(AuditEvent.name));
  });

  afterAll(async () => {
    await moduleRef.close();
    await mongod.stop();
  });

  async function seedUser(email = 'signer@example.com'): Promise<{ tenantId: string; userId: string }> {
    const tenantId = new mongoose.Types.ObjectId().toString();
    const role = await roleModel.create({ tenantId, name: 'QA Head', permissions: [] });
    const user = await userModel.create({
      tenantId,
      email,
      fullName: 'Signer One',
      passwordHash: await bcrypt.hash('Correct1!', 10),
      roleId: role._id,
    });
    return { tenantId, userId: user._id.toString() };
  }

  async function auditActions(tenantId: string, userId: string): Promise<string[]> {
    const events = await auditModel.find({ tenantId, entityType: 'User', entityId: userId }).sort({ occurredAt: 1, _id: 1 });
    return events.map((event) => event.action);
  }

  it('PLT-3: a wrong e-signature password counts as a failed attempt and is audited', async () => {
    const { tenantId, userId } = await seedUser();

    await expectAppError(reauth.verify(tenantId, userId, 'wrong', 'e_signature'), ErrorCode.AUTH_INVALID_CREDENTIALS);

    const user = await userModel.findById(userId);
    expect(user?.failedLoginAttempts).toBe(1);
    expect(await auditActions(tenantId, userId)).toEqual([AuditAction.CREDENTIAL_REAUTH_FAILED]);
  });

  it('PLT-1: the Nth consecutive wrong password locks the account, audited as ACCOUNT_LOCKED', async () => {
    const { tenantId, userId } = await seedUser();

    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt += 1) {
      await expectAppError(reauth.verify(tenantId, userId, 'wrong', 'e_signature'), ErrorCode.AUTH_INVALID_CREDENTIALS);
    }
    await expectAppError(reauth.verify(tenantId, userId, 'wrong', 'e_signature'), ErrorCode.AUTH_ACCOUNT_LOCKED);

    const user = await userModel.findById(userId);
    expect(user?.lockedUntil?.getTime()).toBeGreaterThan(Date.now());
    const actions = await auditActions(tenantId, userId);
    expect(actions).toHaveLength(MAX_ATTEMPTS);
    expect(actions[actions.length - 1]).toBe(AuditAction.ACCOUNT_LOCKED);
  });

  it('PLT-3: a locked account cannot sign even with the correct password (audited)', async () => {
    const { tenantId, userId } = await seedUser();
    await userModel.updateOne({ _id: userId }, { lockedUntil: new Date(Date.now() + 60_000), failedLoginAttempts: MAX_ATTEMPTS });

    await expectAppError(reauth.verify(tenantId, userId, 'Correct1!', 'e_signature'), ErrorCode.AUTH_ACCOUNT_LOCKED);

    expect(await auditActions(tenantId, userId)).toEqual([AuditAction.CREDENTIAL_REAUTH_FAILED]);
  });

  it('PLT-1: login and re-authentication share one consecutive-failure counter', async () => {
    const { tenantId, userId } = await seedUser('shared.counter@example.com');

    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt += 1) {
      await expect(
        authService.login({ tenantId, email: 'shared.counter@example.com', password: 'wrong', rememberDevice: false }),
      ).rejects.toBeInstanceOf(AppException);
    }
    await expectAppError(reauth.verify(tenantId, userId, 'wrong', 'e_signature'), ErrorCode.AUTH_ACCOUNT_LOCKED);
  });

  it('PLT-1: a correct password ends the run of failures and the reset is audited', async () => {
    const { tenantId, userId } = await seedUser();
    await expectAppError(reauth.verify(tenantId, userId, 'wrong', 'e_signature'), ErrorCode.AUTH_INVALID_CREDENTIALS);

    await reauth.verify(tenantId, userId, 'Correct1!', 'e_signature');

    const user = await userModel.findById(userId);
    expect(user?.failedLoginAttempts).toBe(0);
    expect(await auditActions(tenantId, userId)).toEqual([
      AuditAction.CREDENTIAL_REAUTH_FAILED,
      AuditAction.CREDENTIAL_REAUTH_SUCCEEDED,
    ]);
  });

  it('PLT-3: a clean e-signature re-authentication adds no extra audit event (the signature itself is the record)', async () => {
    const { tenantId, userId } = await seedUser();

    await reauth.verify(tenantId, userId, 'Correct1!', 'e_signature');

    expect(await auditActions(tenantId, userId)).toEqual([]);
  });

  it('PLT-1: every session unlock is audited, so a resumed shared-device session stays attributable', async () => {
    const { tenantId, userId } = await seedUser();

    await reauth.verify(tenantId, userId, 'Correct1!', 'session_unlock');

    expect(await auditActions(tenantId, userId)).toEqual([AuditAction.CREDENTIAL_REAUTH_SUCCEEDED]);
  });

  it('PLT-1: a re-lock after an expired lock is audited as ACCOUNT_LOCKED, not a plain failure', async () => {
    const { tenantId, userId } = await seedUser();
    await userModel.updateOne({ _id: userId }, { lockedUntil: new Date(Date.now() - 60_000), failedLoginAttempts: MAX_ATTEMPTS });

    await expectAppError(reauth.verify(tenantId, userId, 'wrong', 'e_signature'), ErrorCode.AUTH_ACCOUNT_LOCKED);

    expect(await auditActions(tenantId, userId)).toEqual([AuditAction.ACCOUNT_LOCKED]);
  });

  it('PLT-8 tenant isolation: a user id presented under another tenant is not found and nothing is counted', async () => {
    const { userId } = await seedUser();
    const otherTenantId = new mongoose.Types.ObjectId().toString();

    await expectAppError(reauth.verify(otherTenantId, userId, 'wrong', 'e_signature'), ErrorCode.UNAUTHENTICATED);

    const user = await userModel.findById(userId);
    expect(user?.failedLoginAttempts).toBe(0);
  });
});
