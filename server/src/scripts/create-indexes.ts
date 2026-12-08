import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';

// SPEC §5.1 — the db-indexes step: creates every collection and index this release's models
// declare. Run as the database ADMINISTRATOR (docker compose run --rm db-indexes) before the new
// server starts, because the application's own account may not create collections or indexes
// (an index with expireAfterSeconds on an append-only collection would let MongoDB delete audit
// records). Only adds; never drops a collection or an index. Safe to repeat.
async function main(): Promise<number> {
  // No job workers in this one-off process (they are evaluated when AppModule is imported).
  process.env.JOBS_ENABLED = 'false';
  delete process.env.MONGODB_RESTRICTED_ACCOUNT;
  const { AppModule } = await import('../app.module');
  const { createCollectionsAndIndexes, readCollectionStates } = await import('../common/database/database-readiness');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const connection = app.get<Connection>(getConnectionToken());
    await createCollectionsAndIndexes(connection);
    const states = await readCollectionStates(connection);
    const incomplete = states.filter((state) => !state.exists || state.missingIndexes.length > 0);
    for (const state of incomplete) {
      console.error(`${state.name}: ${state.exists ? `missing indexes ${state.missingIndexes.join(', ')}` : 'not created'}`);
    }
    const appendOnly = states.filter((state) => state.appendOnly).map((state) => state.name);
    console.log(`db-indexes: ${states.length} collections checked; append-only: ${appendOnly.join(', ')}`);
    return incomplete.length > 0 ? 1 : 0;
  } finally {
    await app.close();
  }
}

// Exits explicitly, like seed-dev.ts: some providers keep timers that would hold the process open.
main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
