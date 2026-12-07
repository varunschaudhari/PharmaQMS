import {
  DEFAULT_TENANT_TIMEZONE,
  formatDateInZone,
  formatDateTimeInZone,
  utcToZonedWallTime,
  zonedWallTimeToUtcIso,
  type AccessTokenPayload,
} from '@pharmaqms/shared';
import { decodeJwt } from './jwt';
import { getAccessToken } from './token-storage';

// Iron Rule 6 / SPEC.md §5.4: every date on screen is the PLANT's local time (the tenant's PLT-8
// timezone, carried in the access token's `tz` claim) — never the browser's own timezone and never
// raw UTC. The formatting itself lives in @pharmaqms/shared so screens and server-generated PDFs
// can't disagree about the same instant.

let cachedToken: string | null = null;
let cachedZone = DEFAULT_TENANT_TIMEZONE;

export function getTenantTimeZone(): string {
  const token = getAccessToken();
  if (token !== cachedToken) {
    cachedToken = token;
    cachedZone = DEFAULT_TENANT_TIMEZONE;
    if (token) {
      try {
        cachedZone = decodeJwt<AccessTokenPayload>(token).tz || DEFAULT_TENANT_TIMEZONE;
      } catch {
        cachedZone = DEFAULT_TENANT_TIMEZONE;
      }
    }
  }
  return cachedZone;
}

type DateInput = string | Date | null | undefined;

// "YYYY-MM-DD" — calendar dates as entered, instants as their plant-local day.
export function formatDate(value: DateInput, fallback = '—'): string {
  return formatDateInZone(value, getTenantTimeZone(), fallback);
}

// "YYYY-MM-DD HH:mm" in plant-local time.
export function formatDateTime(value: DateInput, fallback = '—'): string {
  return formatDateTimeInZone(value, getTenantTimeZone(), fallback);
}

// Today's date AT THE PLANT ("YYYY-MM-DD"), e.g. the earliest effective date a document can take.
export function plantToday(now: Date = new Date()): string {
  return utcToZonedWallTime(now, getTenantTimeZone()).slice(0, 10);
}

// An <input type="datetime-local"> value is a wall-clock time AT THE PLANT, whatever timezone the
// browser happens to be in.
export function plantLocalInputToUtcIso(localValue: string): string {
  return zonedWallTimeToUtcIso(localValue, getTenantTimeZone());
}
