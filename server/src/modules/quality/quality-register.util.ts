import {
  CAPA_STATUS_LABELS,
  CHANGE_REQUEST_STATUS_LABELS,
  type ChangeRequestAgeingData,
  type ChangeRequestData,
  DEVIATION_STATUS_LABELS,
  formatDateInZone,
  formatDateTimeInZone,
  type CapaData,
  type CapaMetricsData,
  type DeviationData,
  type DeviationTrendData,
} from '@pharmaqms/shared';

// DEV-9 / CAPA-8: register exports. CSV for spreadsheets; HTML rendered to PDF through the shared
// puppeteer seam (PdfRenderService + letterhead), same as the EQP-11 / PLT-2 exports. Calendar
// dates are UTC midnight and shown as-is; instants are shown in the tenant timezone (Iron Rule 6).

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const raw = String(value);
  return /[",\n\r]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

function toCsv(header: string[], rows: unknown[][]): string {
  return [header.join(','), ...rows.map((row) => row.map(csvCell).join(','))].join('\n');
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const calendarDate = (iso: string | null): string => (iso ? iso.slice(0, 10) : '');
const label = (value: string | null): string => (value ? value.replace(/_/g, ' ') : '');

export function deviationRegisterCsv(items: DeviationData[], departmentNames: Map<string, string>, timeZone: string): string {
  return toCsv(
    [
      'deviationNumber',
      'title',
      'type',
      'status',
      'classification',
      'department',
      'occurredAt',
      'discoveredOn',
      'reportedBy',
      'investigator',
      'dueDate',
      'overdue',
      'rootCauseCategory',
      'productBatchRef',
      'linkedEntities',
      'linkedCapas',
      'closedAt',
    ],
    items.map((item) => [
      item.deviationNumber,
      item.title,
      item.type,
      DEVIATION_STATUS_LABELS[item.status],
      item.classification ?? '',
      item.departmentId ? departmentNames.get(item.departmentId) ?? '' : '',
      formatDateTimeInZone(item.occurredAt, timeZone),
      calendarDate(item.discoveredOn),
      item.reportedByName,
      item.investigatorName ?? '',
      calendarDate(item.dueDate),
      item.isOverdue ? 'yes' : 'no',
      item.rootCauseCategory ?? '',
      item.productBatchRef ?? '',
      item.links.map((link) => link.entityCode).join('; '),
      item.capaLinks.map((link) => link.capaNumber).join('; '),
      item.closedAt ? formatDateTimeInZone(item.closedAt, timeZone) : '',
    ]),
  );
}

export function capaRegisterCsv(items: CapaData[]): string {
  return toCsv(
    [
      'capaNumber',
      'title',
      'source',
      'status',
      'owner',
      'targetDate',
      'overdue',
      'actionsCompleted',
      'actionsTotal',
      'effectivenessCheckDate',
      'effectivenessOutcome',
      'linkedDeviations',
      'closedOn',
    ],
    items.map((item) => [
      item.capaNumber,
      item.title,
      item.source,
      CAPA_STATUS_LABELS[item.status],
      item.ownerName,
      calendarDate(item.targetDate),
      item.isOverdue ? 'yes' : 'no',
      item.actions.filter((action) => action.status === 'completed').length,
      item.actions.length,
      calendarDate(item.effectivenessCheckDate),
      item.effectivenessOutcome ?? '',
      item.deviationNumbers.join('; '),
      calendarDate(item.closedAt),
    ]),
  );
}

const PDF_STYLE = `
  * { margin: 0; box-sizing: border-box; } body { font-family: Arial, sans-serif; padding: 12mm; font-size: 8pt; color: #0f172a; }
  h1 { font-size: 15pt; } h2 { font-size: 11pt; margin: 6mm 0 2mm; border-bottom: 0.3mm solid #94a3b8; padding-bottom: 1mm; }
  .meta { color: #475569; margin: 1mm 0 4mm; }
  .empty { color: #94a3b8; font-style: italic; }
  .stats { display: flex; flex-wrap: wrap; gap: 3mm; margin-bottom: 3mm; }
  .stat { border: 0.2mm solid #cbd5e1; border-radius: 1.5mm; padding: 2mm 3mm; min-width: 30mm; }
  .stat b { display: block; font-size: 12pt; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 3mm; }
  th, td { text-align: left; padding: 1.2mm 2mm; border-bottom: 0.2mm solid #cbd5e1; vertical-align: top; }
  th { background: #f1f5f9; }
  .bad { color: #dc2626; font-weight: 600; }
  @page { size: A4 landscape; margin: 18mm 0 12mm 0; }
`;

function countTable(title: string, counts: Array<[string, number]>): string {
  if (counts.length === 0) return '';
  const rows = counts.map(([key, value]) => `<tr><td>${escapeHtml(label(key))}</td><td>${value}</td></tr>`).join('');
  return `<h2>${escapeHtml(title)}</h2><table><thead><tr><th>Group</th><th>Count</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function document(title: string, subtitle: string, body: string, timeZone: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${PDF_STYLE}</style></head><body>
    <h1>${escapeHtml(title)}</h1>
    <p class="meta">Generated ${formatDateTimeInZone(new Date(), timeZone)} (${escapeHtml(timeZone)}) — ${escapeHtml(subtitle)}.</p>
    ${body}
  </body></html>`;
}

export function deviationRegisterHtml(
  items: DeviationData[],
  trend: DeviationTrendData,
  departmentNames: Map<string, string>,
  filterSummary: string,
  timeZone: string,
): string {
  const rows = items
    .map(
      (item) =>
        `<tr><td>${escapeHtml(item.deviationNumber)}</td><td>${escapeHtml(item.title)}</td>` +
        `<td>${escapeHtml(DEVIATION_STATUS_LABELS[item.status])}</td><td>${escapeHtml(label(item.classification))}</td>` +
        `<td>${escapeHtml(item.departmentId ? departmentNames.get(item.departmentId) ?? '' : '')}</td>` +
        `<td>${formatDateInZone(item.occurredAt, timeZone)}</td>` +
        `<td${item.isOverdue ? ' class="bad"' : ''}>${calendarDate(item.dueDate)}${item.isOverdue ? ' (overdue)' : ''}</td>` +
        `<td>${escapeHtml(label(item.rootCauseCategory))}</td><td>${escapeHtml(item.capaLinks.map((link) => link.capaNumber).join(', '))}</td></tr>`,
    )
    .join('');
  const table = items.length
    ? `<table><thead><tr><th>No.</th><th>Title</th><th>Status</th><th>Class</th><th>Department</th><th>Occurred</th><th>Due</th><th>Root cause</th><th>CAPAs</th></tr></thead><tbody>${rows}</tbody></table>`
    : '<p class="empty">No deviations match these filters.</p>';
  const byDepartment = trend.byDepartment.map(
    ({ departmentId, count }) => [departmentId ? departmentNames.get(departmentId) ?? departmentId : 'No department', count] as [string, number],
  );
  const body = `
    <div class="stats"><div class="stat"><b>${trend.total}</b>deviations</div></div>
    ${countTable('By classification', Object.entries(trend.byClassification))}
    ${countTable('By root-cause category', Object.entries(trend.byRootCauseCategory))}
    ${countTable('By department', byDepartment)}
    ${countTable('By month of occurrence', trend.byMonth.map(({ month, count }) => [month, count] as [string, number]))}
    <h2>Register</h2>${table}`;
  return document('Deviation Register & Trend Report', `DEV-9 (SPEC.md §7.5) — ${filterSummary}`, body, timeZone);
}

export function capaRegisterHtml(items: CapaData[], metrics: CapaMetricsData, filterSummary: string, timeZone: string): string {
  const percent = (value: number | null) => (value === null ? '—' : `${value}%`);
  const rows = items
    .map(
      (item) =>
        `<tr><td>${escapeHtml(item.capaNumber)}</td><td>${escapeHtml(item.title)}</td><td>${escapeHtml(label(item.source))}</td>` +
        `<td>${escapeHtml(CAPA_STATUS_LABELS[item.status])}</td><td>${escapeHtml(item.ownerName)}</td>` +
        `<td${item.isOverdue ? ' class="bad"' : ''}>${calendarDate(item.targetDate)}${item.isOverdue ? ' (overdue)' : ''}</td>` +
        `<td>${item.actions.filter((action) => action.status === 'completed').length}/${item.actions.length}</td>` +
        `<td>${escapeHtml(label(item.effectivenessOutcome))}</td><td>${escapeHtml(item.deviationNumbers.join(', '))}</td></tr>`,
    )
    .join('');
  const table = items.length
    ? `<table><thead><tr><th>No.</th><th>Title</th><th>Source</th><th>Status</th><th>Owner</th><th>Target</th><th>Actions</th><th>Effectiveness</th><th>Deviations</th></tr></thead><tbody>${rows}</tbody></table>`
    : '<p class="empty">No CAPAs match these filters.</p>';
  const body = `
    <div class="stats">
      <div class="stat"><b>${metrics.total}</b>CAPAs</div>
      <div class="stat"><b>${metrics.open}</b>open</div>
      <div class="stat"><b>${metrics.closed}</b>closed</div>
      <div class="stat"><b>${percent(metrics.onTimeClosureRate)}</b>closed on time</div>
      <div class="stat"><b>${percent(metrics.effectivenessRate)}</b>verified effective</div>
    </div>
    ${countTable('Open CAPAs by age (days)', metrics.ageing.map(({ bucket, count }) => [bucket, count] as [string, number]))}
    <h2>Register</h2>${table}`;
  return document('CAPA Register & Metrics', `CAPA-8 (SPEC.md §7.6) — ${filterSummary}`, body, timeZone);
}

// A one-line description of the filters applied, printed on the PDF so a reader knows the scope.
export function describeFilters(query: Record<string, unknown>): string {
  const parts = Object.entries(query)
    .filter(([key, value]) => key !== 'format' && value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}: ${String(value)}`);
  return parts.length ? parts.join(', ') : 'all records';
}

export function changeRegisterCsv(items: ChangeRequestData[], timeZone: string): string {
  return toCsv(
    ['changeNumber', 'title', 'changeType', 'duration', 'status', 'risk', 'initiator', 'raisedOn', 'proposedImplementation', 'approvedOn', 'tasksCompleted', 'tasksTotal', 'linkedRecords', 'documentRevisions', 'closedOn'],
    items.map((item) => [
      item.changeNumber,
      item.title,
      item.changeType,
      item.duration,
      CHANGE_REQUEST_STATUS_LABELS[item.status],
      item.riskClassification ?? '',
      item.initiatorName,
      formatDateInZone(item.createdAt, timeZone),
      calendarDate(item.proposedImplementationDate),
      item.approvedAt ? formatDateInZone(item.approvedAt, timeZone) : '',
      item.tasks.filter((task) => task.status === 'completed').length,
      item.tasks.length,
      item.links.map((link) => link.entityCode).join('; '),
      item.documentRevisions.map((revision) => `${revision.docNumber} v${revision.versionLabel}`).join('; '),
      item.closedAt ? formatDateInZone(item.closedAt, timeZone) : '',
    ]),
  );
}

export function changeRegisterHtml(items: ChangeRequestData[], ageing: ChangeRequestAgeingData, filterSummary: string, timeZone: string, now: Date = new Date()): string {
  const ageDays = (iso: string) => Math.floor((now.getTime() - new Date(iso).getTime()) / (24 * 60 * 60 * 1000));
  const rows = items
    .map(
      (item) =>
        `<tr><td>${escapeHtml(item.changeNumber)}</td><td>${escapeHtml(item.title)}</td><td>${escapeHtml(label(item.changeType))}</td>` +
        `<td>${escapeHtml(CHANGE_REQUEST_STATUS_LABELS[item.status])}</td><td>${escapeHtml(label(item.riskClassification))}</td>` +
        `<td>${escapeHtml(item.initiatorName)}</td><td>${formatDateInZone(item.createdAt, timeZone)}</td>` +
        `<td>${item.closedAt ? '—' : ageDays(item.createdAt)}</td>` +
        `<td>${item.tasks.filter((task) => task.status === 'completed').length}/${item.tasks.length}</td></tr>`,
    )
    .join('');
  const table = items.length
    ? `<table><thead><tr><th>No.</th><th>Title</th><th>Type</th><th>Status</th><th>Risk</th><th>Initiator</th><th>Raised</th><th>Age (days)</th><th>Tasks</th></tr></thead><tbody>${rows}</tbody></table>`
    : '<p class="empty">No change requests match these filters.</p>';
  const body = `
    <div class="stats">
      <div class="stat"><b>${ageing.total}</b>change requests</div>
      <div class="stat"><b>${ageing.open}</b>open</div>
      <div class="stat"><b>${ageing.closed}</b>closed</div>
    </div>
    ${countTable('Open requests by age (days)', ageing.ageing.map(({ bucket, count }) => [bucket, count] as [string, number]))}
    ${countTable('By status', Object.entries(ageing.byStatus))}
    <h2>Register</h2>${table}`;
  return document('Change Control Register & Ageing Report', `CHG-9 (SPEC.md §7.7) — ${filterSummary}`, body, timeZone);
}
