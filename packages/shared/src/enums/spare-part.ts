// EQP-12 (SPEC.md §7.3): a spare part's own catalog status — Discontinued is reversible (a part
// can come back into stock/support), same "bidirectional, not terminal" reasoning as
// CalibrationAgencyStatus's Active/Suspended.
export enum SparePartStatus {
  ACTIVE = 'active',
  DISCONTINUED = 'discontinued',
}
