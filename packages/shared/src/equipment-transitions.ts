import { EquipmentStatus } from './enums/equipment';

// EQP-1 lifecycle (SPEC.md §7.3), as an explicit transition map per CLAUDE.md — status is never
// set directly. Retired is terminal (Iron Rule 3). Do Not Use is STRUCTURALLY reachable/leavable
// here, but the service layer (not this map) additionally forbids the generic status-change
// endpoint from entering or leaving it — see EQP-5: only the calibration OOT/disposition flow
// may do that.
export const EQUIPMENT_STATUS_TRANSITIONS: Record<EquipmentStatus, readonly EquipmentStatus[]> = {
  [EquipmentStatus.ACTIVE]: [
    EquipmentStatus.UNDER_MAINTENANCE,
    EquipmentStatus.UNDER_QUALIFICATION,
    EquipmentStatus.RETIRED,
    EquipmentStatus.DO_NOT_USE,
  ],
  [EquipmentStatus.UNDER_MAINTENANCE]: [EquipmentStatus.ACTIVE, EquipmentStatus.RETIRED, EquipmentStatus.DO_NOT_USE],
  [EquipmentStatus.UNDER_QUALIFICATION]: [EquipmentStatus.ACTIVE, EquipmentStatus.RETIRED, EquipmentStatus.DO_NOT_USE],
  // EQP-5/EQP-7: QA's release goes to Under Maintenance instead of Active while a breakdown's
  // maintenance task is still open.
  [EquipmentStatus.DO_NOT_USE]: [EquipmentStatus.ACTIVE, EquipmentStatus.UNDER_MAINTENANCE, EquipmentStatus.RETIRED],
  [EquipmentStatus.RETIRED]: [],
};

// EQP-1 / EQP-5: the moves a user may make by hand (the equipment status-change endpoint and its
// buttons). Do Not Use is entered only by a failed calibration and left only by QA's decision — a
// release disposition, or verifying a later passing calibration — except that quarantined
// equipment may be retired (it then never returns to use).
export function manualEquipmentStatusTransitions(from: EquipmentStatus): EquipmentStatus[] {
  if (from === EquipmentStatus.DO_NOT_USE) return [EquipmentStatus.RETIRED];
  return EQUIPMENT_STATUS_TRANSITIONS[from].filter((to) => to !== EquipmentStatus.DO_NOT_USE);
}

export function isEquipmentStatusTransitionAllowed(from: EquipmentStatus, to: EquipmentStatus): boolean {
  return EQUIPMENT_STATUS_TRANSITIONS[from].includes(to);
}

export function assertEquipmentStatusTransition(from: EquipmentStatus, to: EquipmentStatus): void {
  if (!isEquipmentStatusTransitionAllowed(from, to)) {
    throw new Error(`Invalid equipment status transition: ${from} -> ${to}`);
  }
}
