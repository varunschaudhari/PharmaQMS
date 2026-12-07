import type { SignatureChallengeResponse, SignatureData } from '@pharmaqms/shared';
import { apiClient } from './api-client';

export async function challengeSignature(credential: string): Promise<SignatureChallengeResponse> {
  const response = await apiClient.post('/esign/challenge', { credential });
  return response.data.data;
}

// PLT-3: one cache key per record's signature manifest, so whoever signs can refresh it.
export function signaturesQueryKey(entityType: string, entityId: string) {
  return ['signatures', entityType, entityId] as const;
}

export async function fetchSignatures(entityType: string, entityId: string): Promise<SignatureData[]> {
  const response = await apiClient.get(`/esign/${entityType}/${entityId}/signatures`);
  return response.data.data;
}
