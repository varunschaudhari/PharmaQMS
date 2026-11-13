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
