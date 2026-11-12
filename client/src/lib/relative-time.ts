// Presentation-only formatting of already-fetched, server-issued ISO date strings (Iron Rule 6:
// server time only — this never originates or trusts a client "now" for anything but display).
// Compares calendar days, not raw millisecond deltas, so "today" means the same calendar day
// regardless of what time of day either timestamp carries.
function daysBetween(dateString: string, now: Date): number {
  const target = new Date(dateString);
  const startOfTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate());
  const startOfNow = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((startOfTarget.getTime() - startOfNow.getTime()) / (1000 * 60 * 60 * 24));
}

// For "due" dates (calibration/cleaning/review/training) where a past date means overdue —
// used next to due-list and dashboard entries so urgency is scannable without doing date math.
export function formatDueRelative(dateString: string, now: Date = new Date()): string {
  const days = daysBetween(dateString, now);
  if (days === 0) return 'due today';
  if (days === 1) return 'due tomorrow';
  if (days > 1) return `due in ${days} days`;
  if (days === -1) return '1 day overdue';
  return `${Math.abs(days)} days overdue`;
}

// For neutral historical/future dates (created, expired, effective) with no "overdue" connotation.
export function formatRelative(dateString: string, now: Date = new Date()): string {
  const days = daysBetween(dateString, now);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  if (days > 1) return `in ${days} days`;
  return `${Math.abs(days)} days ago`;
}
