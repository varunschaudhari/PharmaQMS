import { LogbookEntryType } from '@pharmaqms/shared';

export interface UsageLogbookEntry {
  entryType: LogbookEntryType.USAGE_START | LogbookEntryType.USAGE_STOP;
  occurredAt: Date;
}

export interface UsageTotals {
  totalUsageMinutes: number;
  sessionCount: number;
  lastUsedAt: Date | null;
}

// EQP-12: pairs consecutive USAGE_START -> USAGE_STOP entries (chronological) into complete
// sessions and sums their duration. A trailing, unmatched START (equipment currently in use) does
// NOT count toward the totals — only complete pairs do, so a report's numbers never depend on
// "now" and stay stable/reproducible regardless of when it's generated. `lastUsedAt` tracks the
// most recent START seen (whether or not it has been stopped yet), since "when was this last
// used" is naturally answered by when a session began, not when the last COMPLETED one ended.
//
// Known limitation: when totals are computed over a bounded window (e.g. "last 30 days"), a
// session whose START falls outside the window but whose STOP falls inside it (or vice versa) is
// dropped entirely rather than partially counted — an accepted simplification for this P2
// analytics feature rather than a full interval-clipping calculation.
export function computeUsageTotals(entries: UsageLogbookEntry[]): UsageTotals {
  const sorted = [...entries].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  let totalMs = 0;
  let sessionCount = 0;
  let lastUsedAt: Date | null = null;
  let openStart: Date | null = null;

  for (const entry of sorted) {
    if (entry.entryType === LogbookEntryType.USAGE_START) {
      openStart = entry.occurredAt;
      lastUsedAt = entry.occurredAt;
    } else if (entry.entryType === LogbookEntryType.USAGE_STOP && openStart) {
      totalMs += entry.occurredAt.getTime() - openStart.getTime();
      sessionCount += 1;
      openStart = null;
    }
  }

  return { totalUsageMinutes: Math.round(totalMs / 60_000), sessionCount, lastUsedAt };
}
