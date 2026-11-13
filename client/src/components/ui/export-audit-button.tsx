import { useState } from 'react';
import { downloadAuditModuleExport, downloadAuditRecordExport, type AuditExportFormat } from '../../lib/audit-api';

export interface ExportAuditButtonProps {
  entityType: string;
  // Omit for a per-module export (every event ever recorded for this entityType, tenant-wide);
  // provide for a per-record export (this one entity's history only).
  entityId?: string;
  // Prefix for the button labels, e.g. "Export audit history" → "Export audit history (CSV)".
  label?: string;
}

// PLT-2 (SPEC.md §5.1): audit-trail export — "exportable (PDF/CSV) for inspections". Reused both
// inside HistoryTab (per-record) and on each business module's list page (per-module), so the
// download logic lives in exactly one place. CSV keeps raw UTC timestamps (machine-readable); the
// PDF shows plant-local times with the timezone labelled.
export function ExportAuditButton({ entityType, entityId, label = 'Export' }: ExportAuditButtonProps) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<AuditExportFormat | null>(null);

  async function handleClick(format: AuditExportFormat): Promise<void> {
    try {
      setError(null);
      setPending(format);
      if (entityId) {
        await downloadAuditRecordExport(entityType, entityId, format);
      } else {
        await downloadAuditModuleExport(entityType, format);
      }
    } catch {
      setError('Failed to export audit history.');
    } finally {
      setPending(null);
    }
  }

  return (
    <span className="inline-flex items-center gap-3">
      {(['csv', 'pdf'] as const).map((format) => (
        <button
          key={format}
          type="button"
          disabled={pending !== null}
          onClick={() => void handleClick(format)}
          className="text-xs text-neutral-600 hover:underline disabled:opacity-50"
        >
          {`${label} (${format.toUpperCase()})`}
        </button>
      ))}
      {error && <span className="text-xs text-danger-600">{error}</span>}
    </span>
  );
}
