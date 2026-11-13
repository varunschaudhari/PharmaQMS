import { NotificationEvent } from '@pharmaqms/shared';
import { isPastDue } from './quality-support';

// DEV-7 / CAPA-5: deviation and CAPA timelines are short (15–45 days), so "due soon" is the last
// three days before a calendar due date rather than the 30-day window used for calibration.
export const QUALITY_DUE_SOON_WINDOW_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

export function dueEvent(dueDate: Date | null, now: Date): NotificationEvent.DUE_SOON | NotificationEvent.OVERDUE | null {
  if (!dueDate) return null;
  if (isPastDue(dueDate, now)) return NotificationEvent.OVERDUE;
  return dueDate.getTime() - now.getTime() <= QUALITY_DUE_SOON_WINDOW_DAYS * DAY_MS ? NotificationEvent.DUE_SOON : null;
}
