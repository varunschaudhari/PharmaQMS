// CAPA (SPEC.md §7.6): corrective and preventive action lifecycle and classifiers.

export enum CapaStatus {
  DRAFT = 'draft',
  PENDING_PLAN_APPROVAL = 'pending_plan_approval',
  IN_PROGRESS = 'in_progress',
  PENDING_EFFECTIVENESS_CHECK = 'pending_effectiveness_check',
  CLOSED_EFFECTIVE = 'closed_effective',
  // CAPA-4: not effective → a linked follow-up CAPA is raised automatically.
  CLOSED_NOT_EFFECTIVE = 'closed_not_effective',
  // Only a draft whose plan was never submitted (Iron Rule 3).
  CANCELLED = 'cancelled',
}

export enum CapaSource {
  DEVIATION = 'deviation',
  AUDIT = 'audit',
  COMPLAINT = 'complaint',
  OOS = 'oos',
  MANAGEMENT_REVIEW = 'management_review',
  OTHER = 'other',
}

export enum CapaActionType {
  CORRECTIVE = 'corrective',
  PREVENTIVE = 'preventive',
}

// CAPA-6 / CAPA-7: besides general actions, an action can be a retraining (creates TRN assignments)
// or a document revision (links a DOC revision, via CHG where change control applies).
export enum CapaActionKind {
  GENERAL = 'general',
  RETRAINING = 'retraining',
  DOCUMENT_REVISION = 'document_revision',
}

export enum CapaActionStatus {
  OPEN = 'open',
  COMPLETED = 'completed',
}

export enum EffectivenessOutcome {
  EFFECTIVE = 'effective',
  NOT_EFFECTIVE = 'not_effective',
}

export const CAPA_STATUS_LABELS: Record<CapaStatus, string> = {
  [CapaStatus.DRAFT]: 'Draft',
  [CapaStatus.PENDING_PLAN_APPROVAL]: 'Pending plan approval',
  [CapaStatus.IN_PROGRESS]: 'In progress',
  [CapaStatus.PENDING_EFFECTIVENESS_CHECK]: 'Pending effectiveness check',
  [CapaStatus.CLOSED_EFFECTIVE]: 'Closed — effective',
  [CapaStatus.CLOSED_NOT_EFFECTIVE]: 'Closed — not effective',
  [CapaStatus.CANCELLED]: 'Cancelled',
};

export const CLOSED_CAPA_STATUSES: readonly CapaStatus[] = [CapaStatus.CLOSED_EFFECTIVE, CapaStatus.CLOSED_NOT_EFFECTIVE];
