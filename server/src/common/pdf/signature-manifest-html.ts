import { SIGNATURE_MEANING_LABELS, formatDateTimeInZone, type SignatureData } from '@pharmaqms/shared';

// PLT-3 (SPEC.md §5.2): "Signed records display the signature manifest (name, meaning, timestamp)
// on screen and on ALL printed/PDF output." One rendering for every server-generated PDF, so the
// manifest can't look (or be missing) differently from one report to the next. Times are in the
// tenant's timezone (Iron Rule 6); the leading characters of the SHA-256 snapshot hash let an
// auditor tie the printed line back to the stored signature record.

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function signatureLine(signature: SignatureData, timeZone: string): string {
  return `${SIGNATURE_MEANING_LABELS[signature.meaning]} — ${signature.userFullName}, ${formatDateTimeInZone(signature.signedAt, timeZone)}`;
}

export function signatureManifestTableHtml(signatures: SignatureData[], timeZone: string, emptyLabel = 'No e-signatures recorded.'): string {
  const ordered = [...signatures].sort((a, b) => a.signedAt.localeCompare(b.signedAt));
  const rows = ordered
    .map(
      (signature) => `<tr>
        <td>${escapeHtml(signature.userFullName)}</td>
        <td>${escapeHtml(SIGNATURE_MEANING_LABELS[signature.meaning])}</td>
        <td style="white-space:nowrap">${formatDateTimeInZone(signature.signedAt, timeZone)}</td>
        <td>${escapeHtml(signature.reason ?? '—')}</td>
        <td style="font-family:monospace">${escapeHtml(signature.snapshotHash.slice(0, 12))}…</td>
      </tr>`,
    )
    .join('');
  return `<table class="manifest">
      <thead><tr><th>Signed by</th><th>Meaning</th><th>Signed at (${escapeHtml(timeZone)})</th><th>Reason / comment</th><th>Record hash (SHA-256)</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="5">${escapeHtml(emptyLabel)}</td></tr>`}</tbody>
    </table>`;
}

// A standalone A4 page (used as the final page of a stamped controlled copy).
export function signatureManifestPageHtml(title: string, subtitle: string, signatures: SignatureData[], timeZone: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      * { margin: 0; box-sizing: border-box; } body { font-family: Arial, sans-serif; padding: 20mm 14mm; font-size: 9pt; color: #0f172a; }
      h1 { font-size: 13pt; } .meta { color: #475569; margin: 2mm 0 6mm; }
      table { width: 100%; border-collapse: collapse; }
      th, td { text-align: left; vertical-align: top; padding: 1.8mm 2.5mm; border-bottom: 0.2mm solid #cbd5e1; }
      th { background: #f1f5f9; }
      @page { size: A4; margin: 0; }
    </style></head><body>
      <h1>${escapeHtml(title)}</h1>
      <p class="meta">${escapeHtml(subtitle)}</p>
      ${signatureManifestTableHtml(signatures, timeZone)}
    </body></html>`;
}
