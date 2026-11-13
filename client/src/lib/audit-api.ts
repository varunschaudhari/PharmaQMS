import type { AuditEventData, PaginationMeta } from '@pharmaqms/shared';
import { apiClient } from './api-client';

export interface AuditHistoryResponse {
  data: AuditEventData[];
  meta: PaginationMeta;
}

export async function fetchAuditHistory(
  entityType: string,
  entityId: string,
  page = 1,
  limit = 20,
): Promise<AuditHistoryResponse> {
  const response = await apiClient.get(`/audit/${entityType}/${entityId}/history`, {
    params: { page, limit },
  });
  return response.data;
}

function downloadCsvBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

// PLT-2 (SPEC.md §5.1): audit trail "exportable (PDF/CSV) for inspections".
export type AuditExportFormat = 'csv' | 'pdf';

// PLT-2: per-record audit-trail export — same blob-fetch pattern as downloadEquipmentLabel
// (the export is JWT-authenticated, so a plain <a href> can't carry the bearer token).
export async function downloadAuditRecordExport(entityType: string, entityId: string, format: AuditExportFormat = 'csv'): Promise<void> {
  const response = await apiClient.get(`/audit/${entityType}/${entityId}/history/export`, { params: { format }, responseType: 'blob' });
  downloadCsvBlob(response.data as Blob, `${entityType}-${entityId}-history.${format}`);
}

// PLT-2: per-module audit-trail export (every event ever recorded for an entityType, tenant-wide).
export async function downloadAuditModuleExport(entityType: string, format: AuditExportFormat = 'csv'): Promise<void> {
  const response = await apiClient.get(`/audit/${entityType}/export`, { params: { format }, responseType: 'blob' });
  downloadCsvBlob(response.data as Blob, `${entityType}-history.${format}`);
}
