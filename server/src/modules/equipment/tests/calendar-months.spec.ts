import { addCalendarMonths } from '@pharmaqms/shared';

describe('EQP-4 EQP-8 EQP-9 due dates in calendar months', () => {
  it('EQP-4 / EQP-8 / EQP-9: a frequency in months keeps the day of the month — 12 months after 15 Jan 2026 is 15 Jan 2027, not 5 days earlier', () => {
    expect(addCalendarMonths(new Date('2026-01-15T00:00:00.000Z'), 12).toISOString()).toBe('2027-01-15T00:00:00.000Z');
    expect(addCalendarMonths(new Date('2026-11-30T09:45:00.000Z'), 3).toISOString()).toBe('2027-02-28T09:45:00.000Z');
  });

  it("EQP-4 / EQP-8 / EQP-9: a day that a shorter month lacks becomes that month's last day (leap and common years)", () => {
    expect(addCalendarMonths(new Date('2026-01-31T00:00:00.000Z'), 1).toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(addCalendarMonths(new Date('2028-01-31T00:00:00.000Z'), 1).toISOString()).toBe('2028-02-29T00:00:00.000Z');
    expect(addCalendarMonths(new Date('2026-03-31T00:00:00.000Z'), 1).toISOString()).toBe('2026-04-30T00:00:00.000Z');
  });
});
