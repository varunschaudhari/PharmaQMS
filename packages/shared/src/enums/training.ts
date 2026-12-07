// TRN-1/TRN-3: a training assignment's stored state. "Overdue" is deliberately NOT a stored
// state — it's derived at read time from (assignedAt + tenant grace period), the same pattern
// DOC-6 uses for nextReviewDate, so a tenant-wide grace-period change retroactively re-derives
// every pending assignment's due date without a migration.
export enum TrainingAssignmentStatus {
  PENDING = 'pending',
  COMPLETED = 'completed',
  // TRN-1/TRN-3/TRN-5: closed by the system because nobody needs it any more: the employee was
  // deactivated or left the distribution list, or the document was made obsolete. Kept on the
  // record with its reason; never counted as overdue.
  NOT_REQUIRED = 'not_required',
}

// TRN-1 / CAPA-6: why a training assignment exists. Only distribution-list assignments close when
// the employee leaves the list; a CAPA retraining request names its people. Null on assignments
// created before this was recorded (they close only on deactivation or obsolescence).
export enum TrainingAssignmentSource {
  DISTRIBUTION = 'distribution',
  RETRAINING = 'retraining',
}
