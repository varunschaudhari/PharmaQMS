import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { checkDatabaseReadiness, readDatabaseState } from './database-readiness';

// SPEC §5.1: with the restricted database account (MONGODB_RESTRICTED_ACCOUNT=1 — staging and
// production), the server does not start until the database is ready for this release: every
// collection and index exists, the append-only collections only accept reads and inserts, and the
// others can be edited. See database-readiness.ts.
export function usesRestrictedDatabaseAccount(): boolean {
  return process.env.MONGODB_RESTRICTED_ACCOUNT === '1';
}

@Injectable()
export class DatabaseReadinessService implements OnApplicationBootstrap {
  private readonly logger = new Logger('DatabaseReadiness');

  constructor(@InjectConnection() private readonly connection: Connection) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!usesRestrictedDatabaseAccount()) return;
    const state = await readDatabaseState(this.connection);
    const problems = checkDatabaseReadiness(state);
    if (problems.length > 0) {
      problems.forEach((problem) => this.logger.error(problem));
      throw new Error(`The database is not ready for this release (${problems.length} problem(s) above). The server will not start.`);
    }
    const appendOnly = state.collections.filter((collection) => collection.appendOnly).map((collection) => collection.name);
    this.logger.log(`Database ready: ${state.collections.length} collections; append-only for this account: ${appendOnly.join(', ')}`);
  }
}
