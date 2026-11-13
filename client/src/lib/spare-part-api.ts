import type {
  CreateSparePartRequest,
  PaginationMeta,
  SparePartData,
  SparePartStatus,
  TransitionSparePartStatusRequest,
  UpdateSparePartRequest,
} from '@pharmaqms/shared';
import { apiClient } from './api-client';

export interface SparePartListResponse {
  data: SparePartData[];
  meta: PaginationMeta;
}

export async function fetchSpareParts(options?: {
  page?: number;
  limit?: number;
  status?: SparePartStatus;
  linkedEquipmentId?: string;
  search?: string;
}): Promise<SparePartListResponse> {
  const response = await apiClient.get('/equipment/spare-parts', {
    params: {
      page: options?.page ?? 1,
      limit: options?.limit ?? 20,
      ...(options?.status ? { status: options.status } : {}),
      ...(options?.linkedEquipmentId ? { linkedEquipmentId: options.linkedEquipmentId } : {}),
      ...(options?.search ? { search: options.search } : {}),
    },
  });
  return response.data;
}

export async function fetchSparePart(id: string): Promise<SparePartData> {
  const response = await apiClient.get(`/equipment/spare-parts/${id}`);
  return response.data.data;
}

export async function createSparePart(payload: CreateSparePartRequest): Promise<SparePartData> {
  const response = await apiClient.post('/equipment/spare-parts', payload);
  return response.data.data;
}

export async function updateSparePart(id: string, payload: UpdateSparePartRequest): Promise<SparePartData> {
  const response = await apiClient.patch(`/equipment/spare-parts/${id}`, payload);
  return response.data.data;
}

// SPEC.md §5.1: a status change on a live record carries a mandatory reason.
export async function transitionSparePartStatus(id: string, status: SparePartStatus, reason: string): Promise<SparePartData> {
  const payload: TransitionSparePartStatusRequest = { status, reason };
  const response = await apiClient.post(`/equipment/spare-parts/${id}/status`, payload);
  return response.data.data;
}
