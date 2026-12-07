// SPEC.md §5.4 / CLAUDE.md Iron Rule 6: everything is stored in UTC and formatted to the tenant's
// timezone (PLT-8 tenant setting, default Asia/Kolkata) at the presentation layer only — screens,
// PDFs, exports. One implementation shared by the server (PDF/HTML/CSV) and the client, so the same
// instant can never render as two different local times in two places.

export const DEFAULT_TENANT_TIMEZONE = 'Asia/Kolkata';

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone });
    return true;
  } catch {
    return false;
  }
}

type DateInput = string | Date | null | undefined;

interface WallClock {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatterCache.set(timeZone, formatter);
  }
  return formatter;
}

function toDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function wallClock(date: Date, timeZone: string): WallClock {
  const parts: Record<string, string> = {};
  for (const part of formatterFor(timeZone).formatToParts(date)) {
    parts[part.type] = part.value;
  }
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    // Some ICU builds render midnight as "24" even with hourCycle h23.
    hour: parts.hour === '24' ? '00' : parts.hour,
    minute: parts.minute,
    second: parts.second,
  };
}

// A user-entered calendar date (an <input type="date"> value such as "2026-08-05") is stored as
// UTC midnight. It names a day, not an instant, so it must never be shifted into another zone.
export function isCalendarDate(date: Date): boolean {
  return (
    date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0
  );
}

// "YYYY-MM-DD HH:mm" in the tenant's timezone, for instants (createdAt, occurredAt, signedAt…).
export function formatDateTimeInZone(value: DateInput, timeZone: string = DEFAULT_TENANT_TIMEZONE, fallback = '—'): string {
  const date = toDate(value);
  if (!date) return fallback;
  const c = wallClock(date, timeZone);
  return `${c.year}-${c.month}-${c.day} ${c.hour}:${c.minute}`;
}

// "YYYY-MM-DD". Calendar dates (exactly UTC midnight) are shown as the day that was entered;
// any other value is an instant and is shown as its date in the tenant's timezone — e.g. a version
// that became Effective at 01:00 IST on 1 Aug is "2026-08-01", not UTC's "2026-07-31".
export function formatDateInZone(value: DateInput, timeZone: string = DEFAULT_TENANT_TIMEZONE, fallback = '—'): string {
  const date = toDate(value);
  if (!date) return fallback;
  if (isCalendarDate(date)) return date.toISOString().slice(0, 10);
  const c = wallClock(date, timeZone);
  return `${c.year}-${c.month}-${c.day}`;
}

// The UTC offset of `timeZone` at `date`, in minutes (e.g. +330 for Asia/Kolkata).
export function timeZoneOffsetMinutes(date: Date, timeZone: string): number {
  const c = wallClock(date, timeZone);
  const asUtc = Date.UTC(Number(c.year), Number(c.month) - 1, Number(c.day), Number(c.hour), Number(c.minute), Number(c.second));
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60_000);
}

// Converts a wall-clock time typed in the TENANT's timezone (an <input type="datetime-local">
// value, "YYYY-MM-DDTHH:mm") into a UTC ISO instant — independent of the browser's own timezone,
// so a QA user travelling abroad still schedules "10:00 at the plant".
export function zonedWallTimeToUtcIso(localValue: string, timeZone: string = DEFAULT_TENANT_TIMEZONE): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(localValue);
  if (!match) {
    throw new Error(`Invalid local date-time: ${localValue}`);
  }
  const [, y, mo, d, h, mi, s] = match;
  const naiveUtc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? '0'));
  // Two passes so a DST boundary between the guess and the answer is resolved correctly.
  let offset = timeZoneOffsetMinutes(new Date(naiveUtc), timeZone);
  let instant = naiveUtc - offset * 60_000;
  const correctedOffset = timeZoneOffsetMinutes(new Date(instant), timeZone);
  if (correctedOffset !== offset) {
    offset = correctedOffset;
    instant = naiveUtc - offset * 60_000;
  }
  return new Date(instant).toISOString();
}

// The inverse, for pre-filling a datetime-local input: UTC instant -> "YYYY-MM-DDTHH:mm" in zone.
export function utcToZonedWallTime(value: DateInput, timeZone: string = DEFAULT_TENANT_TIMEZONE): string {
  const date = toDate(value);
  if (!date) return '';
  const c = wallClock(date, timeZone);
  return `${c.year}-${c.month}-${c.day}T${c.hour}:${c.minute}`;
}

// EQP-4 / EQP-8 / EQP-9: a frequency in months is calendar months — the same day of the month, not
// 30-day blocks (12 x 30 days falls due 5 days early every year). Works in UTC on the stored value
// and clamps to the last day of a shorter month (31 Jan + 1 month = 28 or 29 Feb).
export function addCalendarMonths(date: Date, months: number): Date {
  const day = date.getUTCDate();
  const result = new Date(date.getTime());
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDayOfMonth = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDayOfMonth));
  return result;
}
