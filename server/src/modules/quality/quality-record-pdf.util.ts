import {
  CAPA_STATUS_LABELS,
  CHANGE_REQUEST_STATUS_LABELS,
  DEVIATION_STATUS_LABELS,
  formatDateTimeInZone,
  type CapaData,
  type ChangeRequestData,
  type DeviationData,
  type SignatureData,
} from '@pharmaqms/shared';
import { signatureManifestTableHtml } from '../../common/pdf/signature-manifest-html';

// DEV / CAPA / CHG (SPEC.md §7.5–7.7: "e-signatures with a signature manifest on PDFs"; §5.2: the
// manifest appears on ALL printed/PDF output of signed records). One printable record per
// deviation, CAPA and change request: the full record as it stands, then its signature manifest.
// Rendered to PDF through the shared puppeteer seam with the report letterhead. Calendar dates
// (stored as UTC midnight) print as entered; instants print in the tenant's timezone (Iron Rule 6).

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const text = (value: string | null | undefined): string => (value ? escapeHtml(value) : '—');
const words = (value: string | null | undefined): string => (value ? escapeHtml(value.replace(/_/g, ' ')) : '—');
const calendarDate = (iso: string | null): string => (iso ? iso.slice(0, 10) : '—');
const instant = (iso: string | null, timeZone: string): string => (iso ? formatDateTimeInZone(iso, timeZone) : '—');
const block = (value: string | null | undefined): string => (value ? `<div class="block">${escapeHtml(value)}</div>` : '<div class="block">—</div>');

function fields(entries: Array<[string, string]>): string {
  return `<table class="fields"><tbody>${entries.map(([label, value]) => `<tr><th>${escapeHtml(label)}</th><td>${value}</td></tr>`).join('')}</tbody></table>`;
}

function table(headers: string[], rows: string[][], emptyLabel: string): string {
  if (rows.length === 0) return `<p class="empty">${escapeHtml(emptyLabel)}</p>`;
  return `<table><thead><tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;
}

// A heading is kept with the content that follows it by the `break-after: avoid` rule above.
const section = (title: string, body: string): string => `<section><h2>${escapeHtml(title)}</h2>${body}</section>`;

function page(title: string, subtitle: string, timeZone: string, body: string, signatures: SignatureData[]): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      * { margin: 0; box-sizing: border-box; } body { font-family: Arial, sans-serif; padding: 12mm; font-size: 9pt; color: #0f172a; }
      h1 { font-size: 15pt; } h2 { font-size: 11pt; margin: 6mm 0 2mm; border-bottom: 0.3mm solid #94a3b8; padding-bottom: 1mm; }
      h3 { font-size: 9.5pt; margin: 3mm 0 1mm; }
      .meta { color: #475569; margin: 1mm 0 2mm; }
      .empty { color: #94a3b8; font-style: italic; margin-bottom: 2mm; }
      .block { white-space: pre-wrap; margin-bottom: 2mm; }
      table { width: 100%; border-collapse: collapse; margin-bottom: 3mm; }
      th, td { text-align: left; vertical-align: top; padding: 1.5mm 2.5mm; border-bottom: 0.2mm solid #cbd5e1; }
      th { background: #f1f5f9; }
      table.fields th { width: 32%; background: none; color: #475569; font-weight: normal; }
      tr { page-break-inside: avoid; }
      /* Keep a heading with the content that follows it, never stranded at the foot of a page. */
      h2, h3 { break-after: avoid; page-break-after: avoid; }
      /* Reserves space for the shared letterhead header/footer (pdf-letterhead.ts). */
      @page { size: A4; margin: 18mm 0 12mm 0; }
    </style></head><body>
      <h1>${escapeHtml(title)}</h1>
      <p class="meta">${escapeHtml(subtitle)} Generated ${formatDateTimeInZone(new Date(), timeZone)} (${escapeHtml(timeZone)}).</p>
      ${body}
      ${section('E-signature manifest (PLT-3, SPEC §5.2)', signatureManifestTableHtml(signatures, timeZone))}
    </body></html>`;
}

// DEV (SPEC.md §7.5)
export function deviationRecordHtml(deviation: DeviationData, signatures: SignatureData[], departmentName: string | null, timeZone: string): string {
  const report = fields([
    ['Status', escapeHtml(DEVIATION_STATUS_LABELS[deviation.status])],
    ['Type', words(deviation.type)],
    ['Occurred', instant(deviation.occurredAt, timeZone)],
    ['Discovered on', calendarDate(deviation.discoveredOn)],
    ['Department', text(departmentName)],
    ['Product / batch', text(deviation.productBatchRef)],
    ['Reported by', `${escapeHtml(deviation.reportedByName)}, ${instant(deviation.createdAt, timeZone)}`],
    ['Linked records', deviation.links.length ? deviation.links.map((link) => `${escapeHtml(link.entityCode)} — ${escapeHtml(link.entityName)}`).join('<br>') : '—'],
    ['Related document', text(deviation.documentVersionLabel)],
    ['Raised from a failed calibration', deviation.calibrationRecordId ? 'Yes' : 'No'],
  ]);
  const triage = deviation.triagedAt
    ? fields([
        ['Classification', words(deviation.classification)],
        ['Immediate action / containment', text(deviation.immediateAction)],
        ['Initial impact assessment', text(deviation.initialImpactAssessment)],
        ['Investigator', text(deviation.investigatorName)],
        ['Due date', `${calendarDate(deviation.dueDate)}${deviation.isOverdue ? ' (overdue)' : ''}`],
        ['Triaged', instant(deviation.triagedAt, timeZone)],
      ])
    : '<p class="empty">Not triaged yet.</p>';
  const investigation = fields([
    ['Root-cause method', words(deviation.rootCauseMethod)],
    ['Root-cause category', words(deviation.rootCauseCategory)],
  ]);
  const attachments = table(
    ['File', 'Uploaded by', 'Uploaded'],
    deviation.attachments.map((attachment) => [escapeHtml(attachment.fileName), escapeHtml(attachment.uploadedByName), instant(attachment.uploadedAt, timeZone)]),
    'No attachments.',
  );
  const capas = table(
    ['CAPA', 'Title', 'Status', 'Required for closure'],
    deviation.capaLinks.map((link) => [escapeHtml(link.capaNumber), escapeHtml(link.title), escapeHtml(CAPA_STATUS_LABELS[link.status]), link.requiredForClosure ? 'Yes' : 'No']),
    'No CAPAs linked.',
  );
  const addenda = table(
    ['Added', 'By', 'Addendum'],
    deviation.addenda.map((addendum) => [instant(addendum.addedAt, timeZone), escapeHtml(addendum.addedByName), `<div class="block">${escapeHtml(addendum.text)}</div>`]),
    'No addenda.',
  );
  const body = [
    section('Report (DEV-1)', `${report}<h3>What happened</h3>${block(deviation.description)}`),
    section('QA triage (DEV-3)', triage),
    section(
      'Investigation (DEV-4)',
      `${investigation}<h3>Root-cause analysis</h3>${block(deviation.rootCauseAnalysis)}<h3>Product impact assessment</h3>${block(deviation.productImpactAssessment)}<h3>Attachments</h3>${attachments}`,
    ),
    section('CAPAs (DEV-5)', capas),
    section('Closure and addenda (DEV-6)', `${fields([['Closed', instant(deviation.closedAt, timeZone)]])}${addenda}`),
  ].join('');
  return page(`Deviation ${deviation.deviationNumber}: ${deviation.title}`, 'Deviation record (SPEC.md §7.5).', timeZone, body, signatures);
}

// CAPA (SPEC.md §7.6)
export function capaRecordHtml(capa: CapaData, signatures: SignatureData[], departmentName: string | null, related: { predecessor: string | null; followUp: string | null }, timeZone: string): string {
  const plan = fields([
    ['Status', escapeHtml(CAPA_STATUS_LABELS[capa.status])],
    ['Source', words(capa.source)],
    ['Owner', escapeHtml(capa.ownerName)],
    ['Department', text(departmentName)],
    ['Target date', `${calendarDate(capa.targetDate)}${capa.isOverdue ? ' (overdue)' : ''}`],
    ['Linked deviations', capa.deviationNumbers.length ? escapeHtml(capa.deviationNumbers.join(', ')) : '—'],
    ['Follows up (not effective)', text(related.predecessor)],
    ['Follow-up CAPA', text(related.followUp)],
    ['Raised', instant(capa.createdAt, timeZone)],
  ]);
  const actions = table(
    ['Action', 'Type', 'Owner', 'Due', 'Status', 'Completion'],
    capa.actions.map((action) => {
      const details: string[] = [escapeHtml(action.description)];
      if (action.retraining) {
        details.push(
          `Retraining on ${escapeHtml(action.retraining.docNumber)} v${escapeHtml(action.retraining.versionLabel)}${
            action.retraining.requestedAt ? ` — trained ${action.retraining.trained} of ${action.retraining.total}` : ''
          }`,
        );
      }
      if (action.revision) {
        details.push(
          `Revise ${escapeHtml(action.revision.docNumber)}${
            action.revision.versionId ? ` — revision v${escapeHtml(action.revision.versionLabel ?? '')} (${words(action.revision.state)})` : ' — no revision linked'
          }${action.revision.changeNumber ? `, via ${escapeHtml(action.revision.changeNumber)}` : ''}`,
        );
      }
      const completion =
        action.status === 'completed'
          ? `${escapeHtml(action.completedByName ?? '—')}, ${instant(action.completedAt, timeZone)}<br>${text(action.completionNote)}${
              action.evidenceFileName ? `<br>Evidence: ${escapeHtml(action.evidenceFileName)}` : ''
            }`
          : action.evidenceFileName
            ? `Evidence: ${escapeHtml(action.evidenceFileName)}`
            : '—';
      return [details.join('<br>'), `${words(action.type)} (${words(action.kind)})`, escapeHtml(action.ownerName), calendarDate(action.dueDate), words(action.status), completion];
    }),
    'No actions.',
  );
  const effectiveness = fields([
    ['Check date', calendarDate(capa.effectivenessCheckDate)],
    ['Outcome', words(capa.effectivenessOutcome)],
    ['Verified by', capa.effectivenessCheckedByName ? `${escapeHtml(capa.effectivenessCheckedByName)}, ${instant(capa.effectivenessCheckedAt, timeZone)}` : '—'],
    ['Closed', instant(capa.closedAt, timeZone)],
  ]);
  const body = [
    section('Problem and plan (CAPA-1)', `${plan}<h3>Problem statement</h3>${block(capa.problemStatement)}`),
    section('Actions (CAPA-2, CAPA-6, CAPA-7)', actions),
    section(
      'Effectiveness check (CAPA-4)',
      `<h3>Criteria</h3>${block(capa.effectivenessCriteria)}${effectiveness}<h3>Justification</h3>${block(capa.effectivenessJustification)}`,
    ),
  ].join('');
  return page(`CAPA ${capa.capaNumber}: ${capa.title}`, 'CAPA record (SPEC.md §7.6).', timeZone, body, signatures);
}

// CHG (SPEC.md §7.7)
export function changeRequestRecordHtml(change: ChangeRequestData, signatures: SignatureData[], timeZone: string): string {
  const summary = fields([
    ['Status', escapeHtml(CHANGE_REQUEST_STATUS_LABELS[change.status])],
    ['Change type', words(change.changeType)],
    ['Duration', words(change.duration)],
    ['Proposed implementation', calendarDate(change.proposedImplementationDate)],
    ['Initiator', `${escapeHtml(change.initiatorName)}, ${instant(change.createdAt, timeZone)}`],
    ['Risk', change.riskClassification ? `${words(change.riskClassification)} — ${text(change.riskRationale)}` : '—'],
    ['Approved', instant(change.approvedAt, timeZone)],
    ['Last rejection comment', text(change.rejectionComment)],
    ['Closed', instant(change.closedAt, timeZone)],
  ]);
  const links = table(
    ['Type', 'Record', 'Requalification'],
    change.links.map((link) => [
      link.entityType === 'MaterialLot' ? 'Material lot' : escapeHtml(link.entityType),
      `${escapeHtml(link.entityCode)} — ${escapeHtml(link.entityName)}`,
      link.requalificationRequired ? (link.requalifiedOn ? `Required — requalified ${calendarDate(link.requalifiedOn)}` : 'Required — pending') : '—',
    ]),
    'No records linked.',
  );
  const assessments = table(
    ['Function', 'Assessor', 'Impact', 'Notes', 'Signed'],
    change.impactAssessments.map((row) => [
      escapeHtml(row.function),
      text(row.assessorName),
      row.impact === null ? '—' : row.impact ? 'Yes' : 'No',
      row.notes ? `<div class="block">${escapeHtml(row.notes)}</div>` : '—',
      instant(row.assessedAt, timeZone),
    ]),
    'Not assessed yet.',
  );
  const tasks = table(
    ['Task', 'Owner', 'Due', 'Status', 'Completion'],
    change.tasks.map((task) => [
      escapeHtml(task.description),
      escapeHtml(task.ownerName),
      calendarDate(task.dueDate),
      words(task.status),
      task.status === 'completed'
        ? `${escapeHtml(task.completedByName ?? '—')}, ${instant(task.completedAt, timeZone)}<br>${text(task.completionNote)}${task.evidenceFileName ? `<br>Evidence: ${escapeHtml(task.evidenceFileName)}` : ''}`
        : '—',
    ]),
    'No tasks.',
  );
  const revisions = table(
    ['Document', 'Version', 'State', 'Training completed'],
    change.documentRevisions.map((revision) => [
      `${escapeHtml(revision.docNumber)} — ${escapeHtml(revision.title)}`,
      escapeHtml(revision.versionLabel),
      words(revision.state),
      revision.training.assigned ? `${revision.training.completed} of ${revision.training.assigned}` : '—',
    ]),
    'No document version references this change request.',
  );
  const body = [
    section('Change request (CHG-1)', `${summary}<h3>Description</h3>${block(change.description)}<h3>Justification</h3>${block(change.justification)}`),
    section('Affected records (CHG-1, CHG-8)', links),
    section('Impact assessment (CHG-2)', assessments),
    section('Implementation tasks (CHG-4)', tasks),
    section('Document revisions and training (CHG-6, CHG-7)', revisions),
  ].join('');
  return page(`Change request ${change.changeNumber}: ${change.title}`, 'Change control record (SPEC.md §7.7).', timeZone, body, signatures);
}
