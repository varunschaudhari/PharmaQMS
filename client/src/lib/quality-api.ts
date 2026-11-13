import type {
  AddCapaActionRequest,
  CapaData,
  CapaMetricsData,
  CreateCapaRequest,
  CreateDeviationRequest,
  DeviationData,
  DeviationTrendData,
  EffectivenessOutcome,
  ExtendCapaDueDateRequest,
  PaginationMeta,
  QualityDocumentVersionData,
  QualityLookupsData,
  TriageDeviationRequest,
  UpdateCapaDraftRequest,
  UpdateDeviationInvestigationRequest,
} from '@pharmaqms/shared';
import { apiClient } from './api-client';

// DEV (SPEC.md §7.5) and CAPA (§7.6) — thin wrappers over /quality/*. Request types come from
// packages/shared (CLAUDE.md: never redefined on the client).

export interface DeviationFilters {
  status?: string;
  classification?: string;
  departmentId?: string;
  rootCauseCategory?: string;
  overdue?: boolean;
  search?: string;
  from?: string;
  to?: string;
}

export interface CapaFilters {
  status?: string;
  source?: string;
  overdue?: boolean;
  search?: string;
}

function params(filters: object): Record<string, string> {
  return Object.fromEntries(
    Object.entries(filters)
      .filter(([, value]) => value !== undefined && value !== '' && value !== false)
      .map(([key, value]) => [key, String(value)]),
  );
}

async function download(path: string, query: Record<string, string>, fileName: string): Promise<void> {
  const response = await apiClient.get(path, { params: query, responseType: 'blob' });
  const url = URL.createObjectURL(response.data as Blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

export async function fetchQualityLookups(): Promise<QualityLookupsData> {
  return (await apiClient.get('/quality/lookups')).data.data;
}

// DEV-1 / CHG-1 / CAPA-6: current (Effective) document versions, for people with documents:view.
export async function searchDocumentVersions(search: string): Promise<QualityDocumentVersionData[]> {
  return (await apiClient.get('/quality/lookups/document-versions', { params: search ? { search } : {} })).data.data;
}

// ----------------------------------------------------------------------------------- deviations

export async function fetchDeviations(filters: DeviationFilters, page = 1, limit = 50): Promise<{ data: DeviationData[]; meta: PaginationMeta }> {
  return (await apiClient.get('/quality/deviations', { params: { ...params(filters), page, limit } })).data;
}

export async function fetchAssignedDeviations(): Promise<DeviationData[]> {
  return (await apiClient.get('/quality/deviations/assigned')).data.data;
}

export async function fetchDeviationTrend(filters: DeviationFilters): Promise<DeviationTrendData> {
  return (await apiClient.get('/quality/deviations/trend', { params: params(filters) })).data.data;
}

export async function exportDeviations(filters: DeviationFilters, format: 'csv' | 'pdf'): Promise<void> {
  await download('/quality/deviations/export', { ...params(filters), format }, `deviation-register.${format}`);
}

export async function fetchDeviation(id: string): Promise<DeviationData> {
  return (await apiClient.get(`/quality/deviations/${id}`)).data.data;
}

export async function createDeviation(payload: Partial<CreateDeviationRequest>): Promise<DeviationData> {
  return (await apiClient.post('/quality/deviations', payload)).data.data;
}

export async function logDeviation(id: string): Promise<DeviationData> {
  return (await apiClient.post(`/quality/deviations/${id}/log`)).data.data;
}

export async function cancelDeviation(id: string, reason: string): Promise<DeviationData> {
  return (await apiClient.post(`/quality/deviations/${id}/cancel`, { reason })).data.data;
}

export async function triageDeviation(id: string, payload: TriageDeviationRequest): Promise<DeviationData> {
  return (await apiClient.post(`/quality/deviations/${id}/triage`, payload)).data.data;
}

export async function updateDeviationInvestigation(id: string, payload: UpdateDeviationInvestigationRequest): Promise<DeviationData> {
  return (await apiClient.patch(`/quality/deviations/${id}/investigation`, payload)).data.data;
}

export async function uploadDeviationAttachment(id: string, file: File): Promise<DeviationData> {
  const form = new FormData();
  form.append('file', file);
  return (await apiClient.post(`/quality/deviations/${id}/attachments`, form)).data.data;
}

export async function downloadDeviationAttachment(id: string, attachmentId: string, fileName: string): Promise<void> {
  await download(`/quality/deviations/${id}/attachments/${attachmentId}`, {}, fileName);
}

export async function extendDeviationDueDate(id: string, dueDate: string, reason: string): Promise<DeviationData> {
  return (await apiClient.post(`/quality/deviations/${id}/due-date`, { dueDate, reason })).data.data;
}

export async function linkDeviationCapa(id: string, capaId: string, requiredForClosure: boolean): Promise<DeviationData> {
  return (await apiClient.post(`/quality/deviations/${id}/capas`, { capaId, requiredForClosure })).data.data;
}

export async function submitDeviationForClosure(id: string): Promise<DeviationData> {
  return (await apiClient.post(`/quality/deviations/${id}/submit-closure`)).data.data;
}

export async function addDeviationAddendum(id: string, text: string): Promise<DeviationData> {
  return (await apiClient.post(`/quality/deviations/${id}/addenda`, { text })).data.data;
}

// ----------------------------------------------------------------------------------------- CAPA

export async function fetchCapas(filters: CapaFilters, page = 1, limit = 50): Promise<{ data: CapaData[]; meta: PaginationMeta }> {
  return (await apiClient.get('/quality/capas', { params: { ...params(filters), page, limit } })).data;
}

export async function fetchAssignedCapas(): Promise<CapaData[]> {
  return (await apiClient.get('/quality/capas/assigned')).data.data;
}

export async function fetchCapaMetrics(filters: CapaFilters): Promise<CapaMetricsData> {
  return (await apiClient.get('/quality/capas/metrics', { params: params(filters) })).data.data;
}

export async function exportCapas(filters: CapaFilters, format: 'csv' | 'pdf'): Promise<void> {
  await download('/quality/capas/export', { ...params(filters), format }, `capa-register.${format}`);
}

export async function fetchCapa(id: string): Promise<CapaData> {
  return (await apiClient.get(`/quality/capas/${id}`)).data.data;
}

export async function createCapa(payload: Partial<CreateCapaRequest>): Promise<CapaData> {
  return (await apiClient.post('/quality/capas', payload)).data.data;
}

export async function updateCapaDraft(id: string, payload: UpdateCapaDraftRequest): Promise<CapaData> {
  return (await apiClient.patch(`/quality/capas/${id}`, payload)).data.data;
}

export async function addCapaAction(id: string, payload: AddCapaActionRequest): Promise<CapaData> {
  return (await apiClient.post(`/quality/capas/${id}/actions`, payload)).data.data;
}

export async function removeCapaAction(id: string, actionId: string): Promise<CapaData> {
  return (await apiClient.delete(`/quality/capas/${id}/actions/${actionId}`)).data.data;
}

export async function cancelCapa(id: string, reason: string): Promise<CapaData> {
  return (await apiClient.post(`/quality/capas/${id}/cancel`, { reason })).data.data;
}

export async function submitCapaPlan(id: string): Promise<CapaData> {
  return (await apiClient.post(`/quality/capas/${id}/submit`)).data.data;
}

export async function uploadCapaEvidence(id: string, actionId: string, file: File): Promise<CapaData> {
  const form = new FormData();
  form.append('file', file);
  return (await apiClient.post(`/quality/capas/${id}/actions/${actionId}/evidence`, form)).data.data;
}

export async function downloadCapaEvidence(id: string, actionId: string, fileName: string): Promise<void> {
  await download(`/quality/capas/${id}/actions/${actionId}/evidence`, {}, fileName);
}

export async function completeCapaAction(id: string, actionId: string, signingToken: string, completionNote: string): Promise<CapaData> {
  return (await apiClient.post(`/quality/capas/${id}/actions/${actionId}/complete`, { signingToken, completionNote })).data.data;
}

export async function recordCapaEffectiveness(id: string, signingToken: string, outcome: EffectivenessOutcome, justification: string): Promise<CapaData> {
  return (await apiClient.post(`/quality/capas/${id}/effectiveness`, { signingToken, outcome, justification })).data.data;
}

export async function extendCapaDueDate(id: string, payload: ExtendCapaDueDateRequest): Promise<CapaData> {
  return (await apiClient.post(`/quality/capas/${id}/due-date`, payload)).data.data;
}
