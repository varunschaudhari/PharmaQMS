import type {
  CreateTrainingSessionRequest,
  EmployeeTrainingRecordResponse,
  ExternalTrainingRecordData,
  PaginationMeta,
  TrainingAssignmentAssessmentSummary,
  TrainingAssignmentData,
  TrainingMatrixEntryData,
  TrainingSessionAttendanceData,
  TrainingSessionData,
  TrainingSessionScanViewData,
} from '@pharmaqms/shared';
import { apiClient } from './api-client';

export async function fetchMyTrainingAssignments(): Promise<TrainingAssignmentData[]> {
  const response = await apiClient.get('/training/my-assignments');
  return response.data.data;
}

export async function completeTrainingAssignment(id: string, signingToken: string): Promise<TrainingAssignmentData> {
  const response = await apiClient.post(`/training/assignments/${id}/complete`, { signingToken });
  return response.data.data;
}

// TRN-2: "employee opens assigned document" — the version's file comes from Documents (needs
// documents:view) and is saved for the trainee to read; once it has arrived, Training records
// that it was opened (signing read-and-understood requires that).
export async function openAssignedDocument(
  assignment: Pick<TrainingAssignmentData, 'id' | 'documentId' | 'versionId' | 'docNumber' | 'versionLabel'>,
): Promise<TrainingAssignmentData> {
  const file = await apiClient.get(`/documents/${assignment.documentId}/versions/${assignment.versionId}/file`, { responseType: 'blob' });
  const url = URL.createObjectURL(file.data as Blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileNameFromDisposition(file.headers['content-disposition']) ?? `${assignment.docNumber} v${assignment.versionLabel}`;
  anchor.click();
  URL.revokeObjectURL(url);
  const response = await apiClient.post(`/training/assignments/${assignment.id}/opened`);
  return response.data.data;
}

// RFC 6266: prefer filename*=UTF-8''… (the exact name), else the plain filename="…".
function fileNameFromDisposition(header: unknown): string | null {
  if (typeof header !== 'string') return null;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1]);
    } catch {
      // fall through to the plain name
    }
  }
  return /filename="([^"]+)"/i.exec(header)?.[1] ?? null;
}

export async function fetchTrainingMatrix(): Promise<TrainingMatrixEntryData[]> {
  const response = await apiClient.get('/training/matrix');
  return response.data.data;
}

export async function fetchOverdueTraining(): Promise<TrainingAssignmentData[]> {
  const response = await apiClient.get('/training/overdue');
  return response.data.data;
}

// TRN-4: the record, plus what this viewer may do on it (TRN-6: allow new assessment attempts).
export async function fetchEmployeeTrainingRecord(userId: string): Promise<EmployeeTrainingRecordResponse> {
  const response = await apiClient.get(`/training/employees/${userId}/record`);
  return response.data;
}

// TRN-6: QA or the trainee's department head allows a fresh set of assessment attempts (audited reason).
export async function allowNewAssessmentAttempts(assignmentId: string, reason: string): Promise<TrainingAssignmentAssessmentSummary> {
  const response = await apiClient.post(`/training/assignments/${assignmentId}/assessment/allow-new-attempts`, { reason });
  return response.data.data;
}

export async function downloadEmployeeTrainingRecordPdf(userId: string): Promise<void> {
  const response = await apiClient.get(`/training/employees/${userId}/record.pdf`, { responseType: 'blob' });
  const url = URL.createObjectURL(response.data as Blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `training-record-${userId}.pdf`;
  anchor.click();
  URL.revokeObjectURL(url);
}

// TRN-7: classroom/external training records (inductions, external GMP trainings) — manual entry
// with a mandatory certificate, never tied to a document/version.
export async function fetchExternalTrainingRecords(userId: string): Promise<ExternalTrainingRecordData[]> {
  const response = await apiClient.get(`/training/employees/${userId}/external-records`);
  return response.data.data;
}

export interface RecordExternalTrainingInput {
  title: string;
  trainingProvider: string;
  trainingDate: string;
  notes?: string;
  certificate: File;
}

export async function recordExternalTraining(userId: string, input: RecordExternalTrainingInput): Promise<ExternalTrainingRecordData> {
  const form = new FormData();
  form.append('title', input.title);
  form.append('trainingProvider', input.trainingProvider);
  form.append('trainingDate', input.trainingDate);
  if (input.notes) form.append('notes', input.notes);
  form.append('certificate', input.certificate);
  const response = await apiClient.post(`/training/employees/${userId}/external-records`, form);
  return response.data.data;
}

// TRN-7: certificate is JWT-authenticated — fetch as a blob and open, same pattern as
// openQualificationFile/openLogbookPhoto.
export async function openExternalTrainingCertificate(userId: string, recordId: string): Promise<void> {
  const response = await apiClient.get(`/training/employees/${userId}/external-records/${recordId}/certificate`, { responseType: 'blob' });
  const url = URL.createObjectURL(response.data as Blob);
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// TRN-8: trainer-led sessions + QR attendance capture.
export interface TrainingSessionListResponse {
  data: TrainingSessionData[];
  meta: PaginationMeta;
}

export async function fetchTrainingSessionList(options?: { page?: number; limit?: number; search?: string }): Promise<TrainingSessionListResponse> {
  const response = await apiClient.get('/training/sessions', {
    params: { page: options?.page ?? 1, limit: options?.limit ?? 20, ...(options?.search ? { search: options.search } : {}) },
  });
  return response.data;
}

export async function fetchTrainingSession(id: string): Promise<TrainingSessionData> {
  const response = await apiClient.get(`/training/sessions/${id}`);
  return response.data.data;
}

export async function createTrainingSession(payload: CreateTrainingSessionRequest): Promise<TrainingSessionData> {
  const response = await apiClient.post('/training/sessions', payload);
  return response.data.data;
}

export async function fetchTrainingSessionAttendees(id: string): Promise<TrainingSessionAttendanceData[]> {
  const response = await apiClient.get(`/training/sessions/${id}/attendees`);
  return response.data.data;
}

// TRN-8: reached by the mobile scan flow — hasCheckedIn is scoped to the current viewer.
export async function fetchTrainingSessionScanView(id: string): Promise<TrainingSessionScanViewData> {
  const response = await apiClient.get(`/training/sessions/${id}/scan-view`);
  return response.data.data;
}

// TRN-8: "attendee scans session QR to mark presence" — needs only authentication, no body.
export async function markTrainingSessionAttendance(id: string): Promise<TrainingSessionAttendanceData> {
  const response = await apiClient.post(`/training/sessions/${id}/attendance`);
  return response.data.data;
}

// TRN-8: label PDFs are JWT-authenticated — fetch as a blob, same pattern as downloadRoomLabel.
export async function downloadTrainingSessionLabel(code: string, size: 'single' | 'a4'): Promise<void> {
  const response = await apiClient.get(`/qr/codes/${code}/label.pdf`, { params: { size }, responseType: 'blob' });
  const url = URL.createObjectURL(response.data as Blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `qr-label-${code}-${size}.pdf`;
  anchor.click();
  URL.revokeObjectURL(url);
}
