import type { Connection } from 'mongoose';
import { isAppendOnlySchema } from './append-only.plugin';

// SPEC §5.1 ("insert-only privileges" for the audit trail) / Iron Rules 2 and 4. On staging and
// production the server connects with the restricted database account (role pharmaqmsApp, see
// ops/mongo/app-role.js). That account cannot create collections or indexes, so the db-indexes
// step (server/src/scripts/create-indexes.ts, run as the database administrator) creates them before
// a release starts, and ops/staging/sync-db-role.sh then grants update/delete on the new editable
// collections. This check runs at start-up and refuses to start the server if either step was
// missed, instead of failing on the first write.

export interface DatabasePrivilege {
  resource: { db?: string; collection?: string; cluster?: boolean; anyResource?: boolean };
  actions: string[];
}

export interface CollectionState {
  name: string;
  appendOnly: boolean;
  exists: boolean;
  // Indexes the schema declares that the collection does not have (key patterns, for the message).
  missingIndexes: string[];
  // Ways MongoDB itself would delete documents (a TTL index, an expiring or capped collection).
  // Checked for the append-only collections only.
  expiresDocuments: string[];
}

export interface DatabaseState {
  db: string;
  authenticated: boolean;
  privileges: DatabasePrivilege[];
  collections: CollectionState[];
}

// Rights the application account must never have on an append-only collection. Besides editing
// and deleting, an index with expireAfterSeconds (TTL) would let MongoDB delete documents itself,
// and collMod could add one to an existing index.
const FORBIDDEN_ON_APPEND_ONLY = [
  'update',
  'remove',
  'createIndex',
  'dropIndex',
  'collMod',
  'dropCollection',
  'convertToCapped',
  'renameCollectionSameDB',
];

const RUN_DB_INDEXES = 'run the db-indexes step (ops/staging/README.md)';
const RUN_ROLE_SYNC = 'run sh ops/staging/sync-db-role.sh';

export function effectiveActions(privileges: DatabasePrivilege[], db: string, collection: string): Set<string> {
  const actions = new Set<string>();
  for (const { resource, actions: granted } of privileges) {
    const dbMatches = resource.db === db || resource.db === '';
    const collectionMatches = resource.collection === collection || resource.collection === '';
    if (resource.anyResource || (dbMatches && collectionMatches)) {
      granted.forEach((action) => actions.add(action));
    }
  }
  return actions;
}

// Every problem found, as one line each; empty when the database is ready for this release.
export function checkDatabaseReadiness(state: DatabaseState): string[] {
  if (!state.authenticated) {
    return ['the server is not signed in to the database with an account (MONGODB_URI has no user)'];
  }
  const problems: string[] = [];
  for (const collection of state.collections) {
    if (!collection.exists) {
      problems.push(`${collection.name}: the collection does not exist — ${RUN_DB_INDEXES}`);
      continue;
    }
    if (collection.missingIndexes.length > 0) {
      problems.push(`${collection.name}: missing indexes ${collection.missingIndexes.join(', ')} — ${RUN_DB_INDEXES}`);
    }
    const actions = effectiveActions(state.privileges, state.db, collection.name);
    const has = (action: string) => actions.has('anyAction') || actions.has(action);
    const missingBasics = ['find', 'insert'].filter((action) => !has(action));
    if (missingBasics.length > 0) {
      problems.push(`${collection.name}: the application account cannot ${missingBasics.join(' or ')} — ${RUN_ROLE_SYNC}`);
    }
    if (collection.appendOnly && collection.expiresDocuments.length > 0) {
      problems.push(`${collection.name}: append-only, but MongoDB would delete its documents (${collection.expiresDocuments.join(', ')}) — remove that as the database administrator`);
    }
    if (collection.appendOnly) {
      const forbidden = FORBIDDEN_ON_APPEND_ONLY.filter(has);
      if (forbidden.length > 0) {
        problems.push(`${collection.name}: append-only, but the application account has ${forbidden.join(', ')} — ${RUN_ROLE_SYNC}`);
      }
    } else {
      const missing = ['update', 'remove'].filter((action) => !has(action));
      if (missing.length > 0) {
        problems.push(`${collection.name}: the application account cannot ${missing.join(' or ')} — ${RUN_ROLE_SYNC}`);
      }
    }
  }
  return problems;
}

// The db-indexes step (server/src/scripts/create-indexes.ts), as the database administrator: every
// registered model's collection and declared indexes. Only adds — never drops a collection or index.
export async function createCollectionsAndIndexes(connection: Connection): Promise<void> {
  for (const model of Object.values(connection.models)) {
    await model.createCollection();
    await model.createIndexes();
  }
}

// The collections and indexes every registered model needs, as the database has them now.
export async function readCollectionStates(connection: Connection): Promise<CollectionState[]> {
  const db = connection.db;
  if (!db) throw new Error('The database connection is not open.');
  const existing = new Map(
    (await db.listCollections().toArray()).map((info) => [info.name, ('options' in info ? info.options : undefined) as Record<string, unknown> | undefined]),
  );
  const byCollection = new Map<string, CollectionState>();
  for (const model of Object.values(connection.models)) {
    const name = model.collection.collectionName;
    if (byCollection.has(name)) continue;
    const exists = existing.has(name);
    const appendOnly = isAppendOnlySchema(model.schema);
    const missingIndexes = exists ? (await model.diffIndexes()).toCreate.map((index) => JSON.stringify(index)) : [];
    const expiresDocuments: string[] = [];
    if (exists && appendOnly) {
      const options = existing.get(name) ?? {};
      if (options.capped) expiresDocuments.push('capped collection');
      if (options.expireAfterSeconds !== undefined) expiresDocuments.push('expiring collection');
      for (const index of await db.collection(name).listIndexes().toArray()) {
        if (index.expireAfterSeconds !== undefined) expiresDocuments.push(`TTL index ${String(index.name)}`);
      }
    }
    byCollection.set(name, { name, appendOnly, exists, missingIndexes, expiresDocuments });
  }
  return [...byCollection.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function readDatabaseState(connection: Connection): Promise<DatabaseState> {
  const db = connection.db;
  if (!db) throw new Error('The database connection is not open.');
  const status = (await db.command({ connectionStatus: 1, showPrivileges: true })) as {
    authInfo?: { authenticatedUsers?: unknown[]; authenticatedUserPrivileges?: DatabasePrivilege[] };
  };
  return {
    db: db.databaseName,
    authenticated: (status.authInfo?.authenticatedUsers ?? []).length > 0,
    privileges: status.authInfo?.authenticatedUserPrivileges ?? [],
    collections: await readCollectionStates(connection),
  };
}
