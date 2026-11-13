import { NotificationEvent } from '@pharmaqms/shared';
import { dueEvent } from '../quality-due.util';
import { assertValidUpload, calendarDatePlusDays, escapeRegex, isPastDue } from '../quality-support';

describe('DEV-3 DEV-7 CAPA-5 quality date helpers', () => {
  it('DEV-3: the default due date counts from "today" in the tenant timezone and is stored as UTC midnight', () => {
    // 20:00 UTC on 10 Nov is already 11 Nov in Asia/Kolkata (UTC+5:30).
    const now = new Date('2026-11-10T20:00:00.000Z');
    expect(calendarDatePlusDays(now, 'Asia/Kolkata', 30).toISOString()).toBe('2026-12-11T00:00:00.000Z');
    expect(calendarDatePlusDays(now, 'UTC', 30).toISOString()).toBe('2026-12-10T00:00:00.000Z');
  });

  it('DEV-7: a calendar due date is overdue only once that whole day has passed', () => {
    const due = new Date('2026-11-10T00:00:00.000Z');
    expect(isPastDue(due, new Date('2026-11-10T23:59:59.000Z'))).toBe(false);
    expect(isPastDue(due, new Date('2026-11-11T00:00:00.000Z'))).toBe(true);
    expect(isPastDue(null, new Date())).toBe(false);
  });

  it('DEV-7 / CAPA-5: due soon is the last three days; overdue after the due day', () => {
    const due = new Date('2026-11-20T00:00:00.000Z');
    expect(dueEvent(due, new Date('2026-11-10T00:00:00.000Z'))).toBeNull();
    expect(dueEvent(due, new Date('2026-11-17T00:00:00.000Z'))).toBe(NotificationEvent.DUE_SOON);
    expect(dueEvent(due, new Date('2026-11-21T00:00:00.000Z'))).toBe(NotificationEvent.OVERDUE);
    expect(dueEvent(null, new Date())).toBeNull();
  });

  it('DEV-4 / CAPA-2: uploads must be a PDF, image or Office file under 20 MB', () => {
    const file = { originalname: 'x.pdf', mimetype: 'application/pdf', size: 10, buffer: Buffer.from('x') };
    expect(assertValidUpload(file)).toBe(file);
    expect(() => assertValidUpload(undefined)).toThrow('A file is required.');
    expect(() => assertValidUpload({ ...file, mimetype: 'application/x-msdownload' })).toThrow();
    expect(() => assertValidUpload({ ...file, size: 21 * 1024 * 1024 })).toThrow();
  });

  it('DEV-9: register search text is matched literally, not as a regular expression', () => {
    expect(escapeRegex('B-104 (re-test)*')).toBe('B-104 \\(re-test\\)\\*');
  });
});
