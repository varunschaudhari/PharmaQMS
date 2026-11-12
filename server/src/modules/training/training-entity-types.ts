// Polymorphic identity Training's own records are keyed by (e-signatures, audit events).
export const TRAINING_ASSIGNMENT_ENTITY_TYPE = 'TrainingAssignment';
// TRN-6: the question-bank entity's own identity for audit events (upsert/approve).
export const TRAINING_ASSESSMENT_ENTITY_TYPE = 'TrainingAssessment';
// TRN-7: each classroom/external training record is its own auditable entity (one CREATE event
// per record) — same "audit against the record itself" precedent as TrainingAssessment/
// TrainingAssignment, rather than a synthetic "User" entity type that doesn't exist elsewhere.
export const EXTERNAL_TRAINING_RECORD_ENTITY_TYPE = 'ExternalTrainingRecord';
// TRN-8: a trainer-led session's own identity for audit/QR records — mirrors Room/Equipment's
// own entity-type + numbering-type pair exactly, since sessions are scanned/labeled the same way.
export const TRAINING_SESSION_ENTITY_TYPE = 'TrainingSession';
export const TRAINING_SESSION_NUMBERING_TYPE = 'TRAINING_SESSION';
