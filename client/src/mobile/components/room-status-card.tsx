import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { BadgeTone } from '../../components/ui/badge';
import { useToast } from '../../components/ui/toast';
import { extractErrorMessage } from '../../lib/api-error';
import { createRoomCleaningAmendment, fetchRoomStatusCard, logRoomCleaning } from '../../lib/room-api';
import { CALIBRATION_STATUS_TONE, ROOM_STATUS_TONE, toneFor } from '../../lib/status-tone';
import { formatDate, formatDateTime } from '../../lib/tenant-time';

// The big colored "Cleaning status" box is a mobile-card-only presentation (bg+border, uppercase,
// large text) — derived from the same CALIBRATION_STATUS_TONE tone the desktop calibration/room-
// cleaning-due pages use (deriveRoomCleaningStatus maps onto the same CalibrationStatus enum
// values — see packages/shared/src/room-status.ts), same technique as the equipment status card.
const TONE_BOX_CLASSES: Record<BadgeTone, string> = {
  success: 'bg-success-100 text-success-700 border-success-300',
  warning: 'bg-warning-100 text-warning-700 border-warning-300',
  danger: 'bg-danger-100 text-danger-700 border-danger-300',
  neutral: 'bg-neutral-100 text-neutral-500 border-neutral-300',
  info: 'bg-info-100 text-info-700 border-info-300',
};

// "Clean" is this card's own label for CalibrationStatus.VALID (the desktop pages just say
// "Valid") — kept as a local override since "clean" is the meaningful word on a cleaning card.
const CLEANING_LABEL_OVERRIDES: Partial<Record<string, string>> = { valid: 'CLEAN' };

const CLASSIFICATION_LABELS: Record<string, string> = {
  general: 'General',
  controlled: 'Controlled',
};

type ActiveForm = 'cleaning' | null;

// QRX-1: the scan-to-status-card view (SPEC.md §7.4) — mirrors EQP-3/EQP-6's EquipmentStatusCard,
// narrowed to cleaning status only. Logging a cleaning entry needs only authentication (the scan
// itself is the access control, same as EQP-6's logbook).
export function RoomStatusCard({ roomId }: { roomId: string }) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [activeForm, setActiveForm] = useState<ActiveForm>(null);
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [amendingEntryId, setAmendingEntryId] = useState<string | null>(null);
  const [amendmentNote, setAmendmentNote] = useState('');
  const [didNotTakePlace, setDidNotTakePlace] = useState(false);

  const { data: card, isLoading } = useQuery({
    queryKey: ['room-status-card', roomId],
    queryFn: () => fetchRoomStatusCard(roomId),
  });

  function invalidate(): void {
    void queryClient.invalidateQueries({ queryKey: ['room-status-card', roomId] });
  }

  const cleaningMutation = useMutation({
    mutationFn: (input: { cleaningType: 'routine' | 'full'; remarks?: string }) =>
      logRoomCleaning(roomId, input.cleaningType as never, input.remarks),
    onSuccess: () => {
      setActiveForm(null);
      setRemarks('');
      invalidate();
      showToast('Cleaning logged.');
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to log cleaning.'),
  });

  const amendingEntry = card?.recentCleaningEntries.find((entry) => entry.id === amendingEntryId);

  const amendMutation = useMutation({
    mutationFn: (description: string) => createRoomCleaningAmendment(roomId, amendingEntryId as string, description, didNotTakePlace),
    onSuccess: () => {
      setAmendingEntryId(null);
      setAmendmentNote('');
      setDidNotTakePlace(false);
      invalidate();
      showToast('Correction logged.');
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to log the correction.'),
  });

  if (isLoading || !card) {
    return <p className="text-sm text-neutral-500">Loading status…</p>;
  }

  const cleaningTone = toneFor(CALIBRATION_STATUS_TONE, card.cleaningStatus);
  const cleaningLabel = CLEANING_LABEL_OVERRIDES[card.cleaningStatus] ?? cleaningTone.label.toUpperCase();

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-neutral-200 bg-surface p-4 shadow-sm">
        <p className="text-xs uppercase tracking-wide text-neutral-400">{card.roomCode}</p>
        <h1 className="text-lg font-semibold text-neutral-900">{card.name}</h1>
        <p className="text-sm text-neutral-600">
          {card.block ? `${card.block} — ` : ''}
          {CLASSIFICATION_LABELS[card.classification] ?? card.classification}
        </p>
        <p className="mt-2 text-sm">
          Current status: <span className="font-medium">{toneFor(ROOM_STATUS_TONE, card.status).label}</span>
        </p>
      </div>

      <div className={`rounded-lg border p-3 text-center ${TONE_BOX_CLASSES[cleaningTone.tone]}`}>
        <p className="text-xs font-medium uppercase tracking-wide">Cleaning status</p>
        <p className="text-xl font-bold">{cleaningLabel}</p>
        {card.lastCleaningEntry && (
          <p className="text-xs">
            Last cleaned {formatDateTime(card.lastCleaningEntry.occurredAt)} by {card.lastCleaningEntry.performedByUserFullName}
          </p>
        )}
        {card.nextRoutineDueDate && <p className="text-xs">Next routine due {formatDate(card.nextRoutineDueDate)}</p>}
        {card.nextFullDueDate && <p className="text-xs">Next full clean due {formatDate(card.nextFullDueDate)}</p>}
      </div>

      {card.status === 'retired' && (
        <div className="rounded-lg border border-neutral-400 bg-neutral-100 p-3 text-center text-sm font-semibold text-neutral-700">
          This room is Retired — no further cleaning entries may be logged.
        </div>
      )}

      {error && <p className="text-sm text-danger-600">{error}</p>}

      <div className="rounded-lg border border-neutral-200 bg-surface p-4 shadow-card">
        <p className="text-xs uppercase text-neutral-400">Recent cleaning entries</p>
        {card.recentCleaningEntries.length === 0 ? (
          <p className="mt-1 text-sm text-neutral-500">No cleaning entries yet.</p>
        ) : (
          <ul className="mt-2 space-y-2 text-sm text-neutral-600">
            {card.recentCleaningEntries.map((entry) => (
              <li key={entry.id} className="border-b border-neutral-100 pb-2 last:border-0 last:pb-0">
                <p className={entry.entryType === 'amendment' ? 'italic' : undefined}>
                  <span className="font-medium text-neutral-800">
                    {entry.entryType === 'amendment'
                      ? entry.cleaningDidNotTakePlace
                        ? 'Correction — cleaning did not take place'
                        : 'Correction'
                      : entry.cleaningType === 'full'
                        ? 'Full clean'
                        : 'Routine clean'}
                  </span>
                  {' — '}
                  {entry.performedByUserFullName} ({formatDateTime(entry.occurredAt)})
                </p>
                {entry.remarks && <p className="text-xs text-neutral-500">{entry.remarks}</p>}
                {entry.voidedByEntryId && <p className="text-xs font-medium text-danger-600">Did not take place (corrected)</p>}
                {entry.entryType !== 'amendment' && (
                  <button type="button" onClick={() => {
                      setDidNotTakePlace(false);
                      setAmendingEntryId(entry.id);
                    }} className="mt-1 text-xs text-neutral-500 underline">
                    Correct this entry
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {card.availableActions.includes('log_cleaning') && (
        <div className="grid grid-cols-1 gap-2">
          <button
            type="button"
            onClick={() => {
              setError(null);
              setActiveForm('cleaning');
            }}
            className="min-h-[44px] rounded-lg border border-neutral-300 bg-surface px-3 py-3 text-sm font-medium text-neutral-900"
          >
            Log Cleaning
          </button>
        </div>
      )}

      {activeForm === 'cleaning' && (
        <div className="space-y-2 rounded-lg border border-neutral-200 bg-surface p-4">
          <p className="text-sm font-medium text-neutral-900">Log cleaning</p>
          <textarea
            value={remarks}
            onChange={(event) => setRemarks(event.target.value)}
            rows={2}
            placeholder="Remarks (optional)"
            className="w-full rounded-md border border-neutral-300 px-3 py-2 shadow-sm text-sm"
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={cleaningMutation.isPending}
              onClick={() => cleaningMutation.mutate({ cleaningType: 'routine', remarks: remarks.trim() || undefined })}
              className="flex-1 rounded-md border border-neutral-300 px-3 py-2 shadow-sm text-sm"
            >
              Routine
            </button>
            <button
              type="button"
              disabled={cleaningMutation.isPending}
              onClick={() => cleaningMutation.mutate({ cleaningType: 'full', remarks: remarks.trim() || undefined })}
              className="flex-1 rounded-md border border-neutral-300 px-3 py-2 shadow-sm text-sm"
            >
              Full
            </button>
          </div>
          <div className="flex justify-end">
            <button type="button" onClick={() => setActiveForm(null)} className="rounded-md border border-neutral-300 px-3 py-1.5 shadow-sm text-sm">
              Cancel
            </button>
          </div>
        </div>
      )}

      {amendingEntryId && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 flex items-center justify-center bg-black/40">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              amendMutation.mutate(amendmentNote);
            }}
            className="w-full max-w-sm space-y-3 rounded-lg bg-surface p-6 shadow-lg"
          >
            <h2 className="text-base font-semibold text-neutral-900">Correct this entry</h2>
            <p className="text-xs text-neutral-500">The original entry is never edited — this logs a new correction note alongside it.</p>
            <textarea
              value={amendmentNote}
              onChange={(event) => setAmendmentNote(event.target.value)}
              required
              rows={3}
              placeholder="What was wrong, and what is the correction?"
              className="w-full rounded-md border border-neutral-300 px-3 py-2 shadow-sm text-sm"
            />
            {/* QRX-1: a cleaning logged in error is taken back out of the due dates. */}
            {!amendingEntry?.voidedByEntryId && (
              <label className="flex items-start gap-2 text-sm text-neutral-700">
                <input type="checkbox" checked={didNotTakePlace} onChange={(event) => setDidNotTakePlace(event.target.checked)} className="mt-0.5" />
                <span>
                  This cleaning did not take place (logged in error). The room&apos;s due dates are recalculated without it.
                </span>
              </label>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAmendingEntryId(null)} className="rounded-md border border-neutral-300 px-3 py-1.5 shadow-sm text-sm">
                Cancel
              </button>
              <button
                type="submit"
                disabled={amendMutation.isPending || !amendmentNote.trim()}
                className="rounded bg-neutral-950 px-3 py-1.5 text-sm text-white disabled:opacity-50"
              >
                Log correction
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
