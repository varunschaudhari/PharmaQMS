import { z } from 'zod';

// Iron Rule 7 / SPEC.md §5.4: a date string is validated at the edge, so a malformed value is a
// 400 VALIDATION_ERROR — never `new Date('abc')` reaching Mongo as an Invalid Date (a 500) after,
// say, a PLT-5 number has already been consumed.
//
// Accepted: a calendar date `YYYY-MM-DD` (what <input type="date"> sends) or an ISO 8601 date-time
// WITH an explicit offset (`…Z` or `…+05:30`), so an instant is never ambiguous. Impossible dates
// (2026-02-30) are rejected rather than silently rolled over by JavaScript's Date.
const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

function isRealCalendarDay(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2999 || month < 1 || month > 12 || day < 1) return false;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= daysInMonth;
}

export function isValidDateInput(value: string): boolean {
  const match = CALENDAR_DATE.exec(value) ?? DATE_TIME.exec(value);
  if (!match) return false;
  return isRealCalendarDay(Number(match[1]), Number(match[2]), Number(match[3])) && !Number.isNaN(Date.parse(value));
}

export function dateInputSchema(field: string) {
  return z
    .string({ required_error: `${field} is required` })
    .min(1, `${field} is required`)
    .refine(isValidDateInput, `${field} must be a valid date (YYYY-MM-DD) or an ISO date-time with a timezone.`);
}

// Optional date: absent, or '' (the form's way of saying "clear it"), or a valid date.
export function optionalDateInputSchema(field: string) {
  return z.union([z.literal(''), dateInputSchema(field)]).optional();
}
