import { workflowEntityTypeLabel, type PendingWorkflowTaskData, type WorkflowInstanceData } from '@pharmaqms/shared';

// PLT-4: the readable record type comes from shared, so screens and notifications use one wording.
export { workflowEntityTypeLabel };

// PLT-4: the record a workflow task is for. Uses the label from GET /workflow/my-pending-tasks
// (e.g. "SOP-QA-001 v1.0 — Gowning Procedure"); without one, the type and raw id, so the task can
// still be told apart.
export function workflowRecordLabel(
  task: Pick<WorkflowInstanceData, 'entityType' | 'entityId'> & Partial<Pick<PendingWorkflowTaskData, 'entityLabel'>>,
): string {
  return task.entityLabel ?? `${workflowEntityTypeLabel(task.entityType)} ${task.entityId}`;
}
