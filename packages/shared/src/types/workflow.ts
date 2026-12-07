import type { WorkflowAction } from '../enums/workflow-action';
import type { WorkflowInstanceStatus } from '../enums/workflow-instance-status';
import type { SignatureMeaning } from '../enums/signature-meaning';

// PLT-4: one ordered step in a tenant-configurable approval flow (SPEC.md §6.1 / §7.1 DOC-3).
export interface WorkflowTemplateStepData {
  name: string;
  roleId: string;
  signatureMeaning: SignatureMeaning;
  // null = a rejection at this step returns the instance to DRAFT (the author); a number is the
  // index of an earlier step to re-enter IN_PROGRESS at instead.
  rejectToStepIndex: number | null;
}

export interface WorkflowTemplateData {
  id: string;
  tenantId: string;
  entityType: string;
  name: string;
  steps: WorkflowTemplateStepData[];
  isActive: boolean;
}

export interface WorkflowInstanceData {
  id: string;
  tenantId: string;
  templateId: string;
  entityType: string;
  entityId: string;
  status: WorkflowInstanceStatus;
  currentStepIndex: number;
  currentStep: WorkflowTemplateStepData | null;
  overrideAssigneeUserId: string | null;
  totalSteps: number;
  // PLT-4 segregation of duties: who submitted the record (null on instances never submitted, or
  // submitted before this was recorded). That user may not approve or reject its steps.
  submittedByUserId: string | null;
  // PLT-4 segregation of duties: users who may never approve or reject this record (its
  // originator, as its module defines it). Present on GET /workflow/instances/:id only.
  excludedApproverUserIds?: string[];
}

// PLT-4: a pending approval as shown to its assignee (GET /workflow/my-pending-tasks): the
// instance plus a readable label for the record, e.g. "SOP-QA-001 v1.0 — Gowning Procedure",
// supplied by the module that owns the record type. Null when no module labels that type or the
// record is not found in the tenant.
export interface PendingWorkflowTaskData extends WorkflowInstanceData {
  entityLabel: string | null;
}

// Record types whose readable name is not just the identifier split into words.
const WORKFLOW_ENTITY_TYPE_LABELS: Readonly<Record<string, string>> = { Capa: 'CAPA' };

// PLT-4 / PLT-6: a workflow record type as people say it — "DocumentVersion" -> "Document version",
// "ChangeRequest" -> "Change request", "Capa" -> "CAPA". Display only; the stored entityType is
// unchanged. Shared so on-screen task lists and notification wording match.
export function workflowEntityTypeLabel(entityType: string): string {
  const known = WORKFLOW_ENTITY_TYPE_LABELS[entityType];
  if (known) return known;
  const words = entityType
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
  if (words.length === 0) return entityType;
  const [first, ...rest] = words;
  return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(' ');
}

// PLT-4: emitted on every step/assignee change; PLT-6 Notifications subscribes to fan events
// out into the per-user notification log.
export const WORKFLOW_STEP_CHANGED_EVENT = 'workflow.step-changed';

export interface WorkflowStepChangedEvent {
  tenantId: string;
  entityType: string;
  entityId: string;
  instanceId: string;
  action: WorkflowAction;
  fromStatus: WorkflowInstanceStatus;
  toStatus: WorkflowInstanceStatus;
  fromStepIndex: number;
  toStepIndex: number;
  actorId: string;
  actorFullName: string;
  comment: string | null;
  // PLT-6: recipient resolution — the role eligible for the now-current step (null when the
  // instance left IN_PROGRESS), its display name, and the specific user when reassigned.
  toStepRoleId: string | null;
  toStepName: string | null;
  overrideAssigneeUserId: string | null;
  // PLT-6: the author who submitted the instance — recipient of approved/rejected outcomes.
  submittedByUserId: string | null;
  // PLT-4 segregation of duties: users who may never approve or reject this record (its author,
  // submitter or originator). Left out of task-assigned notifications even if they hold the role.
  excludedApproverUserIds: string[];
  // PLT-6: the record's readable label when the event fired (e.g. "SOP-QA-001 v1.0 — Gowning
  // Procedure"), from the module that owns the record type (PLT-4 label registry), so notifications
  // can name the record. Null when no module labels that type or the record was not found.
  entityLabel: string | null;
}
