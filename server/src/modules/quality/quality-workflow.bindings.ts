import { Injectable } from '@nestjs/common';
import { CapaStatus, ChangeRequestStatus, DeviationStatus, WorkflowAction, WorkflowInstanceStatus } from '@pharmaqms/shared';
import type { WorkflowRecordBinding, WorkflowRecordChange } from '../../platform/workflow/workflow-record-binding.registry';
import { CapaService } from './capa.service';
import { ChangeRequestService } from './change-request.service';
import { DeviationService } from './deviation.service';
import { badRequest } from './quality-support';

// DEV-6 / CAPA-3 / CHG-3: the PLT-4 workflow is the approval authority; these bindings keep each
// record in step with it INSIDE the approve/reject request (WorkflowRecordBindingRegistry), so a
// record can never be left behind an approved workflow, a step the record cannot follow is refused
// before anything is signed, and approvers sign a snapshot of the record built here on the server.
// They replace the earlier fire-and-forget event listener. A bound record type is submitted only
// through its own module (the generic submit endpoint refuses it), which runs its checks first.

// What one step means for the record: final approval, a rejection back to its author, or neither
// (moving on to a later step, or back to an earlier one — the record stays pending).
export function qualityOutcome(change: Pick<WorkflowRecordChange, 'action' | 'toStatus'>): 'approved' | 'rejected' | null {
  if (change.action === WorkflowAction.APPROVE && change.toStatus === WorkflowInstanceStatus.APPROVED) return 'approved';
  if (change.action === WorkflowAction.REJECT && change.toStatus === WorkflowInstanceStatus.DRAFT) return 'rejected';
  return null;
}

function iso(value: Date | string | null | undefined): string | null {
  return value ? new Date(value).toISOString() : null;
}

// PLT-4: quality records take effect when approved; an effective date sent with the approval is
// refused rather than silently ignored (only document versions take one, DOC-2).
function refuseEffectiveDate(change: WorkflowRecordChange): void {
  if (change.effectiveDate) throw badRequest('This record does not take an effective date.');
}

function notAwaiting(number: string, status: string, step: string): never {
  throw badRequest(`${number} is ${status.replace(/_/g, ' ')}, not awaiting ${step} — this approval step cannot be applied to it.`);
}

// DEV-6: QA closure of a deviation.
@Injectable()
export class DeviationWorkflowBinding implements WorkflowRecordBinding {
  constructor(private readonly deviationService: DeviationService) {}

  async assertCanApply(change: WorkflowRecordChange): Promise<void> {
    refuseEffectiveDate(change);
    const deviation = await this.deviationService.findOrThrow(change.tenantId, change.entityId);
    if (deviation.status !== DeviationStatus.PENDING_QA_CLOSURE) notAwaiting(deviation.deviationNumber, deviation.status, 'QA closure');
  }

  async apply(change: WorkflowRecordChange): Promise<void> {
    const outcome = qualityOutcome(change);
    if (outcome) await this.deviationService.applyClosureOutcome(change.tenantId, change.entityId, outcome, change.actor, change.comment);
  }

  // PLT-3 / Iron Rule 4: the closure signature covers the investigation being closed.
  async buildSignatureSnapshot(tenantId: string, deviationId: string): Promise<Record<string, unknown>> {
    const d = await this.deviationService.findOrThrow(tenantId, deviationId);
    return {
      deviationId: d._id.toString(),
      deviationNumber: d.deviationNumber,
      title: d.title,
      description: d.description,
      type: d.type,
      occurredAt: iso(d.occurredAt),
      discoveredOn: iso(d.discoveredOn),
      departmentId: d.departmentId?.toString() ?? null,
      productBatchRef: d.productBatchRef ?? null,
      links: d.links.map((link) => ({ entityType: link.entityType, entityId: link.entityId, entityCode: link.entityCode })),
      documentVersionId: d.documentVersionId ?? null,
      calibrationRecordId: d.calibrationRecordId ?? null,
      classification: d.classification ?? null,
      immediateAction: d.immediateAction ?? null,
      initialImpactAssessment: d.initialImpactAssessment ?? null,
      investigatorUserId: d.investigatorUserId ?? null,
      rootCauseMethod: d.rootCauseMethod ?? null,
      rootCauseAnalysis: d.rootCauseAnalysis ?? null,
      rootCauseCategory: d.rootCauseCategory ?? null,
      productImpactAssessment: d.productImpactAssessment ?? null,
      attachments: d.attachments.map((file) => ({ fileKey: file.fileKey, fileName: file.fileName, contentType: file.contentType })),
      capaLinks: d.capaLinks.map((link) => ({ capaId: link.capaId, requiredForClosure: link.requiredForClosure })),
      addenda: d.addenda.map((entry) => ({ text: entry.text, addedByUserId: entry.addedByUserId, addedAt: iso(entry.addedAt) })),
    };
  }
}

// CAPA-3: approval of a CAPA's action plan.
@Injectable()
export class CapaWorkflowBinding implements WorkflowRecordBinding {
  constructor(private readonly capaService: CapaService) {}

  async assertCanApply(change: WorkflowRecordChange): Promise<void> {
    refuseEffectiveDate(change);
    const capa = await this.capaService.findOrThrow(change.tenantId, change.entityId);
    if (capa.status !== CapaStatus.PENDING_PLAN_APPROVAL) notAwaiting(capa.capaNumber, capa.status, 'plan approval');
  }

  async apply(change: WorkflowRecordChange): Promise<void> {
    const outcome = qualityOutcome(change);
    if (outcome) await this.capaService.applyPlanOutcome(change.tenantId, change.entityId, outcome, change.actor, change.comment);
  }

  // PLT-3 / Iron Rule 4: the plan-approval signature covers the plan as approved.
  async buildSignatureSnapshot(tenantId: string, capaId: string): Promise<Record<string, unknown>> {
    const c = await this.capaService.findOrThrow(tenantId, capaId);
    return {
      capaId: c._id.toString(),
      capaNumber: c.capaNumber,
      title: c.title,
      source: c.source,
      problemStatement: c.problemStatement,
      deviationIds: [...c.deviationIds],
      ownerUserId: c.ownerUserId,
      departmentId: c.departmentId?.toString() ?? null,
      targetDate: iso(c.targetDate),
      effectivenessCriteria: c.effectivenessCriteria ?? null,
      effectivenessCheckDate: iso(c.effectivenessCheckDate),
      actions: c.actions.map((action) => ({
        actionId: action._id.toString(),
        type: action.type,
        kind: action.kind,
        description: action.description,
        ownerUserId: action.ownerUserId,
        dueDate: iso(action.dueDate),
        documentId: action.documentId ?? null,
        retrainingVersionId: action.retrainingVersionId ?? null,
        retrainingUserIds: [...(action.retrainingUserIds ?? [])],
        retrainingRoleIds: [...(action.retrainingRoleIds ?? [])],
        revisionVersionId: action.revisionVersionId ?? null,
      })),
    };
  }
}

// CHG-3: approval of a change request (steps by risk: ChangeRequest:minor / ChangeRequest:major).
@Injectable()
export class ChangeRequestWorkflowBinding implements WorkflowRecordBinding {
  constructor(private readonly changeService: ChangeRequestService) {}

  async assertCanApply(change: WorkflowRecordChange): Promise<void> {
    refuseEffectiveDate(change);
    const request = await this.changeService.findOrThrow(change.tenantId, change.entityId);
    if (request.status !== ChangeRequestStatus.PENDING_APPROVAL) notAwaiting(request.changeNumber, request.status, 'approval');
  }

  async apply(change: WorkflowRecordChange): Promise<void> {
    const outcome = qualityOutcome(change);
    if (outcome) await this.changeService.applyApprovalOutcome(change.tenantId, change.entityId, outcome, change.actor, change.comment);
  }

  // PLT-3 / Iron Rule 4: the approval signature covers the change, its impact assessment and risk.
  async buildSignatureSnapshot(tenantId: string, changeId: string): Promise<Record<string, unknown>> {
    const r = await this.changeService.findOrThrow(tenantId, changeId);
    return {
      changeId: r._id.toString(),
      changeNumber: r.changeNumber,
      title: r.title,
      description: r.description,
      justification: r.justification,
      changeType: r.changeType,
      duration: r.duration,
      proposedImplementationDate: iso(r.proposedImplementationDate),
      initiatorUserId: r.initiatorUserId,
      links: r.links.map((link) => ({
        entityType: link.entityType,
        entityId: link.entityId,
        entityCode: link.entityCode,
        requalificationRequired: link.requalificationRequired ?? false,
      })),
      impactAssessments: r.impactAssessments.map((row) => ({
        function: row.function,
        assessorUserId: row.assessorUserId ?? null,
        impact: row.impact ?? null,
        notes: row.notes ?? null,
        assessedAt: iso(row.assessedAt),
      })),
      riskClassification: r.riskClassification ?? null,
      riskRationale: r.riskRationale ?? null,
      tasks: r.tasks.map((task) => ({ description: task.description, ownerUserId: task.ownerUserId, dueDate: iso(task.dueDate) })),
    };
  }
}
