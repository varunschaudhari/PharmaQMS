import { SparePartStatus } from '@pharmaqms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { Card, CardHeader } from '../../../components/ui/card';
import { ChangeReasonDialog } from '../../../components/ui/change-reason-dialog';
import { HistoryTab } from '../../../components/ui/history-tab';
import { PageHeader } from '../../../components/ui/page-header';
import { extractErrorMessage } from '../../../lib/api-error';
import { fetchEquipmentList } from '../../../lib/equipment-api';
import { fetchSparePart, transitionSparePartStatus, updateSparePart } from '../../../lib/spare-part-api';
import { SPARE_PART_STATUS_TONE, toneFor } from '../../../lib/status-tone';

// EQP-12: spare part detail — metadata, equipment linkage (checkbox editor against the full
// equipment register), reversible status, and the mandatory HistoryTab.
export function SparePartDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  // SPEC.md §5.1: every edit / status change waits here until a reason is given.
  const [pending, setPending] = useState<PendingSparePartChange | null>(null);
  const [selectedEquipmentIds, setSelectedEquipmentIds] = useState<string[] | null>(null);

  const { data: part, isLoading } = useQuery({
    queryKey: ['spare-part', id],
    queryFn: () => fetchSparePart(id as string),
    enabled: Boolean(id),
  });

  const { data: equipmentList, isLoading: isLoadingEquipment } = useQuery({
    queryKey: ['equipment', 'for-spare-part-linkage'],
    queryFn: () => fetchEquipmentList({ limit: 100 }),
  });

  function invalidate(): void {
    void queryClient.invalidateQueries({ queryKey: ['spare-part', id] });
    void queryClient.invalidateQueries({ queryKey: ['audit-history', 'SparePart', id] });
  }

  const linkageMutation = useMutation({
    mutationFn: ({ linkedEquipmentIds, reason }: { linkedEquipmentIds: string[]; reason: string }) =>
      updateSparePart(id as string, { linkedEquipmentIds, reason }),
    onSuccess: () => {
      setSelectedEquipmentIds(null);
      invalidate();
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to update linked equipment.'),
  });

  const statusMutation = useMutation({
    mutationFn: ({ status, reason }: { status: SparePartStatus; reason: string }) => transitionSparePartStatus(id as string, status, reason),
    onSuccess: invalidate,
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to change status.'),
  });

  if (isLoading || !part) {
    return <p className="text-sm text-neutral-500">Loading…</p>;
  }

  const draftSelection = selectedEquipmentIds ?? part.linkedEquipmentIds;

  function toggleEquipment(equipmentId: string): void {
    const current = selectedEquipmentIds ?? part!.linkedEquipmentIds;
    setSelectedEquipmentIds(
      current.includes(equipmentId) ? current.filter((existing) => existing !== equipmentId) : [...current, equipmentId],
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        backTo={{ to: '/equipment/spare-parts', label: 'Spare parts' }}
        eyebrow={`${part.partNumber} — ${toneFor(SPARE_PART_STATUS_TONE, part.status).label}`}
        title={part.name}
        description={part.supplier ? `Supplier: ${part.supplier}` : undefined}
      />

      {error && <p className="text-sm text-danger-600">{error}</p>}

      <Card>
        <CardHeader title="Status" />
        <div className="mt-2 flex gap-2">
          {part.status === SparePartStatus.ACTIVE ? (
            <Button type="button" variant="secondary" onClick={() => setPending({ kind: 'status', title: 'Discontinue spare part', status: SparePartStatus.DISCONTINUED })} isLoading={statusMutation.isPending}>
              Discontinue
            </Button>
          ) : (
            <Button type="button" variant="secondary" onClick={() => setPending({ kind: 'status', title: 'Reactivate spare part', status: SparePartStatus.ACTIVE })} isLoading={statusMutation.isPending}>
              Reactivate
            </Button>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader title="Linked equipment" description="Which equipment this part is used in / compatible with." />
        {isLoadingEquipment ? (
          <p className="mt-2 text-sm text-neutral-500">Loading equipment…</p>
        ) : (equipmentList?.data ?? []).length === 0 ? (
          <p className="mt-2 text-sm text-neutral-500">No equipment records exist yet.</p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm">
            {(equipmentList?.data ?? []).map((equipment) => (
              <li key={equipment.id}>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draftSelection.includes(equipment.id)}
                    onChange={() => toggleEquipment(equipment.id)}
                  />
                  {equipment.equipmentCode} — {equipment.name}
                </label>
              </li>
            ))}
          </ul>
        )}
        {selectedEquipmentIds !== null && (
          <div className="mt-3 flex gap-2">
            <Button type="button" variant="primary" isLoading={linkageMutation.isPending} onClick={() => setPending({ kind: 'linkage', title: 'Save linked equipment', linkedEquipmentIds: selectedEquipmentIds })}>
              Save linked equipment
            </Button>
            <Button type="button" variant="secondary" onClick={() => setSelectedEquipmentIds(null)}>
              Cancel
            </Button>
          </div>
        )}
      </Card>

      <Card>
        <HistoryTab entityType="SparePart" entityId={part.id} />
      </Card>

      {pending && (
        <ChangeReasonDialog
          title={pending.title}
          onCancel={() => setPending(null)}
          onConfirm={async (reason) => {
            if (pending.kind === 'linkage') {
              await linkageMutation.mutateAsync({ linkedEquipmentIds: pending.linkedEquipmentIds, reason });
            } else {
              await statusMutation.mutateAsync({ status: pending.status, reason });
            }
            setPending(null);
          }}
        />
      )}
    </div>
  );
}

type PendingSparePartChange =
  | { kind: 'linkage'; title: string; linkedEquipmentIds: string[] }
  | { kind: 'status'; title: string; status: SparePartStatus };
