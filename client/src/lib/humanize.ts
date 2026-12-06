// Display helpers for machine identifiers (audit actions, field names). Presentation only: the
// stored value is never changed, and callers keep the raw identifier available (e.g. as a title)
// so an on-screen label can always be matched to the exported audit trail.

// "status_change" -> "Status change", "nextDueDate" -> "Next due date", "agencyId" -> "Agency ID".
// Text that already contains a space (e.g. a function name like "Quality Assurance") is returned
// as-is.
export function humanizeIdentifier(identifier: string): string {
  if (/\s/.test(identifier)) return identifier;
  const words = identifier
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s_.-]+/)
    .filter(Boolean)
    .map((word) => (word.length > 1 && /^[A-Z0-9]+$/.test(word) ? word : word.toLowerCase()))
    .map((word) => (word === 'id' ? 'ID' : word));
  if (words.length === 0) return identifier;
  return words[0].charAt(0).toUpperCase() + words[0].slice(1) + (words.length > 1 ? ` ${words.slice(1).join(' ')}` : '');
}

// Words that stay upper-case, and values whose readable name is not just their words.
const ENUM_ACRONYMS: Record<string, string> = { qa: 'QA', qc: 'QC', capa: 'CAPA', oos: 'OOS', sop: 'SOP', iq: 'IQ', oq: 'OQ', pq: 'PQ' };
const ENUM_LABEL_OVERRIDES: Record<string, string> = { five_why: '5 Whys' };

// A stored code value (enum) as sentence-case words for display: "unplanned" -> "Unplanned",
// "computerized_system" -> "Computerized system", "management_review" -> "Management review",
// "oos" -> "OOS". Null/empty -> an em dash. Presentation only.
export function formatEnumLabel(value: string | null | undefined): string {
  if (!value) return '—';
  const override = ENUM_LABEL_OVERRIDES[value];
  if (override) return override;
  const words = value.split(/[_\s-]+/).filter(Boolean).map((word) => ENUM_ACRONYMS[word.toLowerCase()] ?? word.toLowerCase());
  if (words.length === 0) return value;
  const [first, ...rest] = words;
  return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(' ');
}

// An audit old/new value as text, or null when there is no value (undefined, null, empty string
// or empty list) so the caller can show that as "empty" rather than "undefined"/"null". Lists are
// comma-separated and objects are shown as JSON instead of "[object Object]".
export function formatAuditValue(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (Array.isArray(value)) {
    const items = value.map((item) => formatAuditValue(item) ?? '—');
    return items.length === 0 ? null : items.join(', ');
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}
