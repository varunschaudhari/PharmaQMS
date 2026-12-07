import { Injectable } from '@nestjs/common';
import { WorkflowAction, WorkflowInstanceStatus } from '@pharmaqms/shared';

// PLT-4: one approve or reject step as it WILL be once applied. The engine works it out before
// writing anything, so a record's binding can refuse it while nothing is signed or saved yet.
export interface WorkflowRecordChange {
  tenantId: string;
  entityType: string;
  entityId: string;
  action: WorkflowAction.APPROVE | WorkflowAction.REJECT;
  fromStatus: WorkflowInstanceStatus;
  toStatus: WorkflowInstanceStatus;
  fromStepIndex: number;
  toStepIndex: number;
  stepCount: number;
  actor: { userId: string; fullName: string };
  comment: string | null;
  // DOC-2/DOC-3: the plant-local day (YYYY-MM-DD) the approver chose for the record to become
  // effective; only sent on a final approval, and only for record types whose binding takes one.
  effectiveDate: string | null;
}

// PLT-4: how a business module keeps a record's own lifecycle in step with its approval workflow.
// Both methods run INSIDE the approve/reject call (never from a fire-and-forget event), so the
// record can never silently fall behind its workflow:
// - assertCanApply runs before the signing token is consumed, the signature is written or the
//   instance is saved. Throw (an AppException) to refuse the step; nothing has changed yet.
// - apply runs after the instance is saved and before the step-changed event is emitted; an error
//   reaches the caller instead of being logged and lost.
// - buildSignatureSnapshot (PLT-3 / Iron Rule 4) returns the record's signed content, built on
//   the server from the stored record. An approval signs this snapshot's SHA-256, never the one
//   the caller sent, so the signature is bound to what the record actually holds.
// - excludedApprovers (optional; segregation of duties) names the users who may never approve or
//   reject this record's steps — its author(s), as the module defines them, and typically whoever
//   submitted it. The engine refuses them (even holding the step's role), never reassigns a step
//   to them, and leaves the record out of their task list. Record types without it have no such
//   rule.
// A record type with a binding is submitted only through its own module, which checks the record
// first; the generic submit endpoint refuses it (see WorkflowController.submit).
// Contract for implementations: query ONLY within change.tenantId (Iron Rule 5).
export interface WorkflowRecordBinding {
  assertCanApply(change: WorkflowRecordChange): Promise<void>;
  apply(change: WorkflowRecordChange): Promise<void>;
  buildSignatureSnapshot(tenantId: string, entityId: string): Promise<Record<string, unknown>>;
  excludedApprovers?(tenantId: string, entityId: string, submittedByUserId: string | null): Promise<string[]>;
}

// PLT-4: business modules register a binding per entity type in their module's onModuleInit (like
// the label resolvers), so the engine can drive records without depending on any business module.
@Injectable()
export class WorkflowRecordBindingRegistry {
  private readonly bindings = new Map<string, WorkflowRecordBinding>();

  register(entityType: string, binding: WorkflowRecordBinding): void {
    if (this.bindings.has(entityType)) {
      throw new Error(`A workflow record binding for "${entityType}" is already registered.`);
    }
    this.bindings.set(entityType, binding);
  }

  get(entityType: string): WorkflowRecordBinding | null {
    return this.bindings.get(entityType) ?? null;
  }
}
