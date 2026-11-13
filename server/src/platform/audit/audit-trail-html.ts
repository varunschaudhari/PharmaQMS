import { formatDateTimeInZone, type AuditEventData, type AuditFieldChange } from '@pharmaqms/shared';

// PLT-2 (SPEC.md §5.1): the audit trail as an inspection-ready PDF — who, what (field-level
// old → new), when (tenant-local, timezone labelled — Iron Rule 6), why. Rendered through the same
// puppeteer seam and letterhead as the other report PDFs.
function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '∅';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function changesCell(changes: AuditFieldChange[]): string {
  if (changes.length === 0) return '—';
  return changes
    .map(
      (change) =>
        `<div><b>${escapeHtml(change.field)}</b>: <span class="old">${escapeHtml(displayValue(change.oldValue))}</span> → ` +
        `<span class="new">${escapeHtml(displayValue(change.newValue))}</span></div>`,
    )
    .join('');
}

export interface AuditTrailPdfInput {
  title: string;
  subtitle: string;
  events: AuditEventData[];
  timeZone: string;
}

export function auditTrailHtml({ title, subtitle, events, timeZone }: AuditTrailPdfInput): string {
  const rows = events
    .map(
      (event) => `<tr>
        <td class="nowrap">${formatDateTimeInZone(event.occurredAt, timeZone)}</td>
        <td>${escapeHtml(event.actorName ?? 'System')}</td>
        <td>${escapeHtml(event.action.replace(/_/g, ' '))}</td>
        <td class="mono">${escapeHtml(event.entityType)}<br/>${escapeHtml(event.entityId)}</td>
        <td>${changesCell(event.changes)}</td>
        <td>${escapeHtml(event.reason ?? '—')}</td>
      </tr>`,
    )
    .join('');

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      * { margin: 0; box-sizing: border-box; } body { font-family: Arial, sans-serif; padding: 12mm; font-size: 8pt; color: #0f172a; }
      h1 { font-size: 14pt; } .meta { color: #475569; margin: 1mm 0 4mm; }
      table { width: 100%; border-collapse: collapse; }
      th, td { text-align: left; vertical-align: top; padding: 1.5mm 2mm; border-bottom: 0.2mm solid #cbd5e1; word-break: break-word; }
      th { background: #f1f5f9; }
      .nowrap { white-space: nowrap; } .mono { font-family: monospace; font-size: 7pt; color: #475569; }
      .old { color: #b91c1c; } .new { color: #047857; }
      /* Reserves space for the shared letterhead header/footer (pdf-letterhead.ts). */
      @page { size: A4 landscape; margin: 18mm 0 12mm 0; }
    </style></head><body>
      <h1>${escapeHtml(title)}</h1>
      <p class="meta">${escapeHtml(subtitle)} — ${events.length} event(s). Generated ${formatDateTimeInZone(new Date(), timeZone)}.
        All times are ${escapeHtml(timeZone)} (stored as server UTC). PLT-2 audit trail (SPEC.md §5.1) — append-only source.</p>
      <table>
        <thead><tr><th>When (${escapeHtml(timeZone)})</th><th>Who</th><th>Action</th><th>Record</th><th>Changes (old → new)</th><th>Reason</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="6">No audit events recorded.</td></tr>'}</tbody>
      </table>
    </body></html>`;
}
