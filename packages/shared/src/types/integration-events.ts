import type { DocumentType, DocumentVersionState } from '../enums/document';

// Cross-module domain events (CLAUDE.md: business modules never depend on one another directly).
// A module publishes a fact; a consumer keeps a local mirror of what it needs — the same pattern
// as DOCUMENT_TRAINING_TARGET_CHANGED_EVENT (Documents → Training).

// DEV-1 / CHG-1 / CHG-5 / CHG-6 / CAPA-6 / CAPA-7: Documents publishes every version's identity and
// lifecycle state whenever a version is created, changes state, or its document is retitled.
export const DOCUMENT_VERSION_CHANGED_EVENT = 'document.version-changed';

export interface DocumentVersionChangedEvent {
  tenantId: string;
  documentId: string;
  docNumber: string;
  title: string;
  docType: DocumentType;
  versionId: string;
  versionLabel: string;
  state: DocumentVersionState;
  // CHG-6: the change request this revision is linked to, if any.
  changeRequestId: string | null;
  effectiveDate: string | null;
  createdAt: string;
}

// CHG-6: Quality publishes each change request's identity and status; Documents mirrors it to
// decide whether a new document version may reference it and be submitted.
export const CHANGE_REQUEST_CHANGED_EVENT = 'change-request.changed';

export interface ChangeRequestChangedEvent {
  tenantId: string;
  changeRequestId: string;
  changeNumber: string;
  title: string;
  status: string;
}

// CHG-7 / CAPA-6: Training publishes every assignment it creates, retargets or completes; Quality
// mirrors them to show training completion for linked versions and retraining actions.
export const TRAINING_ASSIGNMENT_CHANGED_EVENT = 'training.assignment-changed';

export interface TrainingAssignmentChangedEvent {
  tenantId: string;
  assignmentId: string;
  userId: string;
  documentId: string;
  versionId: string;
  status: string;
  assignedAt: string;
  completedAt: string | null;
}

// TRN-2: Documents served a version's file to a user. Training records it as that user opening
// the version they are training on, so "opened before signing" rests on the server having served
// the file, not on the browser's word. Sent with emitAsync and awaited before the file is
// returned, so the opening is recorded by the time the download finishes.
export const DOCUMENT_VERSION_FILE_OPENED_EVENT = 'document.version-file-opened';

export interface DocumentVersionFileOpenedEvent {
  tenantId: string;
  documentId: string;
  versionId: string;
  userId: string;
  userFullName: string;
  openedAt: string;
}

// CAPA-6: a retraining action asks Training to (re)assign a document version to these users.
export const RETRAINING_REQUESTED_EVENT = 'quality.retraining-requested';

export interface RetrainingRequestedEvent {
  tenantId: string;
  documentId: string;
  docNumber: string;
  title: string;
  versionId: string;
  versionLabel: string;
  userIds: string[];
  // Shown on the TRN assignment's audit event, e.g. "Retraining required by CAPA-2026-0003".
  reason: string;
  // When the CAPA asked for it (CAPA-6). Makes the request safe to deliver again: anyone already
  // (re)assigned or trained on this version since then is left alone.
  requestedAt: string;
}

// CHG-8: Equipment publishes each qualification record (EQP-8) so a change's closure can require a
// requalification performed after the change was approved.
export const QUALIFICATION_RECORDED_EVENT = 'equipment.qualification-recorded';

export interface QualificationRecordedEvent {
  tenantId: string;
  recordId: string;
  equipmentId: string;
  qualificationType: string;
  performedDate: string;
  result: string;
}
