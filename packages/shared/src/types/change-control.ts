import type { ChangeDuration, ChangeRequestStatus, ChangeRisk, ChangeTaskStatus, ChangeType } from '../enums/change-control';

// CHG-1 / CHG-8: what a change request is about. Documents come from the Quality module's
// document mirror; equipment, rooms and lots from the PLT-7 QR registry.
export type ChangeLinkEntityType = 'Document' | 'Equipment' | 'Room' | 'MaterialLot';

export interface ChangeRequestLinkData {
  entityType: ChangeLinkEntityType;
  entityId: string;
  entityCode: string;
  entityName: string;
  // CHG-8: closure needs a passing qualification record (EQP-8) dated on or after approval.
  requalificationRequired: boolean;
  requalifiedOn: string | null;
}

// CHG-2: one row per impacted function; the assigned assessor e-signs it ("Reviewed by").
export interface ChangeImpactAssessmentData {
  id: string;
  function: string;
  assessorUserId: string | null;
  assessorName: string | null;
  impact: boolean | null;
  notes: string | null;
  assessedAt: string | null;
}

// CHG-4
export interface ChangeTaskData {
  id: string;
  description: string;
  ownerUserId: string;
  ownerName: string;
  dueDate: string;
  status: ChangeTaskStatus;
  evidenceFileName: string | null;
  evidenceContentType: string | null;
  completionNote: string | null;
  completedAt: string | null;
  completedByName: string | null;
  isOverdue: boolean;
}

// CHG-5 / CHG-6 / CHG-7: a document version that references this change request, with the
// training completion of everyone assigned to it.
export interface ChangeDocumentRevisionData {
  versionId: string;
  documentId: string;
  docNumber: string;
  title: string;
  versionLabel: string;
  state: string;
  training: { assigned: number; completed: number };
}

export interface ChangeRequestData {
  id: string;
  tenantId: string;
  changeNumber: string;
  title: string;
  description: string;
  justification: string;
  changeType: ChangeType;
  duration: ChangeDuration;
  proposedImplementationDate: string;
  initiatorUserId: string;
  initiatorName: string;
  status: ChangeRequestStatus;
  links: ChangeRequestLinkData[];
  impactAssessments: ChangeImpactAssessmentData[];
  riskClassification: ChangeRisk | null;
  riskRationale: string | null;
  tasks: ChangeTaskData[];
  documentRevisions: ChangeDocumentRevisionData[];
  approvedAt: string | null;
  rejectionComment: string | null;
  closedAt: string | null;
  createdAt: string;
}

// CHG-9: register summary and ageing of open requests.
export interface ChangeRequestAgeingData {
  total: number;
  open: number;
  closed: number;
  byStatus: Record<string, number>;
  ageing: Array<{ bucket: '0-30' | '31-60' | '61-90' | '>90'; count: number }>;
}

// CHG-8: the "change in progress" banner on equipment (and other linked records).
export interface OpenChangeRequestSummaryData {
  id: string;
  changeNumber: string;
  title: string;
  status: ChangeRequestStatus;
}

// CHG-1: an equipment / room / lot found in the PLT-7 QR registry.
export interface QualityEntityOptionData {
  entityType: string;
  entityId: string;
  entityCode: string;
  entityName: string;
}

// CHG-6: a change request as the Documents module knows it (its local mirror).
export interface DocumentChangeRequestOptionData {
  changeRequestId: string;
  changeNumber: string;
  title: string;
  status: string;
}
