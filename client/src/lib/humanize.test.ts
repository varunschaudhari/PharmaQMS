import { describe, expect, it } from 'vitest';
import { formatAuditValue, formatEnumLabel, humanizeIdentifier } from './humanize';

describe('Display of stored code values', () => {
  it('shows codes as sentence-case words, keeping acronyms upper-case', () => {
    expect(formatEnumLabel('unplanned')).toBe('Unplanned');
    expect(formatEnumLabel('computerized_system')).toBe('Computerized system');
    expect(formatEnumLabel('under_review')).toBe('Under review');
    expect(formatEnumLabel('oos')).toBe('OOS');
    expect(formatEnumLabel('pending_qa_verification')).toBe('Pending QA verification');
    expect(formatEnumLabel('five_why')).toBe('5 Whys');
  });

  it('shows a missing value as a dash', () => {
    expect(formatEnumLabel(null)).toBe('—');
    expect(formatEnumLabel(undefined)).toBe('—');
    expect(formatEnumLabel('')).toBe('—');
  });
});

describe('PLT-2 audit trail display helpers', () => {
  it('PLT-2: turns audit actions and field names into readable labels', () => {
    expect(humanizeIdentifier('status_change')).toBe('Status change');
    expect(humanizeIdentifier('change_impact_assessed')).toBe('Change impact assessed');
    expect(humanizeIdentifier('nextDueDate')).toBe('Next due date');
    expect(humanizeIdentifier('agencyId')).toBe('Agency ID');
    expect(humanizeIdentifier('status')).toBe('Status');
    expect(humanizeIdentifier('PQ')).toBe('PQ');
  });

  it('PLT-2: leaves labels that are already words unchanged', () => {
    expect(humanizeIdentifier('Quality Assurance')).toBe('Quality Assurance');
  });

  it('PLT-2: reports a missing value as empty and keeps real values intact', () => {
    expect(formatAuditValue(undefined)).toBeNull();
    expect(formatAuditValue(null)).toBeNull();
    expect(formatAuditValue('')).toBeNull();
    expect(formatAuditValue([])).toBeNull();
    expect(formatAuditValue(false)).toBe('false');
    expect(formatAuditValue(0)).toBe('0');
    expect(formatAuditValue('2026-06-01T00:00:00.000Z')).toBe('2026-06-01T00:00:00.000Z');
    expect(formatAuditValue(['a', 'b'])).toBe('a, b');
    expect(formatAuditValue({ type: 'Equipment', code: 'EQP-0003' })).toBe('{"type":"Equipment","code":"EQP-0003"}');
  });
});
