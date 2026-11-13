import {
  CAPA_STATUS_TRANSITIONS,
  CapaStatus,
  DEVIATION_STATUS_TRANSITIONS,
  DeviationStatus,
  assertCapaStatusTransition,
  assertDeviationStatusTransition,
} from '@pharmaqms/shared';

describe('DEV-1 DEV-3 DEV-6 deviation status transition map', () => {
  it('DEV-1: a draft is logged or cancelled — nothing else', () => {
    expect(DEVIATION_STATUS_TRANSITIONS[DeviationStatus.DRAFT]).toEqual([DeviationStatus.LOGGED, DeviationStatus.CANCELLED]);
  });

  it('DEV-3: a logged deviation can only go to investigation (via triage) — it cannot be cancelled once logged', () => {
    expect(DEVIATION_STATUS_TRANSITIONS[DeviationStatus.LOGGED]).toEqual([DeviationStatus.UNDER_INVESTIGATION]);
    expect(() => assertDeviationStatusTransition(DeviationStatus.LOGGED, DeviationStatus.CANCELLED)).toThrow();
    expect(() => assertDeviationStatusTransition(DeviationStatus.LOGGED, DeviationStatus.CLOSED)).toThrow();
  });

  it('DEV-6: pending QA closure either closes or goes back to investigation', () => {
    expect(DEVIATION_STATUS_TRANSITIONS[DeviationStatus.PENDING_QA_CLOSURE]).toEqual([DeviationStatus.CLOSED, DeviationStatus.UNDER_INVESTIGATION]);
  });

  it('DEV-6 / Iron Rule 3: closed and cancelled are terminal', () => {
    for (const target of Object.values(DeviationStatus)) {
      expect(() => assertDeviationStatusTransition(DeviationStatus.CLOSED, target)).toThrow();
      expect(() => assertDeviationStatusTransition(DeviationStatus.CANCELLED, target)).toThrow();
    }
  });
});

describe('CAPA-3 CAPA-4 CAPA status transition map', () => {
  it('CAPA-3: a draft is submitted for plan approval or cancelled; a rejected plan returns to draft', () => {
    expect(CAPA_STATUS_TRANSITIONS[CapaStatus.DRAFT]).toEqual([CapaStatus.PENDING_PLAN_APPROVAL, CapaStatus.CANCELLED]);
    expect(CAPA_STATUS_TRANSITIONS[CapaStatus.PENDING_PLAN_APPROVAL]).toEqual([CapaStatus.IN_PROGRESS, CapaStatus.DRAFT]);
  });

  it('CAPA-3: work cannot start (In Progress) without plan approval', () => {
    expect(() => assertCapaStatusTransition(CapaStatus.DRAFT, CapaStatus.IN_PROGRESS)).toThrow();
  });

  it('CAPA-4: only a CAPA awaiting its effectiveness check can close, either way', () => {
    expect(CAPA_STATUS_TRANSITIONS[CapaStatus.PENDING_EFFECTIVENESS_CHECK]).toEqual([CapaStatus.CLOSED_EFFECTIVE, CapaStatus.CLOSED_NOT_EFFECTIVE]);
    expect(() => assertCapaStatusTransition(CapaStatus.IN_PROGRESS, CapaStatus.CLOSED_EFFECTIVE)).toThrow();
  });

  it('CAPA-4 / Iron Rule 3: closed and cancelled CAPAs are terminal; an approved plan cannot be cancelled', () => {
    for (const target of Object.values(CapaStatus)) {
      expect(() => assertCapaStatusTransition(CapaStatus.CLOSED_EFFECTIVE, target)).toThrow();
      expect(() => assertCapaStatusTransition(CapaStatus.CLOSED_NOT_EFFECTIVE, target)).toThrow();
      expect(() => assertCapaStatusTransition(CapaStatus.CANCELLED, target)).toThrow();
    }
    expect(() => assertCapaStatusTransition(CapaStatus.IN_PROGRESS, CapaStatus.CANCELLED)).toThrow();
  });
});
