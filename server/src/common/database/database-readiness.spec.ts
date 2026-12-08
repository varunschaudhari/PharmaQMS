import { checkDatabaseReadiness, effectiveActions, type CollectionState, type DatabasePrivilege } from './database-readiness';

const DB = 'pharmaqms';
// Shaped like role pharmaqmsApp from ops/mongo/app-role.js.
const databaseWide: DatabasePrivilege = {
  resource: { db: DB, collection: '' },
  actions: ['find', 'insert', 'listCollections', 'listIndexes', 'collStats', 'dbStats', 'killCursors'],
};
const editable = (name: string): DatabasePrivilege => ({ resource: { db: DB, collection: name }, actions: ['update', 'remove'] });
const collection = (name: string, extra: Partial<CollectionState> = {}): CollectionState => ({
  name,
  appendOnly: false,
  exists: true,
  missingIndexes: [],
  expiresDocuments: [],
  ...extra,
});

describe('SPEC §5.1 database readiness check (restricted account)', () => {
  const collections = [collection('auditEvents', { appendOnly: true }), collection('documents')];

  it('SPEC §5.1: a database set up by db-indexes and sync-db-role passes', () => {
    expect(checkDatabaseReadiness({ db: DB, authenticated: true, privileges: [databaseWide, editable('documents')], collections })).toEqual([]);
  });

  it('SPEC §5.1: a collection or index the release added but db-indexes did not create is reported', () => {
    const problems = checkDatabaseReadiness({
      db: DB,
      authenticated: true,
      privileges: [databaseWide, editable('documents')],
      collections: [collection('auditEvents', { appendOnly: true, missingIndexes: ['{"tenantId":1,"createdAt":-1}'] }), collection('documents', { exists: false })],
    });
    expect(problems).toEqual([
      'auditEvents: missing indexes {"tenantId":1,"createdAt":-1} — run the db-indexes step (ops/staging/README.md)',
      'documents: the collection does not exist — run the db-indexes step (ops/staging/README.md)',
    ]);
  });

  it('SPEC §5.1: a new editable collection the role sync has not covered yet is reported (it could not be updated)', () => {
    expect(checkDatabaseReadiness({ db: DB, authenticated: true, privileges: [databaseWide], collections })).toEqual([
      'documents: the application account cannot update or remove — run sh ops/staging/sync-db-role.sh',
    ]);
  });

  it('PLT-2 SPEC §5.1: an append-only collection the account could edit, delete from or index is reported', () => {
    for (const privileges of [
      [databaseWide, editable('documents'), editable('auditEvents')],
      [{ ...databaseWide, actions: [...databaseWide.actions, 'createIndex'] }, editable('documents')],
      [{ resource: { anyResource: true }, actions: ['anyAction'] }],
    ]) {
      const problems = checkDatabaseReadiness({ db: DB, authenticated: true, privileges, collections });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(/^auditEvents: append-only, but the application account has /);
    }
  });

  it('PLT-2 SPEC §5.1: an append-only collection MongoDB would delete documents from (TTL index, capped) is reported', () => {
    const problems = checkDatabaseReadiness({
      db: DB,
      authenticated: true,
      privileges: [databaseWide, editable('documents')],
      collections: [collection('auditEvents', { appendOnly: true, expiresDocuments: ['TTL index createdAt_1'] }), collection('documents')],
    });
    expect(problems).toEqual([
      'auditEvents: append-only, but MongoDB would delete its documents (TTL index createdAt_1) — remove that as the database administrator',
    ]);
  });

  it('SPEC §5.1: a server not signed in to the database is refused', () => {
    expect(checkDatabaseReadiness({ db: DB, authenticated: false, privileges: [], collections })).toEqual([
      'the server is not signed in to the database with an account (MONGODB_URI has no user)',
    ]);
  });

  it('SPEC §5.1: rights granted database-wide, per collection, or on any resource all count', () => {
    const privileges: DatabasePrivilege[] = [databaseWide, editable('documents'), { resource: { db: 'other', collection: '' }, actions: ['remove'] }];
    expect([...effectiveActions(privileges, DB, 'documents')]).toEqual(expect.arrayContaining(['find', 'insert', 'update', 'remove']));
    expect(effectiveActions(privileges, DB, 'auditEvents').has('remove')).toBe(false);
    expect(effectiveActions([{ resource: { anyResource: true }, actions: ['update'] }], DB, 'auditEvents').has('update')).toBe(true);
  });
});
