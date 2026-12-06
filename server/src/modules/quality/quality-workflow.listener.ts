import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { WORKFLOW_STEP_CHANGED_EVENT, WorkflowAction, WorkflowInstanceStatus, type WorkflowStepChangedEvent } from '@pharmaqms/shared';
import { CapaService } from './capa.service';
import { ChangeRequestService } from './change-request.service';
import { DeviationService } from './deviation.service';
import { CAPA_ENTITY_TYPE, CHANGE_REQUEST_ENTITY_TYPE, DEVIATION_ENTITY_TYPE } from './quality-entity-types';

// DEV-6 / CAPA-3 / CHG-3: the PLT-4 workflow is the approval authority. This listener applies the final
// outcome — deviation closure, CAPA plan approval — through the services, so the shared
// transition maps still guard each move and each change is audited with the workflow comment.
@Injectable()
export class QualityWorkflowListener {
  private readonly logger = new Logger(QualityWorkflowListener.name);

  constructor(
    private readonly deviationService: DeviationService,
    private readonly capaService: CapaService,
    private readonly changeService: ChangeRequestService,
  ) {}

  @OnEvent(WORKFLOW_STEP_CHANGED_EVENT)
  async handleStepChanged(event: WorkflowStepChangedEvent): Promise<void> {
    if (![DEVIATION_ENTITY_TYPE, CAPA_ENTITY_TYPE, CHANGE_REQUEST_ENTITY_TYPE].includes(event.entityType)) return;
    try {
      await this.sync(event);
    } catch (error) {
      this.logger.error(
        `Failed to sync ${event.entityType} ${event.entityId} with workflow event (${event.action})`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  async sync(event: WorkflowStepChangedEvent): Promise<void> {
    const outcome = workflowOutcome(event);
    if (!outcome) return;
    const actor = { userId: event.actorId, fullName: event.actorFullName };
    if (event.entityType === DEVIATION_ENTITY_TYPE) {
      await this.deviationService.applyClosureOutcome(event.tenantId, event.entityId, outcome, actor, event.comment);
    } else if (event.entityType === CHANGE_REQUEST_ENTITY_TYPE) {
      // CHG-3: approval, or rejection back to the initiator with the mandatory comment.
      await this.changeService.applyApprovalOutcome(event.tenantId, event.entityId, outcome, actor, event.comment);
    } else {
      await this.capaService.applyPlanOutcome(event.tenantId, event.entityId, outcome, actor, event.comment);
    }
  }
}

// Final approval, or a rejection sent back to the originator (draft). Intermediate steps
// (approve → still in progress; reject back to an earlier step) don't change the record.
function workflowOutcome(event: WorkflowStepChangedEvent): 'approved' | 'rejected' | null {
  if (event.action === WorkflowAction.APPROVE && event.toStatus === WorkflowInstanceStatus.APPROVED) return 'approved';
  if (event.action === WorkflowAction.REJECT && event.toStatus === WorkflowInstanceStatus.DRAFT) return 'rejected';
  return null;
}
