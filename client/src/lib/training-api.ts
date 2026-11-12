import type { ExternalTrainingRecordData, TrainingAssignmentData, TrainingMatrixEntryData } from '@pharmaqms/shared';
import { apiClient } from './api-client';

export async function fetchMyTrainingAssignments(): Promise<TrainingAssignmentData[]> {
  const response = await apiClient.get('/training/my-assignments');
  return response.data.data;
}

export async function completeTrainingAssignment(id: string, signingToken: string): Promise<TrainingAssignmentData> {
  const response = await apiClient.post(`/training/assignments/${id}/complete`, { signingToken });
  return response.data.data;
}

export async function fetchTrainingMatrix(): Promise<TrainingMatrixEntryData[]> {
  const response = await apiClient.get('/training/matrix');
  return response.data.data;
}

export async function fetchOverdueTraining(): Promise<TrainingAssignmentData[]> {
  const response = await apiClient.get('/training/overdue');
  return response.data.data;
}

export async function fetchEmployeeTrainingRecord(userId: string): Promise<TrainingAssignmentData[]> {
  const response = await apiClient.get(`/training/employees/${userId}/record`);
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
