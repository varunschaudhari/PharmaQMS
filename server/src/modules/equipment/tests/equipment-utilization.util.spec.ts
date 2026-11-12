import { LogbookEntryType } from '@pharmaqms/shared';
import { computeUsageTotals } from '../equipment-utilization.util';

describe('EQP-12 computeUsageTotals', () => {
  it('EQP-12: sums complete start/stop pairs into minutes and counts sessions', () => {
    const totals = computeUsageTotals([
      { entryType: LogbookEntryType.USAGE_START, occurredAt: new Date('2026-08-01T09:00:00.000Z') },
      { entryType: LogbookEntryType.USAGE_STOP, occurredAt: new Date('2026-08-01T09:30:00.000Z') },
      { entryType: LogbookEntryType.USAGE_START, occurredAt: new Date('2026-08-02T10:00:00.000Z') },
      { entryType: LogbookEntryType.USAGE_STOP, occurredAt: new Date('2026-08-02T11:00:00.000Z') },
    ]);

    expect(totals.sessionCount).toBe(2);
    expect(totals.totalUsageMinutes).toBe(90);
    expect(totals.lastUsedAt).toEqual(new Date('2026-08-02T10:00:00.000Z'));
  });

  it('EQP-12: an unpaired trailing START (equipment currently in use) does not count toward totals', () => {
    const totals = computeUsageTotals([
      { entryType: LogbookEntryType.USAGE_START, occurredAt: new Date('2026-08-01T09:00:00.000Z') },
      { entryType: LogbookEntryType.USAGE_STOP, occurredAt: new Date('2026-08-01T09:30:00.000Z') },
      { entryType: LogbookEntryType.USAGE_START, occurredAt: new Date('2026-08-03T08:00:00.000Z') },
    ]);

    expect(totals.sessionCount).toBe(1);
    expect(totals.totalUsageMinutes).toBe(30);
    // lastUsedAt still reflects the open session's own start — "when was this last used".
    expect(totals.lastUsedAt).toEqual(new Date('2026-08-03T08:00:00.000Z'));
  });

  it('EQP-12: entries out of chronological order are sorted before pairing', () => {
    const totals = computeUsageTotals([
      { entryType: LogbookEntryType.USAGE_STOP, occurredAt: new Date('2026-08-01T09:30:00.000Z') },
      { entryType: LogbookEntryType.USAGE_START, occurredAt: new Date('2026-08-01T09:00:00.000Z') },
    ]);

    expect(totals.sessionCount).toBe(1);
    expect(totals.totalUsageMinutes).toBe(30);
  });

  it('EQP-12: a STOP with no preceding open START is ignored, not negative', () => {
    const totals = computeUsageTotals([{ entryType: LogbookEntryType.USAGE_STOP, occurredAt: new Date('2026-08-01T09:30:00.000Z') }]);

    expect(totals.sessionCount).toBe(0);
    expect(totals.totalUsageMinutes).toBe(0);
    expect(totals.lastUsedAt).toBeNull();
  });

  it('EQP-12: no entries at all yields zeroed-out totals', () => {
    const totals = computeUsageTotals([]);
    expect(totals).toEqual({ totalUsageMinutes: 0, sessionCount: 0, lastUsedAt: null });
  });
});
