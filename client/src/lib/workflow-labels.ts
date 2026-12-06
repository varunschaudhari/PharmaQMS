import type { PendingWorkflowTaskData, WorkflowInstanceData } from '@pharmaqms/shared';
import { humanizeIdentifier } from './humanize';

// Record types whose display name is not just the identifier split into words.
const ENTITY_TYPE_LABELS: Record<string, string> = { Capa: 'CAPA' };

// PLT-4: a workflow record type as people say it — "DocumentVersion" -> "Document version",
// "ChangeRequest" -> "Change request", "Capa" -> "CAPA". Presentation only.
export function workflowEntityTypeLabel(entityType: string): string {
  return ENTITY_TYPE_LABELS[entityType] ?? humanizeIdentifier(entityType);
}

// PLT-4: the record a workflow task is for. Uses the label from GET /workflow/my-pending-tasks
// (e.g. "SOP-QA-001 v1.0 — Gowning Procedure"); without one, the type and raw id, so the task can
// still be told apart.
export function workflowRecordLabel(
  task: Pick<WorkflowInstanceData, 'entityType' | 'entityId'> & Partial<Pick<PendingWorkflowTaskData, 'entityLabel'>>,
): string {
  return task.entityLabel ?? `${workflowEntityTypeLabel(task.entityType)} ${task.entityId}`;
}
