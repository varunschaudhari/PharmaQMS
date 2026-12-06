import { ChangeRequestStatus } from './enums/change-control';
import { CapaStatus } from './enums/capa';
import { DeviationStatus } from './enums/deviation';

// DEV / CAPA (SPEC.md §7.5–7.6): explicit transition maps (CLAUDE.md) — an invalid move throws.

export const DEVIATION_STATUS_TRANSITIONS: Record<DeviationStatus, readonly DeviationStatus[]> = {
  [DeviationStatus.DRAFT]: [DeviationStatus.LOGGED, DeviationStatus.CANCELLED],
  [DeviationStatus.LOGGED]: [DeviationStatus.UNDER_INVESTIGATION],
  [DeviationStatus.UNDER_INVESTIGATION]: [DeviationStatus.PENDING_QA_CLOSURE],
  // DEV-6: closure approved, or rejected back to the investigator.
  [DeviationStatus.PENDING_QA_CLOSURE]: [DeviationStatus.CLOSED, DeviationStatus.UNDER_INVESTIGATION],
  [DeviationStatus.CLOSED]: [],
  [DeviationStatus.CANCELLED]: [],
};

export function assertDeviationStatusTransition(from: DeviationStatus, to: DeviationStatus): void {
  if (!DEVIATION_STATUS_TRANSITIONS[from].includes(to)) {
    throw new Error(`Invalid deviation status transition: ${from} -> ${to}`);
  }
}

export const CAPA_STATUS_TRANSITIONS: Record<CapaStatus, readonly CapaStatus[]> = {
  [CapaStatus.DRAFT]: [CapaStatus.PENDING_PLAN_APPROVAL, CapaStatus.CANCELLED],
  // CAPA-3: plan approved, or rejected back to the owner for rework.
  [CapaStatus.PENDING_PLAN_APPROVAL]: [CapaStatus.IN_PROGRESS, CapaStatus.DRAFT],
  [CapaStatus.IN_PROGRESS]: [CapaStatus.PENDING_EFFECTIVENESS_CHECK],
  [CapaStatus.PENDING_EFFECTIVENESS_CHECK]: [CapaStatus.CLOSED_EFFECTIVE, CapaStatus.CLOSED_NOT_EFFECTIVE],
  [CapaStatus.CLOSED_EFFECTIVE]: [],
  [CapaStatus.CLOSED_NOT_EFFECTIVE]: [],
  [CapaStatus.CANCELLED]: [],
};

export function assertCapaStatusTransition(from: CapaStatus, to: CapaStatus): void {
  if (!CAPA_STATUS_TRANSITIONS[from].includes(to)) {
    throw new Error(`Invalid CAPA status transition: ${from} -> ${to}`);
  }
}

// CHG (SPEC.md §7.7): Draft → Impact Assessment → Pending Approval → Approved → Implementation →
// Pending Closure Verification → Closed. Rejection (CHG-3) returns the request to its initiator,
// who may revise it back to Draft; QA can return a closure submission to Implementation.
export const CHANGE_REQUEST_STATUS_TRANSITIONS: Readonly<Record<ChangeRequestStatus, readonly ChangeRequestStatus[]>> = {
  [ChangeRequestStatus.DRAFT]: [ChangeRequestStatus.IMPACT_ASSESSMENT, ChangeRequestStatus.CANCELLED],
  [ChangeRequestStatus.IMPACT_ASSESSMENT]: [ChangeRequestStatus.PENDING_APPROVAL],
  [ChangeRequestStatus.PENDING_APPROVAL]: [ChangeRequestStatus.APPROVED, ChangeRequestStatus.REJECTED],
  [ChangeRequestStatus.APPROVED]: [ChangeRequestStatus.IMPLEMENTATION],
  [ChangeRequestStatus.IMPLEMENTATION]: [ChangeRequestStatus.PENDING_CLOSURE_VERIFICATION],
  [ChangeRequestStatus.PENDING_CLOSURE_VERIFICATION]: [ChangeRequestStatus.CLOSED, ChangeRequestStatus.IMPLEMENTATION],
  [ChangeRequestStatus.REJECTED]: [ChangeRequestStatus.DRAFT],
  [ChangeRequestStatus.CLOSED]: [],
  [ChangeRequestStatus.CANCELLED]: [],
};

export function assertChangeRequestStatusTransition(from: ChangeRequestStatus, to: ChangeRequestStatus): void {
  if (!CHANGE_REQUEST_STATUS_TRANSITIONS[from].includes(to)) {
    throw new Error(`Invalid change request status transition: ${from} → ${to}.`);
  }
}
