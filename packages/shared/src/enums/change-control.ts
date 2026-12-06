// CHG (SPEC.md §7.7, provisional): change control lifecycle and classifications.
export enum ChangeRequestStatus {
  DRAFT = 'draft',
  IMPACT_ASSESSMENT = 'impact_assessment',
  PENDING_APPROVAL = 'pending_approval',
  APPROVED = 'approved',
  IMPLEMENTATION = 'implementation',
  PENDING_CLOSURE_VERIFICATION = 'pending_closure_verification',
  CLOSED = 'closed',
  // CHG-3: returned to the initiator with a mandatory comment; revisable back to Draft.
  REJECTED = 'rejected',
  // Iron Rule 3: a draft that was never submitted.
  CANCELLED = 'cancelled',
}

export enum ChangeType {
  DOCUMENT = 'document',
  EQUIPMENT = 'equipment',
  PROCESS = 'process',
  FACILITY = 'facility',
  SUPPLIER = 'supplier',
  COMPUTERIZED_SYSTEM = 'computerized_system',
}

export enum ChangeDuration {
  TEMPORARY = 'temporary',
  PERMANENT = 'permanent',
}

// CHG-2 / CHG-3: risk drives which approval steps apply.
export enum ChangeRisk {
  MINOR = 'minor',
  MAJOR = 'major',
}

export enum ChangeTaskStatus {
  OPEN = 'open',
  COMPLETED = 'completed',
}

export const CHANGE_REQUEST_STATUS_LABELS: Record<ChangeRequestStatus, string> = {
  [ChangeRequestStatus.DRAFT]: 'Draft',
  [ChangeRequestStatus.IMPACT_ASSESSMENT]: 'Impact assessment',
  [ChangeRequestStatus.PENDING_APPROVAL]: 'Pending approval',
  [ChangeRequestStatus.APPROVED]: 'Approved',
  [ChangeRequestStatus.IMPLEMENTATION]: 'Implementation',
  [ChangeRequestStatus.PENDING_CLOSURE_VERIFICATION]: 'Pending closure verification',
  [ChangeRequestStatus.CLOSED]: 'Closed',
  [ChangeRequestStatus.REJECTED]: 'Rejected',
  [ChangeRequestStatus.CANCELLED]: 'Cancelled',
};

// CHG-8 / CHG-9: a change is "in progress" from submission until it is closed.
export const OPEN_CHANGE_REQUEST_STATUSES: readonly ChangeRequestStatus[] = [
  ChangeRequestStatus.IMPACT_ASSESSMENT,
  ChangeRequestStatus.PENDING_APPROVAL,
  ChangeRequestStatus.APPROVED,
  ChangeRequestStatus.IMPLEMENTATION,
  ChangeRequestStatus.PENDING_CLOSURE_VERIFICATION,
];

// CHG-6: a new document version may reference a change request in these states (approved, and
// being implemented).
export const CHANGE_REQUEST_STATUSES_ALLOWING_DOCUMENT_REVISION: readonly ChangeRequestStatus[] = [
  ChangeRequestStatus.APPROVED,
  ChangeRequestStatus.IMPLEMENTATION,
];

// CHG-2: the tenant-configurable list of impacted functions starts from these.
export const DEFAULT_CHANGE_IMPACT_FUNCTIONS: readonly string[] = [
  'Quality Assurance',
  'Quality Control',
  'Production',
  'Engineering',
  'Regulatory Affairs',
  'Validation',
  'IT',
];

// CHG-3: PLT-4 templates are chosen by risk — admins configure one for each of these.
export function changeRequestWorkflowTemplateKey(risk: ChangeRisk): string {
  return `ChangeRequest:${risk}`;
}
