import { SparePartStatus } from './enums/spare-part';

// EQP-12 lifecycle, as an explicit transition map per CLAUDE.md. Both directions are allowed —
// Discontinued is a reversible catalog state (a part can come back into support), not a terminal
// state like Room/Equipment's Retired — same reasoning as CalibrationAgencyStatus's Suspended.
export const SPARE_PART_STATUS_TRANSITIONS: Record<SparePartStatus, readonly SparePartStatus[]> = {
  [SparePartStatus.ACTIVE]: [SparePartStatus.DISCONTINUED],
  [SparePartStatus.DISCONTINUED]: [SparePartStatus.ACTIVE],
};

export function isSparePartStatusTransitionAllowed(from: SparePartStatus, to: SparePartStatus): boolean {
  return SPARE_PART_STATUS_TRANSITIONS[from].includes(to);
}

export function assertSparePartStatusTransition(from: SparePartStatus, to: SparePartStatus): void {
  if (!isSparePartStatusTransitionAllowed(from, to)) {
    throw new Error(`Invalid spare part status transition: ${from} -> ${to}`);
  }
}
