import { HttpStatus, INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { BACKGROUND_REQUEST_HEADER, type AccessTokenPayload } from '@pharmaqms/shared';
import bcrypt from 'bcryptjs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Model } from 'mongoose';
import request from 'supertest';
import { AppModule } from '../../../app.module';
import { AllExceptionsFilter } from '../../../common/filters/all-exceptions.filter';
import { Role, RoleDocument } from '../schemas/role.schema';
import { AuthSession, AuthSessionDocument } from '../schemas/auth-session.schema';
import { User, UserDocument } from '../schemas/user.schema';

const MIN = 60_000;

function claims(token: string): AccessTokenPayload {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as AccessTokenPayload;
}

// PLT-1 (SPEC.md §5.3 "session timeout configurable (shorter on shared devices)" + §7.3 "session
// persists on registered devices"): idle logout / idle lock enforced by the SERVER.
describe('PLT-1 server-side session enforcement (SPEC §5.3 / §7.3)', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let tenantId: string;
  let sessionModel: Model<AuthSessionDocument>;

  const server = () => app.getHttpServer();
  // Any authenticated endpoint will do; this one has no permission gate.
  const probe = (token: string, background = false) => {
    const req = request(server()).get('/api/v1/auth/signing-pin').set('Authorization', `Bearer ${token}`);
    return background ? req.set(BACKGROUND_REQUEST_HEADER, '1') : req;
  };

  async function login(rememberDevice = false): Promise<{ accessToken: string; refreshToken: string; sid: string }> {
    const response = await request(server()).post('/api/v1/auth/login').send({ tenantId, email: 'op@example.com', password: 'Correct1!', rememberDevice });
    const tokens = response.body.data.tokens as { accessToken: string; refreshToken: string };
    return { ...tokens, sid: claims(tokens.accessToken).sid as string };
  }

  async function idleFor(sid: string, ms: number): Promise<void> {
    await sessionModel.updateOne({ tenantId, sessionId: sid }, { $set: { lastActivityAt: new Date(Date.now() - ms) } });
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri();
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    sessionModel = moduleFixture.get(getModelToken(AuthSession.name));
    const roleModel = moduleFixture.get<Model<RoleDocument>>(getModelToken(Role.name));
    const userModel = moduleFixture.get<Model<UserDocument>>(getModelToken(User.name));
    tenantId = new mongoose.Types.ObjectId().toString();
    const role = await roleModel.create({ tenantId, name: 'Operator', permissions: ['equipment:view'] });
    await userModel.create({ tenantId, email: 'op@example.com', fullName: 'Olivia Operator', passwordHash: await bcrypt.hash('Correct1!', 10), roleId: role._id });
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  it('PLT-1: login starts a server-side session and both tokens carry its id', async () => {
    const session = await login();
    expect(session.sid).toEqual(expect.any(String));
    expect(claims(session.refreshToken).sid).toBe(session.sid);
    const stored = await sessionModel.findOne({ tenantId, sessionId: session.sid });
    expect(stored).toMatchObject({ remembered: false, idleLogoutMinutes: 15, idleLockMinutes: 5, endedAt: null });
    expect((await probe(session.accessToken)).status).toBe(HttpStatus.OK);
  });

  it('PLT-1 (SPEC §5.3): an idle normal session is refused with SESSION_EXPIRED and a refresh cannot revive it', async () => {
    const session = await login();
    await idleFor(session.sid, 16 * MIN);

    const response = await probe(session.accessToken);
    expect(response.status).toBe(HttpStatus.UNAUTHORIZED);
    expect(response.body.error.code).toBe('SESSION_EXPIRED');
    expect((await sessionModel.findOne({ tenantId, sessionId: session.sid }))?.endReason).toBe('idle_timeout');

    const refresh = await request(server()).post('/api/v1/auth/refresh').send({ refreshToken: session.refreshToken });
    expect(refresh.status).toBe(HttpStatus.UNAUTHORIZED);
  });

  it('PLT-1 (SPEC §7.3): an idle remembered device is locked (423) until the user re-enters their password', async () => {
    const session = await login(true);
    await idleFor(session.sid, 6 * MIN);

    const locked = await probe(session.accessToken);
    expect(locked.status).toBe(423);
    expect(locked.body.error.code).toBe('SESSION_LOCKED');
    expect((await request(server()).post('/api/v1/auth/heartbeat').set('Authorization', `Bearer ${session.accessToken}`)).status).toBe(423);

    const unlock = (credential: string) =>
      request(server()).post('/api/v1/auth/unlock').set('Authorization', `Bearer ${session.accessToken}`).send({ credential });
    expect((await unlock('wrong-password')).status).toBe(HttpStatus.UNAUTHORIZED);
    expect((await probe(session.accessToken)).status).toBe(423);

    expect((await unlock('Correct1!')).status).toBe(HttpStatus.OK);
    expect((await probe(session.accessToken)).status).toBe(HttpStatus.OK);
  });

  it('PLT-1: a token refresh on a locked remembered device keeps the lock (refreshing is not activity)', async () => {
    const session = await login(true);
    await idleFor(session.sid, 6 * MIN);
    expect((await probe(session.accessToken)).status).toBe(423);

    const refresh = await request(server()).post('/api/v1/auth/refresh').send({ refreshToken: session.refreshToken });
    expect(refresh.status).toBe(HttpStatus.OK);
    expect((await probe(refresh.body.data.tokens.accessToken as string)).status).toBe(423);
  });

  it('PLT-1: background polling never counts as activity, so an unattended screen still goes idle', async () => {
    const session = await login();
    await idleFor(session.sid, 10 * MIN);
    const before = (await sessionModel.findOne({ tenantId, sessionId: session.sid }))?.lastActivityAt.getTime();

    expect((await probe(session.accessToken, true)).status).toBe(HttpStatus.OK);
    expect((await sessionModel.findOne({ tenantId, sessionId: session.sid }))?.lastActivityAt.getTime()).toBe(before);

    // A real (non-background) request does count.
    expect((await probe(session.accessToken)).status).toBe(HttpStatus.OK);
    expect((await sessionModel.findOne({ tenantId, sessionId: session.sid }))?.lastActivityAt.getTime()).toBeGreaterThan(before as number);
  });

  it('PLT-1: signing out ends the server session, so its still-unexpired access token stops working', async () => {
    const session = await login();
    const logout = await request(server()).post('/api/v1/auth/logout').set('Authorization', `Bearer ${session.accessToken}`);
    expect(logout.status).toBe(HttpStatus.OK);

    const after = await probe(session.accessToken);
    expect(after.status).toBe(HttpStatus.UNAUTHORIZED);
    expect(after.body.error.code).toBe('SESSION_EXPIRED');
  });
});
