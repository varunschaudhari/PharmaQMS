// PLT-2: the "what happened" verb captured on every audit event (SPEC.md §5.1).
export enum AuditAction {
  CREATE = 'create',
  UPDATE = 'update',
  STATUS_CHANGE = 'status_change',
  // Hard delete is permitted only for never-submitted drafts (Iron Rule 3) — still audited.
  DELETE = 'delete',
  LOGIN_SUCCESS = 'login_success',
  LOGIN_FAILURE = 'login_failure',
  ACCOUNT_LOCKED = 'account_locked',
  PASSWORD_CHANGED = 'password_changed',
  // PLT-1: an administrator set a temporary password the user must change at their next sign-in.
  PASSWORD_RESET = 'password_reset',
  // PLT-4: recorded against the business entity being approved (entityType/entityId), not a
  // separate 'WorkflowInstance' entity — so a document's own history shows workflow events
  // interleaved with direct edits.
  WORKFLOW_SUBMITTED = 'workflow_submitted',
  WORKFLOW_STEP_APPROVED = 'workflow_step_approved',
  WORKFLOW_APPROVED = 'workflow_approved',
  WORKFLOW_REJECTED = 'workflow_rejected',
  WORKFLOW_REASSIGNED = 'workflow_reassigned',
  // DOC-3: the author or submitter took the submission back to draft (reason mandatory).
  WORKFLOW_WITHDRAWN = 'workflow_withdrawn',
  // PLT-4: an approve/reject step was undone because the record could not follow it (the
  // signature given for it stays on record; the approver can act again).
  WORKFLOW_STEP_ROLLED_BACK = 'workflow_step_rolled_back',
  // DOC-2: recorded against the Document when a new version is drafted.
  VERSION_CREATED = 'version_created',
  // DOC-4: who printed which controlled-copy version, when.
  CONTROLLED_COPY_PRINTED = 'controlled_copy_printed',
  // DOC-9: recorded against the Document when its training distribution list changes.
  DISTRIBUTION_UPDATED = 'distribution_updated',
  // TRN-1/TRN-3: recorded against the TrainingAssignment.
  TRAINING_ASSIGNED = 'training_assigned',
  // TRN-2: recorded against the TrainingAssignment when the e-signed read-and-understood
  // flow completes.
  TRAINING_COMPLETED = 'training_completed',
  // TRN-2: the trainee opened the assigned document version (first time per version) — signing
  // read-and-understood requires it.
  TRAINING_DOCUMENT_OPENED = 'training_document_opened',
  // TRN-1/TRN-3/TRN-5: the system closed a pending training assignment as no longer required
  // (reason recorded: deactivated, left the distribution list, or document obsolete).
  TRAINING_NOT_REQUIRED = 'training_not_required',
  // EQP-4: recorded against the Equipment when a calibration schedule is created/updated, or a
  // result is recorded.
  CALIBRATION_SCHEDULED = 'calibration_scheduled',
  CALIBRATION_RECORDED = 'calibration_recorded',
  // EQP-4: QA verification e-sign (PASS results).
  CALIBRATION_VERIFIED = 'calibration_verified',
  // EQP-5: QA disposition e-sign (FAIL/OOT results).
  CALIBRATION_DISPOSITIONED = 'calibration_dispositioned',
  // EQP-6: recorded against the Equipment for every logbook entry (including amendments).
  LOGBOOK_ENTRY_LOGGED = 'logbook_entry_logged',
  // EQP-7: recorded against the Equipment for the maintenance task lifecycle.
  MAINTENANCE_TASK_CREATED = 'maintenance_task_created',
  MAINTENANCE_TASK_CLOSED = 'maintenance_task_closed',
  MAINTENANCE_TASK_VERIFIED = 'maintenance_task_verified',
  // EQP-8: recorded against the Equipment for every qualification event (and its report attach).
  QUALIFICATION_RECORDED = 'qualification_recorded',
  QUALIFICATION_REPORT_ATTACHED = 'qualification_report_attached',
  // EQP-9: recorded against the Equipment for the PM plan/task lifecycle.
  PM_PLAN_UPSERTED = 'pm_plan_upserted',
  PM_TASK_GENERATED = 'pm_task_generated',
  PM_TASK_COMPLETED = 'pm_task_completed',
  // QRX-1: recorded against the Room for cleaning-schedule changes and every cleaning-log entry
  // (including amendments).
  ROOM_CLEANING_SCHEDULE_UPSERTED = 'room_cleaning_schedule_upserted',
  ROOM_CLEANING_LOGGED = 'room_cleaning_logged',
  // QRX-2: recorded against the MaterialLot for its QA-disposition e-sign — a distinct name
  // (rather than the generic STATUS_CHANGE) since every transition here is e-signed, same
  // precedent as EQP-5's CALIBRATION_DISPOSITIONED.
  MATERIAL_LOT_DISPOSITIONED = 'material_lot_dispositioned',
  // TRN-6: recorded against the TrainingAssessment for question-bank edits/approval, and against
  // the TrainingAssignment for every quiz attempt (pass or fail).
  TRAINING_ASSESSMENT_UPSERTED = 'training_assessment_upserted',
  TRAINING_ASSESSMENT_APPROVED = 'training_assessment_approved',
  TRAINING_ASSESSMENT_ATTEMPTED = 'training_assessment_attempted',
  // TRN-6: QA or the trainee's department head allowed a fresh set of attempts (reason mandatory).
  TRAINING_ASSESSMENT_ATTEMPTS_RESET = 'training_assessment_attempts_reset',
  // EQP-11: recorded against the CalibrationAgency for accreditation-certificate uploads.
  CALIBRATION_CERTIFICATE_UPLOADED = 'calibration_certificate_uploaded',
  // TRN-7: recorded against the ExternalTrainingRecord itself when a classroom/external training
  // event is manually entered.
  EXTERNAL_TRAINING_RECORDED = 'external_training_recorded',
  // TRN-8: recorded against the TrainingSession — once when scheduled, and once per attendee
  // check-in (so the session's own HistoryTab doubles as its attendance audit trail).
  TRAINING_SESSION_CREATED = 'training_session_created',
  TRAINING_SESSION_ATTENDANCE_MARKED = 'training_session_attendance_marked',
  // PLT-1 / PLT-3 (SPEC.md §5.3): re-authentication of an already signed-in user — the e-signature
  // credential challenge and the idle-lock unlock. Failures count toward the same lockout as login
  // (and a lock-triggering failure is recorded as ACCOUNT_LOCKED instead), so a held session can't
  // be used to guess the password without limit.
  CREDENTIAL_REAUTH_FAILED = 'credential_reauth_failed',
  CREDENTIAL_REAUTH_SUCCEEDED = 'credential_reauth_succeeded',
  // PLT-3 (SPEC.md §5.2): a user set/changed their own signing PIN, or an admin reset it (the PIN
  // itself is never recorded anywhere but as a bcrypt hash).
  SIGNING_PIN_SET = 'signing_pin_set',
  SIGNING_PIN_RESET = 'signing_pin_reset',
  // DEV (SPEC.md §7.5): deviation-specific events beyond create/update/status_change.
  DEVIATION_TRIAGED = 'deviation_triaged',
  DEVIATION_DUE_DATE_EXTENDED = 'deviation_due_date_extended',
  DEVIATION_ATTACHMENT_ADDED = 'deviation_attachment_added',
  DEVIATION_ADDENDUM_ADDED = 'deviation_addendum_added',
  DEVIATION_CAPA_LINKED = 'deviation_capa_linked',
  // CAPA (SPEC.md §7.6).
  CAPA_ACTION_ADDED = 'capa_action_added',
  CAPA_ACTION_UPDATED = 'capa_action_updated',
  CAPA_ACTION_REMOVED = 'capa_action_removed',
  CAPA_ACTION_COMPLETED = 'capa_action_completed',
  CAPA_EFFECTIVENESS_RECORDED = 'capa_effectiveness_recorded',
  CAPA_DUE_DATE_EXTENDED = 'capa_due_date_extended',
  // CAPA-6 / CAPA-7.
  CAPA_RETRAINING_REQUESTED = 'capa_retraining_requested',
  CAPA_ACTION_REVISION_LINKED = 'capa_action_revision_linked',
  // CHG (SPEC.md §7.7).
  CHANGE_LINK_ADDED = 'change_link_added',
  CHANGE_LINK_UPDATED = 'change_link_updated',
  CHANGE_LINK_REMOVED = 'change_link_removed',
  CHANGE_ASSESSORS_ASSIGNED = 'change_assessors_assigned',
  CHANGE_IMPACT_ASSESSED = 'change_impact_assessed',
  CHANGE_RISK_CLASSIFIED = 'change_risk_classified',
  CHANGE_TASK_ADDED = 'change_task_added',
  CHANGE_TASK_UPDATED = 'change_task_updated',
  CHANGE_TASK_REMOVED = 'change_task_removed',
  CHANGE_TASK_COMPLETED = 'change_task_completed',
  CHANGE_CLOSURE_VERIFIED = 'change_closure_verified',
  // CHG-6: a document version references a change request.
  DOCUMENT_CHANGE_REQUEST_LINKED = 'document_change_request_linked',
}
