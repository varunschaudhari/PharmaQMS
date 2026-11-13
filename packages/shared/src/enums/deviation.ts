// DEV (SPEC.md §7.5): deviation lifecycle and classifiers.

export enum DeviationStatus {
  DRAFT = 'draft',
  LOGGED = 'logged',
  UNDER_INVESTIGATION = 'under_investigation',
  PENDING_QA_CLOSURE = 'pending_qa_closure',
  CLOSED = 'closed',
  // Only a draft that was never logged (Iron Rule 3: logged deviations are never withdrawn).
  CANCELLED = 'cancelled',
}

export enum DeviationType {
  PLANNED = 'planned',
  UNPLANNED = 'unplanned',
}

// DEV-3: classification drives the default investigation due date (tenant settings).
export enum DeviationClassification {
  CRITICAL = 'critical',
  MAJOR = 'major',
  MINOR = 'minor',
}

// DEV-4: root-cause analysis method.
export enum RootCauseMethod {
  FIVE_WHY = 'five_why',
  FISHBONE = 'fishbone',
  OTHER = 'other',
}

// DEV-4 / DEV-9: root-cause category — the Ishikawa "6M" groups, the usual trending dimension.
// Provisional until the design partner's SOPs are reviewed (SPEC.md §7.5–7.7 status note).
export enum RootCauseCategory {
  PERSONNEL = 'personnel',
  EQUIPMENT = 'equipment',
  PROCEDURE = 'procedure',
  MATERIAL = 'material',
  MEASUREMENT = 'measurement',
  ENVIRONMENT = 'environment',
  OTHER = 'other',
}

export const DEVIATION_STATUS_LABELS: Record<DeviationStatus, string> = {
  [DeviationStatus.DRAFT]: 'Draft',
  [DeviationStatus.LOGGED]: 'Logged',
  [DeviationStatus.UNDER_INVESTIGATION]: 'Under investigation',
  [DeviationStatus.PENDING_QA_CLOSURE]: 'Pending QA closure',
  [DeviationStatus.CLOSED]: 'Closed',
  [DeviationStatus.CANCELLED]: 'Cancelled',
};
