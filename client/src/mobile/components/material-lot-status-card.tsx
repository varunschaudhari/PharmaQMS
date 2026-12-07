import { MATERIAL_LOT_STATUS_TRANSITIONS, MaterialLotStatus, SignatureMeaning } from '@pharmaqms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { BadgeTone } from '../../components/ui/badge';
import { Textarea } from '../../components/ui/form-controls';
import { TwoStepSignDialog } from '../../components/ui/two-step-sign-dialog';
import { useToast } from '../../components/ui/toast';
import { extractErrorMessage } from '../../lib/api-error';
import { dispositionMaterialLotStatus, fetchMaterialLotScanView } from '../../lib/material-lot-api';
import { MATERIAL_LOT_STATUS_TONE, toneFor } from '../../lib/status-tone';
import { formatDate, formatDateTime } from '../../lib/tenant-time';

// The large color-coded status banner is a mobile-card-only presentation (uppercase, bg+border) —
// derived from the same MATERIAL_LOT_STATUS_TONE tone used by the desktop list/detail pages,
// same technique as the equipment status card's calibration box.
const TONE_BOX_CLASSES: Record<BadgeTone, string> = {
  success: 'bg-success-100 text-success-700 border-success-300',
  warning: 'bg-warning-100 text-warning-700 border-warning-300',
  danger: 'bg-danger-100 text-danger-700 border-danger-300',
  neutral: 'bg-neutral-100 text-neutral-500 border-neutral-300',
  info: 'bg-info-100 text-info-700 border-info-300',
};

type DispositionStep = { toStatus: MaterialLotStatus; step: 'note' | 'sign' } | null;

// QRX-2: the scan-to-status view (SPEC.md §7.4, Non-Goals §3 — status verification only, no
// quantities/movement). View-only for non-QA roles; QA sees status-change buttons (one per allowed
// transition) gated behind a note-then-signature two-step (TwoStepSignDialog — the same
// consolidated component the desktop material-lot-detail-page uses, since this was previously a
// near-verbatim duplicate of that page's own note+signature dialog pair).
export function MaterialLotStatusCard({ lotId }: { lotId: string }) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [disposition, setDisposition] = useState<DispositionStep>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const { data: card, isLoading } = useQuery({
    queryKey: ['material-lot-scan-view', lotId],
    queryFn: () => fetchMaterialLotScanView(lotId),
  });

  function closeDisposition(): void {
    setDisposition(null);
    setNote('');
  }

  const dispositionMutation = useMutation({
    mutationFn: (signingToken: string) => dispositionMaterialLotStatus(lotId, signingToken, disposition!.toStatus, note.trim()),
    onSuccess: () => {
      closeDisposition();
      void queryClient.invalidateQueries({ queryKey: ['material-lot-scan-view', lotId] });
      showToast('Status updated.');
    },
    onError: (err) => {
      closeDisposition();
      setError(extractErrorMessage(err) ?? 'Failed to change status.');
    },
  });

  if (isLoading || !card) {
    return <p className="text-sm text-neutral-500">Loading status…</p>;
  }

  const tone = toneFor(MATERIAL_LOT_STATUS_TONE, card.status);
  const allowedTransitions = MATERIAL_LOT_STATUS_TRANSITIONS[card.status] ?? [];
  const canChangeStatus = card.availableActions.includes('change_status');

  return (
    <div className="space-y-4">
      <div className={`rounded-lg border-2 p-6 text-center shadow-sm ${TONE_BOX_CLASSES[tone.tone]}`}>
        <p className="text-4xl font-bold">{tone.label.toUpperCase()}</p>
        <p className="mt-2 text-sm font-medium">{card.lotCode}</p>
      </div>

      <div className="rounded-lg border border-neutral-200 bg-surface p-4 shadow-sm">
        <h1 className="text-lg font-semibold text-neutral-900">{card.materialName}</h1>
        {card.manufacturer && <p className="text-sm text-neutral-600">{card.manufacturer}</p>}
        <p className="text-sm text-neutral-600">Received {formatDate(card.receivedDate)}</p>
      </div>

      <div className="rounded-lg border border-neutral-200 bg-surface p-4 shadow-card">
        <p className="text-xs uppercase text-neutral-400">Disposition</p>
        {card.lastDisposition ? (
          <p className="mt-1 text-sm text-neutral-700">
            {card.lastDisposition.userFullName} — {formatDateTime(card.lastDisposition.signedAt)}
            {card.lastDisposition.reason && <span className="block text-xs text-neutral-500">{card.lastDisposition.reason}</span>}
          </p>
        ) : (
          <p className="mt-1 text-sm text-neutral-500">No QA disposition recorded yet.</p>
        )}
      </div>

      {error && <p className="text-sm text-danger-600">{error}</p>}

      {canChangeStatus && allowedTransitions.length > 0 && (
        <div className="grid grid-cols-1 gap-2">
          {allowedTransitions.map((toStatus) => (
            <button
              key={toStatus}
              type="button"
              onClick={() => {
                setError(null);
                setDisposition({ toStatus, step: 'note' });
              }}
              className="min-h-[44px] rounded-lg border border-neutral-300 bg-surface px-3 py-3 text-sm font-medium text-neutral-900"
            >
              Move to {toneFor(MATERIAL_LOT_STATUS_TONE, toStatus).label}
            </button>
          ))}
        </div>
      )}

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
          {card.status === MaterialLotStatus.APPROVED && disposition.toStatus === MaterialLotStatus.QUARANTINE && (
            <p className="text-xs font-medium text-warning-700">
              The lot goes back on hold. It must be tested again before it can be approved.
            </p>
          )}
          <Textarea
            aria-label="Reason for this disposition"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Reason for this disposition (required)"
            rows={3}
          />
        </TwoStepSignDialog>
      )}
    </div>
  );
}
