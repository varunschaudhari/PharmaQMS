import type {
  CapaActionKind,
  CapaActionStatus,
  CapaActionType,
  CapaSource,
  CapaStatus,
  EffectivenessOutcome,
} from '../enums/capa';
import type {
  DeviationClassification,
  DeviationStatus,
  DeviationType,
  RootCauseCategory,
  RootCauseMethod,
} from '../enums/deviation';

// DEV-1 / DEV-2: a QR-identified entity a deviation is about. Validated and labelled through the
// PLT-7 QR registry, so the Quality module never reads another business module directly.
export type QualityLinkEntityType = 'Equipment' | 'Room' | 'MaterialLot';

export interface QualityEventLinkData {
  entityType: QualityLinkEntityType;
  entityId: string;
  entityCode: string;
  entityName: string;
}

export interface DeviationAttachmentData {
  id: string;
  fileName: string;
  contentType: string;
  uploadedAt: string;
  uploadedByName: string;
}

export interface DeviationCapaLinkData {
  capaId: string;
  capaNumber: string;
  title: string;
  status: CapaStatus;
  // DEV-5: a deviation can't be submitted for closure while a required CAPA isn't closed.
  requiredForClosure: boolean;
}

export interface DeviationAddendumData {
  id: string;
  text: string;
  addedByName: string;
  addedAt: string;
}

// DEV (SPEC.md §7.5).
export interface DeviationData {
  id: string;
  tenantId: string;
  deviationNumber: string;
  title: string;
  description: string;
  type: DeviationType;
  status: DeviationStatus;
  occurredAt: string;
  discoveredOn: string;
  departmentId: string | null;
  productBatchRef: string | null;
  reportedByUserId: string;
  reportedByName: string;
  links: QualityEventLinkData[];
  documentVersionId: string | null;
  // DEV-1: "SOP-QA-001 v2.0 — Title", captured when the version was linked.
  documentVersionLabel: string | null;
  // DEV-8: the failed / out-of-tolerance calibration this deviation was raised from.
  calibrationRecordId: string | null;
  // DEV-3 triage
  classification: DeviationClassification | null;
  immediateAction: string | null;
  initialImpactAssessment: string | null;
  investigatorUserId: string | null;
  investigatorName: string | null;
  dueDate: string | null;
  triagedAt: string | null;
  // DEV-4 investigation
  rootCauseMethod: RootCauseMethod | null;
  rootCauseAnalysis: string | null;
  rootCauseCategory: RootCauseCategory | null;
  productImpactAssessment: string | null;
  attachments: DeviationAttachmentData[];
  capaLinks: DeviationCapaLinkData[];
  addenda: DeviationAddendumData[];
  closedAt: string | null;
  // Derived: open (not closed/cancelled) and past its due date.
  isOverdue: boolean;
  createdAt: string;
}

// DEV-9: trend summary over the filtered register.
export interface DeviationTrendData {
  total: number;
  byClassification: Record<string, number>;
  byStatus: Record<string, number>;
  byRootCauseCategory: Record<string, number>;
  byDepartment: Array<{ departmentId: string | null; count: number }>;
  byMonth: Array<{ month: string; count: number }>;
}

// CAPA-6: retraining progress — everyone targeted must have completed training on the version
// on or after the request (made when the plan was approved).
export interface CapaRetrainingData {
  versionId: string;
  versionLabel: string;
  docNumber: string;
  title: string;
  userIds: string[];
  roleIds: string[];
  requestedAt: string | null;
  total: number;
  trained: number;
}

// CAPA-7: the revision linked to a document-revision action, and the change request it references.
export interface CapaRevisionData {
  documentId: string;
  docNumber: string;
  title: string;
  versionId: string | null;
  versionLabel: string | null;
  state: string | null;
  changeRequestId: string | null;
  changeNumber: string | null;
}

export interface CapaActionData {
  id: string;
  type: CapaActionType;
  kind: CapaActionKind;
  description: string;
  ownerUserId: string;
  ownerName: string;
  dueDate: string;
  status: CapaActionStatus;
  // CAPA-2: evidence is uploaded first, then the owner e-signs the completion.
  evidenceFileName: string | null;
  evidenceContentType: string | null;
  completionNote: string | null;
  completedAt: string | null;
  completedByName: string | null;
  isOverdue: boolean;
  retraining: CapaRetrainingData | null;
  revision: CapaRevisionData | null;
}

// CAPA (SPEC.md §7.6).
export interface CapaData {
  id: string;
  tenantId: string;
  capaNumber: string;
  title: string;
  source: CapaSource;
  problemStatement: string;
  deviationIds: string[];
  deviationNumbers: string[];
  ownerUserId: string;
  ownerName: string;
  departmentId: string | null;
  targetDate: string;
  status: CapaStatus;
  actions: CapaActionData[];
  effectivenessCriteria: string | null;
  effectivenessCheckDate: string | null;
  effectivenessOutcome: EffectivenessOutcome | null;
  effectivenessJustification: string | null;
  effectivenessCheckedByName: string | null;
  effectivenessCheckedAt: string | null;
  // CAPA-4: a "not effective" CAPA links forward to its follow-up, and the follow-up back.
  predecessorCapaId: string | null;
  followUpCapaId: string | null;
  closedAt: string | null;
  // Derived: open and past its target date, or with an overdue action / effectiveness check.
  isOverdue: boolean;
  createdAt: string;
}

// CAPA-8: register metrics over the filtered set.
export interface CapaMetricsData {
  total: number;
  open: number;
  closed: number;
  // Closed on or before the target date, as a % of closed CAPAs (null when none closed yet).
  onTimeClosureRate: number | null;
  // Closed effective, as a % of closed CAPAs (null when none closed yet).
  effectivenessRate: number | null;
  ageing: Array<{ bucket: '0-30' | '31-60' | '61-90' | '>90'; count: number }>;
}

// DEV-1 / DEV-3 / CAPA-1 / CAPA-2: picker data for the quality forms. `users` is empty unless the
// caller assigns quality work (deviations:edit/approve or capa:create/edit/approve).
export interface QualityLookupsData {
  departments: Array<{ id: string; name: string; code: string }>;
  users: Array<{ id: string; fullName: string }>;
  // CAPA-6: roles whose holders can be retrained (same audience as users).
  roles: Array<{ id: string; name: string }>;
}

// DEV-1 / CHG-1 / CAPA-6 / CAPA-7: a document version as the Quality module knows it, from its
// local mirror of DOCUMENT_VERSION_CHANGED_EVENT.
export interface QualityDocumentVersionData {
  versionId: string;
  documentId: string;
  docNumber: string;
  title: string;
  docType: string;
  versionLabel: string;
  state: string;
  changeRequestId: string | null;
}
