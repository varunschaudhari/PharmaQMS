import { createTrainingSessionRequestSchema, isValidDateInput, updateEquipmentRequestSchema } from '@pharmaqms/shared';
import { isRecordIdParam } from '../guards/object-id-params.guard';
import { contentDisposition } from '../http/content-disposition';
import { decodeMultipartFileName } from '../pipes/utf8-file-names.pipe';

// Iron Rule 7 (validation at the edge) and SPEC.md §5.4 (ALCOA+ original/accurate records).
describe('PLT-1 edge hardening: dates, ids, uploaded file names', () => {
  it('Iron Rule 7: only real calendar dates or offset-qualified ISO date-times are accepted', () => {
    expect(isValidDateInput('2026-08-05')).toBe(true);
    expect(isValidDateInput('2028-02-29')).toBe(true); // leap year
    expect(isValidDateInput('2026-08-05T04:30:00.000Z')).toBe(true);
    expect(isValidDateInput('2026-08-05T10:00:00+05:30')).toBe(true);

    expect(isValidDateInput('2026-02-30')).toBe(false); // would silently roll to 2 March
    expect(isValidDateInput('2026-02-29')).toBe(false);
    expect(isValidDateInput('2026-13-01')).toBe(false);
    expect(isValidDateInput('2026-08-05T10:00')).toBe(false); // instant with no timezone is ambiguous
    expect(isValidDateInput('05/08/2026')).toBe(false);
    expect(isValidDateInput('next tuesday')).toBe(false);
    expect(isValidDateInput('')).toBe(false);
  });

  it('TRN-8 / Iron Rule 7: an invalid session time is a validation error, not a server error', () => {
    const result = createTrainingSessionRequestSchema.safeParse({ title: 'GMP', trainerName: 'Q', scheduledAt: 'not-a-date' });
    expect(result.success).toBe(false);
  });

  it('EQP-1: an empty optional date means "clear it"; garbage is rejected', () => {
    expect(updateEquipmentRequestSchema.safeParse({ installDate: '', reason: 'Unknown install date.' }).success).toBe(true);
    expect(updateEquipmentRequestSchema.safeParse({ installDate: 'garbage', reason: 'x' }).success).toBe(false);
  });

  it('SPEC §5.4: a multipart file name delivered as Latin-1 bytes is restored to its real UTF-8 spelling', () => {
    const hindi = 'प्रमाणपत्र.pdf';
    const asMulterGivesIt = Buffer.from(hindi, 'utf8').toString('latin1');
    expect(asMulterGivesIt).not.toBe(hindi);
    expect(decodeMultipartFileName(asMulterGivesIt)).toBe(hindi);

    expect(decodeMultipartFileName('report-v2.pdf')).toBe('report-v2.pdf'); // ASCII untouched
    expect(decodeMultipartFileName(hindi)).toBe(hindi); // already decoded: idempotent
    expect(decodeMultipartFileName('caf\xe9.pdf')).toBe('caf\xe9.pdf'); // genuine Latin-1, not UTF-8 bytes: kept
  });

  it('SPEC §5.4: downloads carry any file name safely (ASCII fallback + exact UTF-8 name)', () => {
    expect(contentDisposition('inline', 'प्रमाणपत्र.pdf')).toBe(
      "inline; filename=\"__________.pdf\"; filename*=UTF-8''%E0%A4%AA%E0%A5%8D%E0%A4%B0%E0%A4%AE%E0%A4%BE%E0%A4%A3%E0%A4%AA%E0%A4%A4%E0%A5%8D%E0%A4%B0.pdf",
    );
    expect(contentDisposition('attachment', 'Résumé "final".pdf')).toBe(
      "attachment; filename=\"Resume _final_.pdf\"; filename*=UTF-8''R%C3%A9sum%C3%A9%20%22final%22.pdf",
    );
    expect(contentDisposition('attachment', 'a\r\nb.pdf')).not.toMatch(/[\r\n]/);
  });

  it('Iron Rule 7: record-id route params are checked; free-form ones (entityId, code, entityType) are not', () => {
    expect(['id', 'versionId', 'userId', 'certificateId'].every(isRecordIdParam)).toBe(true);
    expect(['entityId', 'code', 'entityType'].some(isRecordIdParam)).toBe(false);
  });
});
