import { MaterialLotStatus } from './enums/material-lot';

// QRX-2 lifecycle (SPEC.md §7.4), as an explicit transition map per CLAUDE.md — status is never
// set directly. Quarantine may reject directly (no need to force a test cycle before rejecting a
// visibly-bad lot). Decision recorded 2026-12-07 with the developer: QA can put an Approved lot
// back on hold (Quarantine, after which it is tested again before any new approval) or reject it,
// as with any disposition e-signed with a mandatory reason. Rejected is final: material that
// needs re-testing after rejection gets a new lot record.
export const MATERIAL_LOT_STATUS_TRANSITIONS: Record<MaterialLotStatus, readonly MaterialLotStatus[]> = {
  [MaterialLotStatus.QUARANTINE]: [MaterialLotStatus.UNDER_TEST, MaterialLotStatus.REJECTED],
  [MaterialLotStatus.UNDER_TEST]: [MaterialLotStatus.APPROVED, MaterialLotStatus.REJECTED],
  [MaterialLotStatus.APPROVED]: [MaterialLotStatus.QUARANTINE, MaterialLotStatus.REJECTED],
  [MaterialLotStatus.REJECTED]: [],
};

export function isMaterialLotStatusTransitionAllowed(from: MaterialLotStatus, to: MaterialLotStatus): boolean {
  return MATERIAL_LOT_STATUS_TRANSITIONS[from].includes(to);
}

export function assertMaterialLotStatusTransition(from: MaterialLotStatus, to: MaterialLotStatus): void {
  if (!isMaterialLotStatusTransitionAllowed(from, to)) {
    throw new Error(`Invalid material lot status transition: ${from} -> ${to}`);
  }
}
