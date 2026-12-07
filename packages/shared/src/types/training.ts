import type { TrainingAssignmentStatus } from '../enums/training';
import type { TrainingAssessmentStatus } from '../enums/training-assessment';
import type { SignatureData } from './esign';

// TRN-6: derived per-assignment summary of assessment progress — null when the assignment's
// document version has no APPROVED assessment configured (the ordinary, assessment-free flow is
// completely unaffected). "Retraining required" (SPEC.md §7.2 TRN-6) is deliberately NOT a stored
// TrainingAssignmentStatus value — it's derived here (attemptCount > 0 && !passed), the same
// "derive, don't store" precedent TRN-5's own isOverdue already established.
export interface TrainingAssignmentAssessmentSummary {
  assessmentId: string;
  attemptCount: number;
  bestScorePercentage: number | null;
  passed: boolean;
  maxAttemptsReached: boolean;
}

// TRN-1/TRN-2/TRN-3/TRN-4/TRN-5: one employee's obligation to read-and-understand one document
// VERSION. A PENDING row is unique per (tenant, user, document) — see the schema comment for why
// retraining updates it in place instead of stacking duplicates, while COMPLETED rows are never
// touched again (Iron Rule 3: the training record is the audit answer, permanent history).
export interface TrainingAssignmentData {
  id: string;
  tenantId: string;
  userId: string;
  userFullName: string;
  documentId: string;
  docNumber: string;
  documentTitle: string;
  versionId: string;
  versionLabel: string;
  status: TrainingAssignmentStatus;
  assignedAt: string;
  // Derived: assignedAt + tenant.settings.trainingGracePeriodDays. Null once completed (a
  // completed record doesn't age).
  dueDate: string | null;
  isOverdue: boolean;
  completedAt: string | null;
  // TRN-2: when the trainee first opened THIS version's document; null until then (and again after
  // the assignment moves to a new version). Signing requires it.
  openedAt: string | null;
  // TRN-1/TRN-3/TRN-5: set when the system closed it as not required, with the reason.
  closedAt: string | null;
  closedReason: string | null;
  // TRN-6: null when this version has no configured assessment.
  assessment: TrainingAssignmentAssessmentSummary | null;
}

// TRN-4 / PLT-3 (SPEC.md §5.2): one row of an employee's training record — the assignment plus
// its read-and-understood signature (null until completed), so the on-screen record shows the
// same signatures as the printed one.
export interface EmployeeTrainingRecordEntry extends TrainingAssignmentData {
  signature: SignatureData | null;
}

// TRN-4 / TRN-6: what the viewer of an employee record may do there — whether they may allow a
// fresh set of assessment attempts (QA, or the employee's department head; never the employee).
export interface EmployeeTrainingRecordMeta {
  canAllowNewAssessmentAttempts: boolean;
}

export interface EmployeeTrainingRecordResponse {
  data: EmployeeTrainingRecordEntry[];
  meta: EmployeeTrainingRecordMeta;
}

// TRN-6: one MCQ question as shown to a TRAINEE — never carries the answer key.
export interface TrainingAssessmentQuestionData {
  id: string;
  questionText: string;
  options: string[];
}

// TRN-6: the QA-authoring shape — includes the answer key. Never sent to a trainee-facing endpoint.
export interface TrainingAssessmentQuestionAuthoringData extends TrainingAssessmentQuestionData {
  correctOptionIndex: number;
}

// TRN-6: the question bank attached to one document VERSION (QA-authoring view).
export interface TrainingAssessmentData {
  id: string;
  tenantId: string;
  documentId: string;
  versionId: string;
  docNumber: string;
  versionLabel: string;
  status: TrainingAssessmentStatus;
  questions: TrainingAssessmentQuestionAuthoringData[];
  // Null for a system-generated carry-forward copy (see TrainingAssessmentService.carryForwardAssessment).
  createdByUserId: string | null;
  approvedByUserId: string | null;
  approvedAt: string | null;
  createdAt: string;
}

// TRN-6: what a trainee actually receives — randomized question order, no answer key, plus the
// pass mark so the client can show it before submitting.
export interface TrainingAssessmentForTraineeData {
  assessmentId: string;
  passMarkPercentage: number;
  questions: TrainingAssessmentQuestionData[];
}

export interface TrainingAssessmentAttemptAnswer {
  questionId: string;
  selectedOptionIndex: number;
}

// TRN-6: one immutable attempt record (score, answers, timestamp — audited, append-only).
export interface TrainingAssessmentAttemptData {
  id: string;
  tenantId: string;
  assignmentId: string;
  assessmentId: string;
  userId: string;
  attemptNumber: number;
  answers: TrainingAssessmentAttemptAnswer[];
  scorePercentage: number;
  passed: boolean;
  occurredAt: string;
}

export interface TrainingAssessmentAttemptResultData {
  attempt: TrainingAssessmentAttemptData;
  attemptsRemaining: number;
  maxAttemptsReached: boolean;
}

// TRN-1: the admin overview — role/department × document mapping (DOC-9), with live completion
// counts. The mapping itself is edited on the document (DOC-9's own endpoint); this is read-only.
export interface TrainingMatrixEntryData {
  documentId: string;
  docNumber: string;
  title: string;
  distributionRoleIds: string[];
  distributionDepartmentIds: string[];
  hasEffectiveVersion: boolean;
  totalAssigned: number;
  totalCompleted: number;
  totalOverdue: number;
  // TRN-6: 0/0 when no assessment is configured for the current Effective version.
  totalAssessmentAttempts: number;
  totalAssessmentFailedMaxAttempts: number;
}

// TRN-7: a classroom/external training event (induction, external GMP training) — manual QA
// entry with a mandatory certificate, never tied to a document/version (unlike
// TrainingAssignment). Flat and immutable once created (Iron Rule 3: no edit, no hard delete) —
// unlike EQP-8's qualification records, the certificate is required at entry time rather than
// attachable later, since a QA user doing this manual entry already has the certificate in hand.
export interface ExternalTrainingRecordData {
  id: string;
  tenantId: string;
  userId: string;
  title: string;
  trainingProvider: string;
  trainingDate: string;
  certificateFileName: string;
  certificateContentType: string;
  notes: string | null;
  recordedByUserId: string;
  createdAt: string;
}

// TRN-8: a trainer-led session (SPEC.md §7.2) — a scheduled event with its own PLT-5 code and
// PLT-7 QR, scanned by attendees to mark their own presence. Deliberately has no lifecycle/status
// (unlike Room/Equipment/MaterialLot) — a session is just a record of an event and its attendees,
// with nothing else to transition. Not linked to a document/version, same "standalone" scoping
// decision as TRN-7's ExternalTrainingRecord — SPEC's one-line requirement is purely about
// attendance capture, not about proving completion of a specific document's training.
export interface TrainingSessionData {
  id: string;
  tenantId: string;
  // PLT-5: e.g. TRS-0001 — assigned by the numbering service at creation, never inline.
  sessionCode: string;
  title: string;
  trainerName: string;
  scheduledAt: string;
  location: string | null;
  attendeeCount: number;
  qr: { code: string; scanUrl: string } | null;
  createdByUserId: string;
  createdAt: string;
}

// TRN-8: one attendee's check-in — immutable once created (Iron Rule 3), at most one per
// (session, user) so a re-scan is harmless rather than a duplicate record.
export interface TrainingSessionAttendanceData {
  id: string;
  tenantId: string;
  sessionId: string;
  userId: string;
  userFullName: string;
  checkedInAt: string;
}

// TRN-8: the mobile scan-view projection — mirrors QRX-1/QRX-2's own scan-view shape (a viewer-
// scoped read model, not the full admin record) — `hasCheckedIn` is scoped to the CURRENT viewer.
export interface TrainingSessionScanViewData {
  id: string;
  sessionCode: string;
  title: string;
  trainerName: string;
  scheduledAt: string;
  location: string | null;
  attendeeCount: number;
  hasCheckedIn: boolean;
  // TRN-8: when attendance can be marked (see trainingSessionCheckInWindow), and whether it can now.
  checkInOpensAt: string;
  checkInClosesAt: string;
  checkInOpen: boolean;
}

// DOC-9 + TRN-3: broadcast whenever a document's training audience or its currently-required
// version changes — fired both by editing the distribution list and by a version becoming
// Effective. Carries a full snapshot so PLT-6/TRN never has to read the Documents module's own
// schema directly (CLAUDE.md: business modules never depend on one another).
export const DOCUMENT_TRAINING_TARGET_CHANGED_EVENT = 'document.training-target-changed';

export interface DocumentTrainingTargetChangedEvent {
  tenantId: string;
  documentId: string;
  docNumber: string;
  title: string;
  effectiveVersionId: string | null;
  effectiveVersionLabel: string | null;
  // PLT-3 / TRN-2: SHA-256 of the Effective version's file, so "read and understood" signs the
  // content itself. Null for versions uploaded before file hashes were recorded.
  effectiveVersionFileSha256: string | null;
  distributionRoleIds: string[];
  distributionDepartmentIds: string[];
}

// TRN-1: "adding a user to a role auto-generates their pending training items" — emitted by
// PLT-8's UserAdminService on user creation and on any role/department change.
export const USER_ROLE_ASSIGNED_EVENT = 'user.role-assigned';

export interface UserRoleAssignedEvent {
  tenantId: string;
  userId: string;
  roleId: string;
  departmentId: string | null;
}
