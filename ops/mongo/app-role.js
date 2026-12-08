// SPEC §5.1 ("insert-only privileges" for the audit trail) / Iron Rules 2 and 4 — run with mongosh
// inside the mongo container, as the database administrator (ops/staging/sync-db-role.sh does this):
//
//   mongosh --quiet --nodb app-role.js                      create or update the accounts
//   PRIVILEGE_CHECK=1 mongosh --quiet --nodb app-role.js    also prove the app can't edit
//
// Passwords come only from environment variables (never arguments, never printed):
//   MONGO_ADMIN_PASSWORD   pharmaqms_admin  (root; maintenance only — never used by the app)
//   MONGO_APP_PASSWORD     pharmaqms_app    (the application; role pharmaqmsApp)
//   MONGO_BACKUP_PASSWORD  pharmaqms_backup (nightly mongodump; built-in backup role)
//
// The application account may read and insert in every collection, and update or delete only in
// the collections that are NOT append-only. MongoDB privileges can only be added, never subtracted,
// so update/remove are granted collection by collection. The account cannot create collections or
// indexes (an index with expireAfterSeconds on an append-only collection would let MongoDB delete
// its documents): the db-indexes step creates them as the administrator first. Each release:
// db-indexes, then this script, then start the server (which refuses to start if a step was
// missed), then this script with PRIVILEGE_CHECK=1 — ops/staging/update.sh does all four.
const DB_NAME = 'pharmaqms';
const APPEND_ONLY = ['auditEvents', 'signatures', 'logbookEntries', 'roomCleaningEntries', 'trainingAssessmentAttempts'];
const CHECK = process.env.PRIVILEGE_CHECK === '1';

function env(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function open(user, password, authSource) {
  const credentials = user ? `${encodeURIComponent(user)}:${encodeURIComponent(password)}@` : '';
  const query = user ? `?authSource=${authSource}` : '';
  return connect(`mongodb://${credentials}127.0.0.1:27017/admin${query}`);
}

// 1. The administrator: created on first run — on a database still running without --auth, or on a
//    new database with --auth through MongoDB's localhost exception (which allows creating the
//    first user, and nothing else, until one exists). If an administrator already exists, that
//    creation is refused and the original sign-in error (for example a wrong password) is reported.
const adminPassword = env('MONGO_ADMIN_PASSWORD');
let admin;
try {
  admin = open('pharmaqms_admin', adminPassword, 'admin');
  admin.runCommand({ ping: 1 });
} catch (error) {
  try {
    open(null).createUser({ user: 'pharmaqms_admin', pwd: adminPassword, roles: ['root'] });
  } catch (bootstrapError) {
    throw error;
  }
  print('created pharmaqms_admin (root)');
  admin = open('pharmaqms_admin', adminPassword, 'admin');
}

// 2. The application's role, from the collections that exist now.
const app = admin.getSiblingDB(DB_NAME);
const collections = app.getCollectionNames().filter((name) => !name.startsWith('system.'));
const editable = collections.filter((name) => !APPEND_ONLY.includes(name));
const privileges = [
  {
    resource: { db: DB_NAME, collection: '' },
    actions: ['find', 'insert', 'listCollections', 'listIndexes', 'collStats', 'dbStats', 'killCursors'],
  },
  ...editable.map((name) => ({ resource: { db: DB_NAME, collection: name }, actions: ['update', 'remove'] })),
];
if (app.getRole('pharmaqmsApp')) {
  app.updateRole('pharmaqmsApp', { privileges, roles: [] });
} else {
  app.createRole({ role: 'pharmaqmsApp', privileges, roles: [] });
}
print(`role pharmaqmsApp: find/insert everywhere (no collection or index creation); update/remove on ${editable.length} collections; append-only: ${APPEND_ONLY.join(', ')}`);

// 3. The accounts (created once; passwords are not changed here).
if (!app.getUser('pharmaqms_app')) {
  app.createUser({ user: 'pharmaqms_app', pwd: env('MONGO_APP_PASSWORD'), roles: ['pharmaqmsApp'] });
  print('created pharmaqms_app');
}
if (!admin.getUser('pharmaqms_backup')) {
  admin.createUser({ user: 'pharmaqms_backup', pwd: env('MONGO_BACKUP_PASSWORD'), roles: ['backup'] });
  print('created pharmaqms_backup (backup)');
}

// 4. Optional proof, as the application account, that the protected collections only accept inserts
//    and that it cannot add an index (a TTL index would delete documents).
if (CHECK) {
  const appDb = open('pharmaqms_app', env('MONGO_APP_PASSWORD'), DB_NAME).getSiblingDB(DB_NAME);
  let failures = 0;
  for (const name of APPEND_ONLY) {
    for (const [what, attempt] of [
      ['update', () => appDb.getCollection(name).updateOne({ _id: '__privilege_check__' }, { $set: { checked: true } })],
      ['delete', () => appDb.getCollection(name).deleteOne({ _id: '__privilege_check__' })],
      ['create an index', () => appDb.getCollection(name).createIndex({ __privilegeCheck: 1 }, { expireAfterSeconds: 1, name: '__privilege_check__' })],
    ]) {
      try {
        attempt();
        print(`FAIL ${name}: the app account could ${what}`);
        failures += 1;
        if (what === 'create an index') admin.getSiblingDB(DB_NAME).getCollection(name).dropIndex('__privilege_check__');
      } catch (error) {
        if (!/not authorized|Unauthorized/i.test(String(error))) throw error;
        print(`OK   ${name}: ${what} refused`);
      }
    }
  }
  const counts = appDb.getCollection('auditEvents').countDocuments({});
  print(`OK   auditEvents: readable (${counts} events)`);
  if (failures > 0) throw new Error(`${failures} privilege check(s) failed`);
}
