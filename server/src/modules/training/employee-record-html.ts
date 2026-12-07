import {
  DEFAULT_TENANT_TIMEZONE,
  formatDateInZone,
  formatDateTimeInZone,
  type SignatureData,
  type TrainingAssignmentData,
} from '@pharmaqms/shared';
import { signatureLine } from '../../common/pdf/signature-manifest-html';

// TRN-7: a minimal projection — the PDF only needs title/provider/date, never the certificate
// file itself (that stays a separate authenticated download, same as EQP-8's protocol/report).
export interface EmployeeRecordExternalTrainingRow {
  title: string;
  trainingProvider: string;
  trainingDate: string;
}

// TRN-4: per-employee training record — puppeteer HTML->PDF (PdfRenderService), same rendering
// seam as DOC-4's controlled-copy cover sheet. "The first thing auditors ask for" (SPEC §7.2) —
// every assignment ever created for this person, completed or not, with signature timestamps,
// plus (TRN-7) every classroom/external training event manually recorded for them.
function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function completedCell(assignment: TrainingAssignmentData, signature: SignatureData | undefined, timeZone: string): string {
  if (!assignment.completedAt) return '—';
  if (!signature) return formatDateInZone(assignment.completedAt, timeZone);
  return `<div style="font-size:8pt">${escapeHtml(signatureLine(signature, timeZone))}</div>`;
}

export function employeeRecordHtml(
  userFullName: string,
  assignments: TrainingAssignmentData[],
  externalRecords: EmployeeRecordExternalTrainingRow[] = [],
  // Iron Rule 6: every date below is shown in the tenant's timezone.
  timeZone: string = DEFAULT_TENANT_TIMEZONE,
  // PLT-3 / SPEC.md §5.2 + TRN-4 "all completed trainings WITH SIGNATURES": the read-and-understood
  // e-signature (meaning, signer, timestamp) printed against each completed assignment.
  signatures: SignatureData[] = [],
): string {
  const signatureByAssignment = new Map(signatures.map((signature) => [signature.entityId, signature]));
  const rows = assignments
    .map((a) => {
      // TRN-6: "Retraining required" is derived (an assessment attempt exists, but hasn't passed
      // yet), the same "derive, don't store" precedent as isOverdue below.
      const statusLabel =
        a.status === 'completed'
          ? 'Completed'
          : a.status === 'not_required'
            ? // TRN-1/TRN-3/TRN-5: closed by the system, with the reason on the record.
              `No longer required${a.closedReason ? ` — ${escapeHtml(a.closedReason)}` : ''}`
            : a.assessment && a.assessment.attemptCount > 0 && !a.assessment.passed
            ? 'Retraining required'
            : a.isOverdue
              ? 'Overdue'
              : 'Pending';
      const statusColor = a.status === 'completed' ? '#059669' : a.status === 'pending' && a.isOverdue ? '#dc2626' : '#64748b';
      const assessmentCell = a.assessment
        ? `${a.assessment.attemptCount} attempt(s)${a.assessment.bestScorePercentage !== null ? `, best ${a.assessment.bestScorePercentage}%` : ''}`
        : '—';
      return `<tr>
        <td>${escapeHtml(a.docNumber)}</td>
        <td>${escapeHtml(a.documentTitle)}</td>
        <td>v${escapeHtml(a.versionLabel)}</td>
        <td style="color:${statusColor};font-weight:600">${statusLabel}</td>
        <td>${formatDateInZone(a.assignedAt, timeZone)}</td>
        <td>${completedCell(a, signatureByAssignment.get(a.id), timeZone)}</td>
        <td>${assessmentCell}</td>
      </tr>`;
    })
    .join('');

  const externalRows = externalRecords
    .map(
      (r) => `<tr>
        <td>${escapeHtml(r.title)}</td>
        <td>${escapeHtml(r.trainingProvider)}</td>
        <td>${formatDateInZone(r.trainingDate, timeZone)}</td>
      </tr>`,
    )
    .join('');

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      * { margin: 0; box-sizing: border-box; } body { font-family: Arial, sans-serif; padding: 15mm; font-size: 10pt; }
      h1 { font-size: 14pt; } .meta { color: #475569; margin-top: 2mm; }
      table { width: 100%; border-collapse: collapse; margin-top: 8mm; }
      th, td { text-align: left; padding: 2mm 3mm; border-bottom: 0.2mm solid #cbd5e1; }
      th { background: #f1f5f9; }
      /* Reserves space for the shared letterhead header/footer (pdf-letterhead.ts) — Chromium's
         print engine honors this CSS margin over Puppeteer's own JS-level margin option. */
      @page { size: A4; margin: 18mm 0 12mm 0; }
    </style></head><body>
      <h1>Training Record — ${escapeHtml(userFullName)}</h1>
      <p class="meta">Generated ${formatDateTimeInZone(new Date(), timeZone)} (${escapeHtml(timeZone)}) — TRN-4 per-employee training record (SPEC.md §7.2)</p>
      <table>
        <thead><tr><th>Document</th><th>Title</th><th>Version</th><th>Status</th><th>Assigned</th><th>Completed / e-signature</th><th>Assessment</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="7">No training assigned.</td></tr>'}</tbody>
      </table>

      <h1 style="margin-top:8mm">Classroom / External Training</h1>
      <table>
        <thead><tr><th>Title</th><th>Provider</th><th>Date</th></tr></thead>
        <tbody>${externalRows || '<tr><td colspan="3">No classroom/external training recorded.</td></tr>'}</tbody>
      </table>
    </body></html>`;
}
