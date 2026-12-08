import {
  DEFAULT_TENANT_TIMEZONE,
  formatDateInZone,
  formatDateTimeInZone,
  isValidTimeZone,
  updateTenantSettingsRequestSchema,
  utcToZonedWallTime,
  zonedWallTimeToUtcIso,
} from '@pharmaqms/shared';
import type { TenantDocument } from '../schemas/tenant.schema';
import { resolveSessionPolicy, resolveTenantTimezone } from '../tenant-settings.util';

// SPEC.md §5.4 / Iron Rule 6: stored UTC, displayed in the tenant timezone (PLT-8 setting).
describe('PLT-8 tenant timezone formatting (SPEC §5.4, Iron Rule 6)', () => {
  it('PLT-8: an instant is shown as plant-local date-time (IST by default)', () => {
    expect(formatDateTimeInZone('2026-07-31T20:30:00.000Z')).toBe('2026-08-01 02:00');
    expect(formatDateTimeInZone('2026-07-31T20:30:00.000Z', 'UTC')).toBe('2026-07-31 20:30');
  });

  it('PLT-8: an instant just after local midnight is dated by the tenant day, not the UTC day', () => {
    // Effective at 01:00 IST on 1 Aug — UTC still says 31 Jul.
    expect(formatDateInZone('2026-07-31T19:30:00.000Z', 'Asia/Kolkata')).toBe('2026-08-01');
  });

  it('PLT-8: a user-entered calendar date (UTC midnight) is never shifted, in any zone', () => {
    expect(formatDateInZone('2026-08-05T00:00:00.000Z', 'Asia/Kolkata')).toBe('2026-08-05');
    expect(formatDateInZone('2026-08-05T00:00:00.000Z', 'America/New_York')).toBe('2026-08-05');
  });

  it('PLT-8: missing or invalid values render the fallback instead of "Invalid Date"', () => {
    expect(formatDateInZone(null)).toBe('—');
    expect(formatDateTimeInZone(undefined)).toBe('—');
    expect(formatDateTimeInZone('not-a-date')).toBe('—');
  });

  it('PLT-8: a wall-clock time typed for the plant converts to the right UTC instant regardless of the browser zone', () => {
    expect(zonedWallTimeToUtcIso('2026-08-05T10:00', 'Asia/Kolkata')).toBe('2026-08-05T04:30:00.000Z');
    // DST-observing zone (EDT, UTC-4 in August) — the two-pass offset resolution.
    expect(zonedWallTimeToUtcIso('2026-08-05T10:00', 'America/New_York')).toBe('2026-08-05T14:00:00.000Z');
    expect(utcToZonedWallTime('2026-08-05T04:30:00.000Z', 'Asia/Kolkata')).toBe('2026-08-05T10:00');
    expect(() => zonedWallTimeToUtcIso('05/08/2026 10:00', 'Asia/Kolkata')).toThrow();
  });

  it('PLT-8: tenant settings reject a timezone that is not a real IANA zone', () => {
    expect(isValidTimeZone('Asia/Kolkata')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false);
    expect(updateTenantSettingsRequestSchema.safeParse({ settings: { timezone: 'Mars/Olympus_Mons' } }).success).toBe(false);
    expect(updateTenantSettingsRequestSchema.safeParse({ settings: { timezone: 'Europe/London' }, reason: 'Site moved.' }).success).toBe(true);
  });

  it('PLT-8: the resolved timezone and idle policy fall back to the defaults when no tenant document exists', () => {
    expect(resolveTenantTimezone(null)).toBe(DEFAULT_TENANT_TIMEZONE);
    expect(resolveSessionPolicy(null, false)).toEqual({ remembered: false, idleLogoutMinutes: 15, idleLockMinutes: 5 });

    const tenant = { settings: { timezone: 'Europe/London', idleLogoutMinutes: 30, idleLockMinutesRemembered: 2 } } as unknown as TenantDocument;
    expect(resolveTenantTimezone(tenant)).toBe('Europe/London');
    expect(resolveSessionPolicy(tenant, true)).toEqual({ remembered: true, idleLogoutMinutes: 30, idleLockMinutes: 2 });
  });
});
