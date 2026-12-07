import {
  CapaStatus,
  ChangeRequestStatus,
  CalibrationAgencyStatus,
  CalibrationStatus,
  DeviationClassification,
  DeviationStatus,
  DocumentStatus,
  EquipmentStatus,
  MaintenanceTaskStatus,
  MaterialLotStatus,
  PmTaskStatus,
  QualificationStatus,
  RoomStatus,
  SparePartStatus,
  TrainingAssessmentStatus,
  TrainingAssignmentStatus,
  WorkflowInstanceStatus,
} from '@pharmaqms/shared';
import type { BadgeTone } from '../components/ui/badge';

export interface ToneEntry {
  tone: BadgeTone;
  label: string;
}

// One Record<Enum, ToneEntry> per status enum used anywhere in the app, so a status is always
// resolved to a color through exactly one place instead of being re-guessed per page. A
// `Record<EnumType, ToneEntry>` literal is exhaustiveness-checked by TypeScript itself — adding a
// new enum member without updating the map here fails the build, which is a stronger guarantee
// than either a "smart" string-guessing resolver (implicit, silently wrong at the edges) or the
// old per-page inline `Record<string, string>` maps this file replaces.
//
// Grows incrementally as each module's pages are migrated (see the redesign rollout plan).

export const WORKFLOW_INSTANCE_STATUS_TONE: Record<WorkflowInstanceStatus, ToneEntry> = {
  [WorkflowInstanceStatus.DRAFT]: { tone: 'neutral', label: 'Draft' },
  [WorkflowInstanceStatus.IN_PROGRESS]: { tone: 'info', label: 'In progress' },
  [WorkflowInstanceStatus.APPROVED]: { tone: 'success', label: 'Approved' },
};

// Preserves the exact tone meanings AND label text of the old per-page STATUS_STYLES lookup in
// documents-page.tsx (effective=green, under_revision=amber, under_review/under_approval=blue,
// draft=grey, obsolete=red) — labels stay lowercase/space-separated (not Title Case) to match
// documents-page.test.tsx's existing `getByText('effective')`-style assertions exactly.
export const DOCUMENT_STATUS_TONE: Record<DocumentStatus, ToneEntry> = {
  [DocumentStatus.DRAFT]: { tone: 'neutral', label: 'Draft' },
  [DocumentStatus.UNDER_REVIEW]: { tone: 'info', label: 'Under review' },
  [DocumentStatus.UNDER_APPROVAL]: { tone: 'info', label: 'Under approval' },
  [DocumentStatus.APPROVED]: { tone: 'info', label: 'Approved' },
  [DocumentStatus.EFFECTIVE]: { tone: 'success', label: 'Effective' },
  [DocumentStatus.UNDER_REVISION]: { tone: 'warning', label: 'Under revision' },
  [DocumentStatus.OBSOLETE]: { tone: 'danger', label: 'Obsolete' },
  [DocumentStatus.CANCELLED]: { tone: 'neutral', label: 'Cancelled' },
};

// Preserves the exact tone meanings/label text of equipment-list-page.tsx's/equipment-detail-
// page.tsx's old per-page STATUS_STYLES+STATUS_LABELS maps (active=green, under_maintenance=amber,
// under_qualification=blue, do_not_use=red, retired=grey) — Title Case labels, matching
// equipment-detail-page.test.tsx's `getByText('EQP-0001 — Active')` assertion exactly.
export const EQUIPMENT_STATUS_TONE: Record<EquipmentStatus, ToneEntry> = {
  [EquipmentStatus.ACTIVE]: { tone: 'success', label: 'Active' },
  [EquipmentStatus.UNDER_MAINTENANCE]: { tone: 'warning', label: 'Under Maintenance' },
  [EquipmentStatus.UNDER_QUALIFICATION]: { tone: 'info', label: 'Under Qualification' },
  [EquipmentStatus.DO_NOT_USE]: { tone: 'danger', label: 'Do Not Use' },
  [EquipmentStatus.RETIRED]: { tone: 'neutral', label: 'Retired' },
};

// EQP-4: calibration-due-page.tsx/calibration-due-by-agency-page.tsx's due-status indicator.
export const CALIBRATION_STATUS_TONE: Record<CalibrationStatus, ToneEntry> = {
  [CalibrationStatus.NOT_SCHEDULED]: { tone: 'neutral', label: 'Not scheduled' },
  [CalibrationStatus.VALID]: { tone: 'success', label: 'Valid' },
  [CalibrationStatus.DUE_SOON]: { tone: 'warning', label: 'Due soon' },
  [CalibrationStatus.OVERDUE]: { tone: 'danger', label: 'Overdue' },
};

// EQP-3/EQP-8: mobile equipment-status-card.tsx's qualification indicator — was its own
// QUALIFICATION_STYLES map (same shape as calibration's, different labels/enum values).
export const QUALIFICATION_STATUS_TONE: Record<QualificationStatus, ToneEntry> = {
  [QualificationStatus.NOT_QUALIFIED]: { tone: 'neutral', label: 'Not qualified' },
  [QualificationStatus.QUALIFIED]: { tone: 'success', label: 'Qualified' },
  [QualificationStatus.DUE_SOON]: { tone: 'warning', label: 'Due soon' },
  [QualificationStatus.OVERDUE]: { tone: 'danger', label: 'Overdue' },
};

// EQP-11: calibration-agencies-list-page.tsx's agency status.
export const CALIBRATION_AGENCY_STATUS_TONE: Record<CalibrationAgencyStatus, ToneEntry> = {
  [CalibrationAgencyStatus.ACTIVE]: { tone: 'success', label: 'Active' },
  [CalibrationAgencyStatus.SUSPENDED]: { tone: 'warning', label: 'Suspended' },
};

// EQP-12: spare-parts-list-page.tsx/spare-part-detail-page.tsx's catalog status.
export const SPARE_PART_STATUS_TONE: Record<SparePartStatus, ToneEntry> = {
  [SparePartStatus.ACTIVE]: { tone: 'success', label: 'Active' },
  [SparePartStatus.DISCONTINUED]: { tone: 'warning', label: 'Discontinued' },
};

// EQP-7: maintenance-queue-page.tsx/maintenance-task-panel.tsx's task status.
export const MAINTENANCE_TASK_STATUS_TONE: Record<MaintenanceTaskStatus, ToneEntry> = {
  [MaintenanceTaskStatus.OPEN]: { tone: 'info', label: 'Open' },
  [MaintenanceTaskStatus.PENDING_VERIFICATION]: { tone: 'warning', label: 'Pending Verification' },
  [MaintenanceTaskStatus.CLOSED]: { tone: 'neutral', label: 'Closed' },
};

// EQP-9: pm-panel.tsx's task status.
export const PM_TASK_STATUS_TONE: Record<PmTaskStatus, ToneEntry> = {
  [PmTaskStatus.OPEN]: { tone: 'info', label: 'Open' },
  [PmTaskStatus.COMPLETED]: { tone: 'success', label: 'Completed' },
};

// QRX-1: rooms-list-page.tsx/room-detail-page.tsx's/mobile room-status-card.tsx's room status —
// Title Case labels, matching room-detail-page.test.tsx's `getByText('ROOM-001 — Active')`.
export const ROOM_STATUS_TONE: Record<RoomStatus, ToneEntry> = {
  [RoomStatus.ACTIVE]: { tone: 'success', label: 'Active' },
  [RoomStatus.RETIRED]: { tone: 'neutral', label: 'Retired' },
};

// QRX-2: material-lots-list-page.tsx's/material-lot-detail-page.tsx's/mobile
// material-lot-status-card.tsx's lot status — Title Case labels, matching
// material-lot-detail-page.test.tsx's `getByText('LOT-001 — Quarantine')`.
export const MATERIAL_LOT_STATUS_TONE: Record<MaterialLotStatus, ToneEntry> = {
  [MaterialLotStatus.QUARANTINE]: { tone: 'warning', label: 'Quarantine' },
  [MaterialLotStatus.UNDER_TEST]: { tone: 'warning', label: 'Under Test' },
  [MaterialLotStatus.APPROVED]: { tone: 'success', label: 'Approved' },
  [MaterialLotStatus.REJECTED]: { tone: 'danger', label: 'Rejected' },
};

// TRN-1/TRN-3: employee-record-page.tsx's per-assignment status (previously shown as the raw
// enum value, unstyled).
export const TRAINING_ASSIGNMENT_STATUS_TONE: Record<TrainingAssignmentStatus, ToneEntry> = {
  [TrainingAssignmentStatus.PENDING]: { tone: 'warning', label: 'Pending' },
  [TrainingAssignmentStatus.COMPLETED]: { tone: 'success', label: 'Completed' },
  // TRN-1/TRN-3/TRN-5: closed by the system; the reason is shown beside it.
  [TrainingAssignmentStatus.NOT_REQUIRED]: { tone: 'neutral', label: 'No longer required' },
};

// TRN-6: training-assessment-panel.tsx's question-bank status.
export const TRAINING_ASSESSMENT_STATUS_TONE: Record<TrainingAssessmentStatus, ToneEntry> = {
  [TrainingAssessmentStatus.DRAFT]: { tone: 'warning', label: 'Draft' },
  [TrainingAssessmentStatus.APPROVED]: { tone: 'success', label: 'Approved' },
};

export function toneFor<T extends string>(map: Record<T, ToneEntry>, value: T): ToneEntry {
  return map[value] ?? { tone: 'neutral', label: value };
}

// DEV (SPEC.md §7.5): deviation lifecycle and classification.
export const DEVIATION_STATUS_TONE: Record<DeviationStatus, ToneEntry> = {
  [DeviationStatus.DRAFT]: { tone: 'neutral', label: 'Draft' },
  [DeviationStatus.LOGGED]: { tone: 'warning', label: 'Logged' },
  [DeviationStatus.UNDER_INVESTIGATION]: { tone: 'info', label: 'Under investigation' },
  [DeviationStatus.PENDING_QA_CLOSURE]: { tone: 'info', label: 'Pending QA closure' },
  [DeviationStatus.CLOSED]: { tone: 'success', label: 'Closed' },
  [DeviationStatus.CANCELLED]: { tone: 'neutral', label: 'Cancelled' },
};

export const DEVIATION_CLASSIFICATION_TONE: Record<DeviationClassification, ToneEntry> = {
  [DeviationClassification.CRITICAL]: { tone: 'danger', label: 'Critical' },
  [DeviationClassification.MAJOR]: { tone: 'warning', label: 'Major' },
  [DeviationClassification.MINOR]: { tone: 'neutral', label: 'Minor' },
};

// CAPA (SPEC.md §7.6).
export const CAPA_STATUS_TONE: Record<CapaStatus, ToneEntry> = {
  [CapaStatus.DRAFT]: { tone: 'neutral', label: 'Draft' },
  [CapaStatus.PENDING_PLAN_APPROVAL]: { tone: 'info', label: 'Pending plan approval' },
  [CapaStatus.IN_PROGRESS]: { tone: 'info', label: 'In progress' },
  [CapaStatus.PENDING_EFFECTIVENESS_CHECK]: { tone: 'warning', label: 'Pending effectiveness check' },
  [CapaStatus.CLOSED_EFFECTIVE]: { tone: 'success', label: 'Closed — effective' },
  [CapaStatus.CLOSED_NOT_EFFECTIVE]: { tone: 'danger', label: 'Closed — not effective' },
  [CapaStatus.CANCELLED]: { tone: 'neutral', label: 'Cancelled' },
};

// CHG (SPEC.md §7.7).
export const CHANGE_REQUEST_STATUS_TONE: Record<ChangeRequestStatus, ToneEntry> = {
  [ChangeRequestStatus.DRAFT]: { tone: 'neutral', label: 'Draft' },
  [ChangeRequestStatus.IMPACT_ASSESSMENT]: { tone: 'info', label: 'Impact assessment' },
  [ChangeRequestStatus.PENDING_APPROVAL]: { tone: 'info', label: 'Pending approval' },
  [ChangeRequestStatus.APPROVED]: { tone: 'success', label: 'Approved' },
  [ChangeRequestStatus.IMPLEMENTATION]: { tone: 'warning', label: 'Implementation' },
  [ChangeRequestStatus.PENDING_CLOSURE_VERIFICATION]: { tone: 'warning', label: 'Pending closure verification' },
  [ChangeRequestStatus.CLOSED]: { tone: 'success', label: 'Closed' },
  [ChangeRequestStatus.REJECTED]: { tone: 'danger', label: 'Rejected' },
  [ChangeRequestStatus.CANCELLED]: { tone: 'neutral', label: 'Cancelled' },
};
