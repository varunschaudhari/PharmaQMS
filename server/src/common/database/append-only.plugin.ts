import { Schema } from 'mongoose';

// Shared by every append-only collection (auditEvents — Iron Rule 2; signatures — SPEC.md §5.2 /
// Iron Rule 4; logbook and cleaning entries; quiz attempts). Rejects every mutation path at the
// Mongoose layer itself, not just by convention. The database enforces the same rule underneath
// (SPEC §5.1 "insert-only privileges"): the application's database account may only find and insert
// in these collections — see ops/mongo/app-role.js.
//
// The schemas it is applied to are remembered, so the start-up check (database-readiness.ts) knows
// which collections the database account must NOT be able to edit.
const appendOnlySchemas = new WeakSet<Schema>();

export function isAppendOnlySchema(schema: Schema): boolean {
  return appendOnlySchemas.has(schema);
}

export function applyAppendOnly(schema: Schema, errorMessage: string): void {
  appendOnlySchemas.add(schema);

  function rejectMutation(next: (err?: Error) => void): void {
    next(new Error(errorMessage));
  }

  schema.pre('updateOne', { document: false, query: true }, function (next) {
    rejectMutation(next);
  });
  schema.pre('updateOne', { document: true, query: false }, function (next) {
    rejectMutation(next);
  });
  schema.pre('updateMany', rejectMutation);
  schema.pre('findOneAndUpdate', rejectMutation);
  schema.pre('deleteOne', { document: false, query: true }, function (next) {
    rejectMutation(next);
  });
  schema.pre('deleteOne', { document: true, query: false }, function (next) {
    rejectMutation(next);
  });
  schema.pre('deleteMany', rejectMutation);
  schema.pre('findOneAndDelete', rejectMutation);
  // Whole-document replacement is an update too.
  schema.pre('replaceOne', rejectMutation);
  schema.pre('findOneAndReplace', rejectMutation);
  // Bulk writes may only add documents.
  schema.pre('bulkWrite', function (next: (err?: Error) => void, ops: Array<Record<string, unknown>>) {
    if (ops.some((op) => !('insertOne' in op))) {
      rejectMutation(next);
      return;
    }
    next();
  });
  // pre('save') covers .save() on an already-persisted document; new-document saves (creation)
  // still go through normally.
  schema.pre('save', function (next) {
    if (!this.isNew) {
      rejectMutation(next);
      return;
    }
    next();
  });
}
