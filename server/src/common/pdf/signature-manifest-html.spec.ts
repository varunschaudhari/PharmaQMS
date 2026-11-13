import { SignatureMeaning, type SignatureData } from '@pharmaqms/shared';
import { signatureLine, signatureManifestPageHtml, signatureManifestTableHtml } from './signature-manifest-html';

function signature(overrides: Partial<SignatureData> = {}): SignatureData {
  return {
    id: 'sig-1',
    tenantId: 'tenant-1',
    userId: 'user-1',
    userFullName: 'Quinn QA',
    meaning: SignatureMeaning.APPROVED_BY,
    entityType: 'DocumentVersion',
    entityId: 'v-1',
    snapshotHash: 'a3f1c9e2b7d4e5f60718293a4b5c6d7e8f9012345678901234567890abcdef12',
    reason: null,
    signedAt: '2026-07-31T20:30:00.000Z',
    ...overrides,
  };
}

describe('PLT-3 signature manifest on PDF output (SPEC §5.2)', () => {
  it('PLT-3: lists signer name, signature meaning, plant-local timestamp and the record-hash prefix', () => {
    const html = signatureManifestTableHtml([signature()], 'Asia/Kolkata');

    expect(html).toContain('Quinn QA');
    expect(html).toContain('Approved by');
    expect(html).toContain('2026-08-01 02:00'); // 20:30 UTC = 02:00 IST next day (Iron Rule 6)
    expect(html).toContain('a3f1c9e2b7d4');
    expect(html).toContain('Signed at (Asia/Kolkata)');
  });

  it('PLT-3: signatures are listed in the order they were applied (review before approval)', () => {
    const html = signatureManifestTableHtml(
      [
        signature({ id: 'b', userFullName: 'Approver', meaning: SignatureMeaning.APPROVED_BY, signedAt: '2026-08-02T05:00:00.000Z' }),
        signature({ id: 'a', userFullName: 'Reviewer', meaning: SignatureMeaning.REVIEWED_BY, signedAt: '2026-08-01T05:00:00.000Z' }),
      ],
      'Asia/Kolkata',
    );
    expect(html.indexOf('Reviewer')).toBeLessThan(html.indexOf('Approver'));
  });

  it('PLT-3: an unsigned record states that explicitly instead of printing an empty table', () => {
    expect(signatureManifestTableHtml([], 'Asia/Kolkata')).toContain('No e-signatures recorded.');
  });

  it('PLT-3: signer-entered text is HTML-escaped', () => {
    const html = signatureManifestPageHtml('Signature manifest', 'SOP-QA-001', [signature({ reason: '<img src=x onerror=alert(1)>' })], 'Asia/Kolkata');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img');
  });

  it('PLT-3: the one-line form used inside report rows carries meaning, signer and time', () => {
    expect(signatureLine(signature({ meaning: SignatureMeaning.TRAINED_READ_AND_UNDERSTOOD }), 'Asia/Kolkata')).toBe(
      'Trained — read and understood — Quinn QA, 2026-08-01 02:00',
    );
  });
});
