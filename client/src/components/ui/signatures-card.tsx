import { useQuery } from '@tanstack/react-query';
import { fetchSignatures, signaturesQueryKey } from '../../lib/esign-api';
import { Card, CardHeader } from './card';
import { SignatureManifest } from './signature-manifest';

export interface SignaturesCardProps {
  entityType: string;
  entityId: string;
}

// PLT-3 (SPEC.md §5.2): signed records display their signature manifest on screen. For records
// signed from sub-panels or page actions (equipment calibration/PM/maintenance, material lot
// disposition); whoever signs invalidates signaturesQueryKey(entityType, entityId).
export function SignaturesCard({ entityType, entityId }: SignaturesCardProps) {
  const { data, isLoading, isError } = useQuery({
    queryKey: signaturesQueryKey(entityType, entityId),
    queryFn: () => fetchSignatures(entityType, entityId),
  });

  return (
    <Card>
      <CardHeader title="Signatures" />
      <div className="mt-2">
        {isLoading ? (
          <p className="text-sm text-neutral-500">Loading…</p>
        ) : isError ? (
          <p className="text-sm text-danger-600">Could not load signatures.</p>
        ) : (
          <SignatureManifest signatures={data ?? []} />
        )}
      </div>
    </Card>
  );
}
