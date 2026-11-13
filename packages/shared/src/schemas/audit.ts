import { z } from 'zod';

// PLT-2: pagination query for GET /audit/:entityType/:entityId/history.
export const auditHistoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type AuditHistoryQuery = z.infer<typeof auditHistoryQuerySchema>;

// PLT-2 (SPEC.md §5.1: audit trail "exportable (PDF/CSV) for inspections"). CSV stays the default
// so existing links/consumers are unchanged; CSV keeps raw UTC ISO timestamps (machine-readable),
// the PDF shows tenant-local times with the timezone labelled (Iron Rule 6).
export const auditExportQuerySchema = z.object({
  format: z.enum(['csv', 'pdf']).default('csv'),
});
export type AuditExportQuery = z.infer<typeof auditExportQuerySchema>;
