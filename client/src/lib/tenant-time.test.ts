import { afterEach, describe, expect, it } from 'vitest';
import { signFakeAccessTokenForTest } from './jwt.test-helpers';
import { formatDate, formatDateTime, getTenantTimeZone, plantLocalInputToUtcIso } from './tenant-time';

// SPEC.md §5.4 / Iron Rule 6: screens show plant-local time from the tenant's PLT-8 timezone.
describe('PLT-8 client tenant-time formatting (SPEC §5.4)', () => {
  afterEach(() => localStorage.clear());

  it('PLT-8: formats instants in the tenant timezone carried by the access token', () => {
    localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ tz: 'Asia/Kolkata' }));
    expect(getTenantTimeZone()).toBe('Asia/Kolkata');
    expect(formatDateTime('2026-08-05T10:00:00.000Z')).toBe('2026-08-05 15:30');
    expect(formatDate('2026-07-31T19:30:00.000Z')).toBe('2026-08-01');

    localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ tz: 'Europe/London' }));
    expect(formatDateTime('2026-08-05T10:00:00.000Z')).toBe('2026-08-05 11:00');
  });

  it('PLT-8: falls back to Asia/Kolkata when there is no token or the token predates the tz claim', () => {
    expect(getTenantTimeZone()).toBe('Asia/Kolkata');
    localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest());
    expect(formatDateTime('2026-08-05T10:00:00.000Z')).toBe('2026-08-05 15:30');
  });

  it('PLT-8: calendar dates are shown as entered and empty values use the fallback', () => {
    localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ tz: 'America/New_York' }));
    expect(formatDate('2026-08-05T00:00:00.000Z')).toBe('2026-08-05');
    expect(formatDate(null)).toBe('—');
    expect(formatDate(undefined, '')).toBe('');
  });

  it('PLT-8: a datetime-local value is read as plant time, independent of the browser timezone', () => {
    localStorage.setItem('pharmaqms.accessToken', signFakeAccessTokenForTest({ tz: 'Asia/Kolkata' }));
    expect(plantLocalInputToUtcIso('2026-08-05T10:00')).toBe('2026-08-05T04:30:00.000Z');
  });
});
