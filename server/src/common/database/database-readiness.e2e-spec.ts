import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { type Connection } from 'mongoose';
import { AppModule } from '../../app.module';
import { createCollectionsAndIndexes, readCollectionStates } from './database-readiness';

// SPEC §5.1 ("insert-only privileges") against a real MongoDB with authentication: the database is
// prepared the way staging is (db-indexes as the administrator, then role pharmaqmsApp built from
// the lists in ops/mongo/app-role.js), and the server is started with that restricted account.
const ROLE_SCRIPT = readFileSync(join(__dirname, '../../../../ops/mongo/app-role.js'), 'utf8');

function listFromRoleScript(pattern: RegExp): string[] {
  const match = pattern.exec(ROLE_SCRIPT);
  if (!match) throw new Error(`not found in app-role.js: ${pattern}`);
  return [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1]);
}
const APPEND_ONLY = listFromRoleScript(/const APPEND_ONLY = \[([^\]]*)\]/);
const DATABASE_WIDE_ACTIONS = listFromRoleScript(/resource: \{ db: DB_NAME, collection: '' \},\s*actions: \[([^\]]*)\]/);

describe('SPEC §5.1 the restricted database account (authentication on)', () => {
  let mongod: MongoMemoryServer;
  let root: Connection;
  let rootUri: string;
  let appUri: string;

  async function start(uri: string, restricted: boolean): Promise<INestApplication> {
    process.env.MONGODB_URI = uri;
    if (restricted) process.env.MONGODB_RESTRICTED_ACCOUNT = '1';
    else delete process.env.MONGODB_RESTRICTED_ACCOUNT;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = moduleRef.createNestApplication({ logger: false });
    try {
      await app.init();
    } catch (error) {
      await app.close().catch(() => undefined);
      throw error;
    }
    return app;
  }

  async function grantAppRole(except: string[] = []): Promise<void> {
    const db = root.useDb('pharmaqms');
    const names = (await db.db!.listCollections({}, { nameOnly: true }).toArray()).map((info) => info.name).filter((name) => !name.startsWith('system.'));
    const privileges = [
      { resource: { db: 'pharmaqms', collection: '' }, actions: DATABASE_WIDE_ACTIONS },
      ...names
        .filter((name) => !APPEND_ONLY.includes(name) && !except.includes(name))
        .map((name) => ({ resource: { db: 'pharmaqms', collection: name }, actions: ['update', 'remove'] })),
    ];
    const roles = (await db.db!.command({ rolesInfo: 'pharmaqmsApp' })) as { roles: unknown[] };
    if (roles.roles.length > 0) await db.db!.command({ updateRole: 'pharmaqmsApp', privileges, roles: [] });
    else await db.db!.command({ createRole: 'pharmaqmsApp', privileges, roles: [] });
  }

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create({ auth: { enable: true, customRootName: 'root', customRootPwd: 'Root-password-1' } });
    const { port } = new URL(mongod.getUri());
    rootUri = `mongodb://root:Root-password-1@127.0.0.1:${port}/pharmaqms?authSource=admin`;
    appUri = `mongodb://pharmaqms_app:App-password-1@127.0.0.1:${port}/pharmaqms?authSource=pharmaqms`;
    root = await mongoose.createConnection(rootUri).asPromise();

    // The db-indexes step, as the administrator.
    const indexer = await start(rootUri, false);
    await createCollectionsAndIndexes(indexer.get<Connection>(getConnectionToken()));
    await indexer.close();

    await grantAppRole();
    await root.useDb('pharmaqms').db!.command({ createUser: 'pharmaqms_app', pwd: 'App-password-1', roles: ['pharmaqmsApp'] });
  }, 180_000);

  afterAll(async () => {
    delete process.env.MONGODB_RESTRICTED_ACCOUNT;
    await root.close();
    await mongod.stop();
  });

  it('PLT-2 SPEC §5.1: app-role.js lists exactly the collections the code treats as append-only, and grants no collection or index creation', async () => {
    const indexer = await start(rootUri, false);
    const states = await readCollectionStates(indexer.get<Connection>(getConnectionToken()));
    await indexer.close();
    expect(states.filter((state) => state.appendOnly).map((state) => state.name).sort()).toEqual([...APPEND_ONLY].sort());
    expect(DATABASE_WIDE_ACTIONS).not.toContain('createIndex');
    expect(DATABASE_WIDE_ACTIONS).not.toContain('createCollection');
    // After db-indexes nothing is missing (the start-up check would otherwise refuse to start).
    expect(states.filter((state) => !state.exists || state.missingIndexes.length > 0)).toEqual([]);
  }, 120_000);

  it('SPEC §5.1: the server starts with the restricted account once db-indexes and the role sync have run', async () => {
    const app = await start(appUri, true);
    await app.close();
  }, 120_000);

  it('PLT-2 SPEC §5.1: the restricted account cannot add a TTL index to the audit trail, or edit it', async () => {
    const appConnection = await mongoose.createConnection(appUri).asPromise();
    try {
      const auditEvents = appConnection.db!.collection('auditEvents');
      await expect(auditEvents.createIndex({ createdAt: 1 }, { expireAfterSeconds: 1, name: 'ttl_attempt' })).rejects.toThrow(/not authorized/i);
      await expect(auditEvents.deleteMany({})).rejects.toThrow(/not authorized/i);
      await expect(appConnection.db!.command({ dropIndexes: 'auditEvents', index: '*' })).rejects.toThrow(/not authorized/i);
    } finally {
      await appConnection.close();
    }
  }, 60_000);

  it('PLT-2 SPEC §5.1: the server refuses to start if an append-only collection has an index that would delete documents', async () => {
    const auditEvents = root.useDb('pharmaqms').db!.collection('auditEvents');
    await auditEvents.createIndex({ createdAt: 1 }, { expireAfterSeconds: 3600, name: 'ttl_attempt' });
    try {
      await expect(start(appUri, true)).rejects.toThrow(/not ready for this release/);
    } finally {
      await auditEvents.dropIndex('ttl_attempt');
    }
  }, 120_000);

  it('SPEC §5.1: the server refuses to start when the role sync missed a collection, or an index is missing', async () => {
    await grantAppRole(['documents']);
    await expect(start(appUri, true)).rejects.toThrow(/not ready for this release/);
    await grantAppRole();

    await root.useDb('pharmaqms').db!.collection('numberingCounters').dropIndexes();
    await expect(start(appUri, true)).rejects.toThrow(/not ready for this release/);
  }, 120_000);
});
