import { MATERIAL_LOT_STATUS_TRANSITIONS, MaterialLotStatus, SignatureMeaning } from '@pharmaqms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button, ButtonLink } from '../../../components/ui/button';
import { Card, CardHeader } from '../../../components/ui/card';
import { Textarea } from '../../../components/ui/form-controls';
import { HistoryTab } from '../../../components/ui/history-tab';
import { SignaturesCard } from '../../../components/ui/signatures-card';
import { signaturesQueryKey } from '../../../lib/esign-api';
import { PageHeader } from '../../../components/ui/page-header';
import { TwoStepSignDialog } from '../../../components/ui/two-step-sign-dialog';
import { extractErrorMessage } from '../../../lib/api-error';
import { dispositionMaterialLotStatus, downloadMaterialLotLabel, fetchMaterialLot } from '../../../lib/material-lot-api';
import { MATERIAL_LOT_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { useAuth } from '../../auth/context/auth-context';
import { formatDate } from '../../../lib/tenant-time';

const APPROVE_PERMISSION = 'materials:approve';

type DispositionStep = { toStatus: MaterialLotStatus; step: 'note' | 'sign' } | null;

// QRX-2: material lot detail — metadata, QR label downloads, QA-only e-signed status change
// (explicit transition map, never a direct field write), and the mandatory HistoryTab.
export function MaterialLotDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [disposition, setDisposition] = useState<DispositionStep>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const canApprove = user?.permissions.includes(APPROVE_PERMISSION) ?? false;

  const { data: lot, isLoading } = useQuery({
    queryKey: ['material-lot', id],
    queryFn: () => fetchMaterialLot(id as string),
    enabled: Boolean(id),
  });

  function closeDisposition(): void {
    setDisposition(null);
    setNote('');
  }

  const dispositionMutation = useMutation({
    mutationFn: (signingToken: string) => dispositionMaterialLotStatus(id as string, signingToken, disposition!.toStatus, note.trim()),
    onSuccess: () => {
      closeDisposition();
      void queryClient.invalidateQueries({ queryKey: ['material-lot', id] });
      void queryClient.invalidateQueries({ queryKey: ['audit-history', 'MaterialLot', id] });
      void queryClient.invalidateQueries({ queryKey: signaturesQueryKey('MaterialLot', id as string) });
    },
    onError: (err) => {
      closeDisposition();
      setError(extractErrorMessage(err) ?? 'Failed to change status.');
    },
  });

  if (isLoading || !lot) {
    return <p className="text-sm text-neutral-500">Loading…</p>;
  }

  const allowedTransitions = MATERIAL_LOT_STATUS_TRANSITIONS[lot.status] ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={`${lot.lotCode} — ${toneFor(MATERIAL_LOT_STATUS_TONE, lot.status).label}`}
        title={lot.materialName}
        description={
          <>
            {lot.manufacturer ? `${lot.manufacturer} — ` : ''}
            Received {formatDate(lot.receivedDate)}
          </>
        }
        actions={
          lot.qr && (
            <>
              <Button type="button" variant="secondary" onClick={() => void downloadMaterialLotLabel(lot.qr!.code, 'single')}>
                Single label PDF
              </Button>
              <Button type="button" variant="secondary" onClick={() => void downloadMaterialLotLabel(lot.qr!.code, 'a4')}>
                A4 sheet PDF
              </Button>
              <ButtonLink to={`/s/${lot.qr.code}`} variant="secondary">
                Open mobile view
              </ButtonLink>
            </>
          )
        }
      />

      {error && <p className="text-sm text-danger-600">{error}</p>}

      {canApprove && allowedTransitions.length > 0 && (
        <Card>
          <CardHeader title="QA Disposition" description="A status change is an e-signature — a valid session alone is not sufficient." />
          <div className="mt-2 flex gap-2">
            {allowedTransitions.map((toStatus) => (
              <Button
                key={toStatus}
                type="button"
                variant="secondary"
                onClick={() => {
                  setError(null);
                  setDisposition({ toStatus, step: 'note' });
                }}
              >
                Move to {toneFor(MATERIAL_LOT_STATUS_TONE, toStatus).label}
              </Button>
            ))}
          </div>
        </Card>
      )}

      {/* PLT-3: each QA status disposition is e-signed on this lot. */}
      <SignaturesCard entityType="MaterialLot" entityId={lot.id} />

      <Card>
        <HistoryTab entityType="MaterialLot" entityId={lot.id} />
      </Card>

      {disposition && (
        <TwoStepSignDialog
          step={disposition.step}
          onStepChange={(step) => setDisposition({ toStatus: disposition.toStatus, step })}
          title={`QA Disposition — ${toneFor(MATERIAL_LOT_STATUS_TONE, disposition.toStatus).label}`}
          meaning={SignatureMeaning.QA_DISPOSITION}
          // SPEC §5.1: the disposition note is the mandatory reason for this status change.
          noteValid={note.trim().length > 0}
          onSign={async (token) => {
            await dispositionMutation.mutateAsync(token);
          }}
          onCancel={closeDisposition}
        >
          {/* QRX-2: Rejected is final; an Approved lot put back on hold is tested again before any new approval. */}
          {disposition.toStatus === MaterialLotStatus.REJECTED && (
            <p className="text-xs font-medium text-danger-600">Rejected is final — this cannot be undone.</p>
          )}
          {lot.status === MaterialLotStatus.APPROVED && disposition.toStatus === MaterialLotStatus.QUARANTINE && (
            <p className="text-xs font-medium text-warning-700">
              The lot goes back on hold. It must be tested again before it can be approved.
            </p>
          )}
          <Textarea
            aria-label="Reason for this disposition"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Reason for this disposition (required — recorded in the audit trail and on the e-signature)"
            rows={3}
          />
        </TwoStepSignDialog>
      )}
    </div>
  );
}
