import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { BadgeTone } from '../../components/ui/badge';
import { useToast } from '../../components/ui/toast';
import { extractErrorMessage } from '../../lib/api-error';
import {
  createLogbookAmendment,
  fetchEquipmentStatusCard,
  logBreakdown,
  logCleaning,
  logUsageStart,
  logUsageStop,
  openLogbookPhoto,
} from '../../lib/equipment-api';
import { CALIBRATION_STATUS_TONE, EQUIPMENT_STATUS_TONE, QUALIFICATION_STATUS_TONE, toneFor } from '../../lib/status-tone';
import { formatDate, formatDateTime } from '../../lib/tenant-time';

// The big colored "Calibration" box is a mobile-card-only presentation (bg+border, uppercase,
// large text) — every other page uses the pill-shaped StatusBadge. Rather than a fourth
// near-duplicate enum->color map, this derives its box styling from the same
// CALIBRATION_STATUS_TONE tone already used by the desktop calibration-due pages.
const TONE_BOX_CLASSES: Record<BadgeTone, string> = {
  success: 'bg-success-100 text-success-700 border-success-300',
  warning: 'bg-warning-100 text-warning-700 border-warning-300',
  danger: 'bg-danger-100 text-danger-700 border-danger-300',
  neutral: 'bg-neutral-100 text-neutral-500 border-neutral-300',
  info: 'bg-info-100 text-info-700 border-info-300',
};

// Qualification/PM due indicators are plain colored text (no box) — same tone, lighter treatment.
const TONE_TEXT_CLASSES: Record<BadgeTone, string> = {
  success: 'text-success-700',
  warning: 'text-warning-700',
  danger: 'text-danger-700 font-semibold',
  neutral: 'text-neutral-500',
  info: 'text-info-700',
};

const ENTRY_TYPE_LABELS: Record<string, string> = {
  usage_start: 'Usage started',
  usage_stop: 'Usage stopped',
  cleaning: 'Cleaning',
  breakdown: 'Breakdown reported',
  amendment: 'Correction',
};

type ActiveForm = 'usage' | 'cleaning' | 'breakdown' | null;

// EQP-3/EQP-6/EQP-7: the scan-to-status-card view (SPEC.md §7.3) — live calibration status
// (color-coded), current status, last 5 logbook entries, and role-driven action buttons. As of
// EQP-6/7, log_usage/log_cleaning/report_breakdown are real logging actions; complete_pm remains
// a stub (EQP-9 not yet built) and record_calibration is handled on the desktop equipment detail
// page (a multi-field form with a certificate upload is a poor fit for a phone-first card).
export function EquipmentStatusCard({ equipmentId }: { equipmentId: string }) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [activeForm, setActiveForm] = useState<ActiveForm>(null);
  const [error, setError] = useState<string | null>(null);
  const [amendingEntryId, setAmendingEntryId] = useState<string | null>(null);
  const [amendmentNote, setAmendmentNote] = useState('');

  const { data: card, isLoading } = useQuery({
    queryKey: ['equipment-status-card', equipmentId],
    queryFn: () => fetchEquipmentStatusCard(equipmentId),
  });

  function invalidate(): void {
    void queryClient.invalidateQueries({ queryKey: ['equipment-status-card', equipmentId] });
  }

  const usageStopMutation = useMutation({
    mutationFn: () => logUsageStop(equipmentId),
    onSuccess: () => {
      invalidate();
      showToast('Usage stopped.');
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to stop usage.'),
  });

  const usageStartMutation = useMutation({
    mutationFn: (productBatchRef: string) => logUsageStart(equipmentId, productBatchRef),
    onSuccess: () => {
      setActiveForm(null);
      invalidate();
      showToast('Usage started.');
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to start usage.'),
  });

  const cleaningMutation = useMutation({
    mutationFn: (cleaningType: 'routine' | 'full') => logCleaning(equipmentId, cleaningType as never),
    onSuccess: () => {
      setActiveForm(null);
      invalidate();
      showToast('Cleaning logged.');
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to log cleaning.'),
  });

  const breakdownMutation = useMutation({
    mutationFn: (input: { description: string; photo?: File }) => logBreakdown(equipmentId, input.description, input.photo),
    onSuccess: () => {
      setActiveForm(null);
      invalidate();
      showToast('Breakdown reported.');
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to report breakdown.'),
  });

  const amendMutation = useMutation({
    mutationFn: (description: string) => createLogbookAmendment(equipmentId, amendingEntryId as string, description),
    onSuccess: () => {
      setAmendingEntryId(null);
      setAmendmentNote('');
      invalidate();
      showToast('Correction logged.');
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to log the correction.'),
  });

  if (isLoading || !card) {
    return <p className="text-sm text-neutral-500">Loading status…</p>;
  }

  const calibrationTone = toneFor(CALIBRATION_STATUS_TONE, card.calibrationStatus);
  const qualificationTone = toneFor(QUALIFICATION_STATUS_TONE, card.qualificationStatus);
  // EQP-9: PM status reuses CalibrationStatus's own values (VALID/DUE_SOON/OVERDUE/NOT_SCHEDULED)
  // — no separate enum — so CALIBRATION_STATUS_TONE is reused directly for PM too.
  const pmTone = toneFor(CALIBRATION_STATUS_TONE, card.pmStatus);
  const lastUsageEntry = card.recentLogbookEntries.find((e) => e.entryType === 'usage_start' || e.entryType === 'usage_stop');
  const isUsageOpen = lastUsageEntry?.entryType === 'usage_start';

  function handleUsageStartSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    usageStartMutation.mutate(String(form.get('productBatchRef') ?? ''));
  }

  function handleBreakdownSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const photo = form.get('photo') as File | null;
    breakdownMutation.mutate({ description: String(form.get('description') ?? ''), photo: photo && photo.size > 0 ? photo : undefined });
  }

  function handleLogUsageClick(): void {
    setError(null);
    if (isUsageOpen) {
      usageStopMutation.mutate();
    } else {
      setActiveForm('usage');
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-neutral-200 bg-surface p-4 shadow-sm">
        <p className="text-xs uppercase tracking-wide text-neutral-400">{card.equipmentCode}</p>
        <h1 className="text-lg font-semibold text-neutral-900">{card.name}</h1>
        <p className="text-sm text-neutral-600">
          {card.location}
          {card.isGmpCritical ? ' — GMP-critical' : ''}
        </p>
        <p className="mt-2 text-sm">
          Current status: <span className="font-medium">{toneFor(EQUIPMENT_STATUS_TONE, card.status).label}</span>
        </p>
      </div>

      <div className={`rounded-lg border p-3 text-center ${TONE_BOX_CLASSES[calibrationTone.tone]}`}>
        <p className="text-xs font-medium uppercase tracking-wide">Calibration</p>
        <p className="text-xl font-bold">{calibrationTone.label.toUpperCase()}</p>
        {card.calibrationNextDueDate && <p className="text-xs">Valid until {formatDate(card.calibrationNextDueDate)}</p>}
      </div>

      {card.calibrationBlocksUsage && (
        <div className="rounded-lg border border-danger-300 bg-danger-50 p-3 text-center text-sm font-medium text-danger-700">
          Usage logging is blocked — calibration is overdue. Contact QA before use.
        </div>
      )}

      {card.status === 'do_not_use' && (
        <div className="rounded-lg border border-danger-400 bg-danger-100 p-3 text-center text-sm font-semibold text-danger-700">
          DO NOT USE — awaiting QA disposition of a failed calibration.
        </div>
      )}

      {/* EQP-6/EQP-7: any other reason usage cannot start (Under Maintenance, Under Qualification, Retired). */}
      {card.usageBlockedReason && card.status !== 'do_not_use' && !card.calibrationBlocksUsage && (
        <div className="rounded-lg border border-warning-300 bg-warning-100 p-3 text-center text-sm font-medium text-warning-700">
          {card.usageBlockedReason}
        </div>
      )}

      {error && <p className="text-sm text-danger-600">{error}</p>}

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-lg border border-neutral-200 bg-surface p-4 shadow-card">
          <p className="text-xs uppercase text-neutral-400">Qualification</p>
          <p className={`text-sm ${TONE_TEXT_CLASSES[qualificationTone.tone]}`}>
            {qualificationTone.label}
          </p>
          {card.qualificationNextDueDate && <p className="text-xs text-neutral-500">Requal. due {formatDate(card.qualificationNextDueDate)}</p>}
        </div>
        <div className="rounded-lg border border-neutral-200 bg-surface p-4 shadow-card">
          <p className="text-xs uppercase text-neutral-400">PM due</p>
          <p className={`text-sm ${TONE_TEXT_CLASSES[pmTone.tone]}`}>
            {card.pmDueDate ? formatDate(card.pmDueDate) : 'Not scheduled'}
          </p>
        </div>
      </div>

      <div className="rounded-lg border border-neutral-200 bg-surface p-4 shadow-card">
        <p className="text-xs uppercase text-neutral-400">Last 5 logbook entries</p>
        {card.recentLogbookEntries.length === 0 ? (
          <p className="mt-1 text-sm text-neutral-500">No logbook entries yet.</p>
        ) : (
          <ul className="mt-2 space-y-2 text-sm text-neutral-600">
            {card.recentLogbookEntries.map((entry) => (
              <li key={entry.id} className="border-b border-neutral-100 pb-2 last:border-0 last:pb-0">
                <p className={entry.entryType === 'amendment' ? 'italic' : undefined}>
                  <span className="font-medium text-neutral-800">{ENTRY_TYPE_LABELS[entry.entryType] ?? entry.entryType}</span>
                  {' — '}
                  {entry.performedByUserFullName} ({formatDateTime(entry.occurredAt)})
                </p>
                {entry.productBatchRef && <p className="text-xs text-neutral-500">Batch/product: {entry.productBatchRef}</p>}
                {entry.cleaningType && <p className="text-xs text-neutral-500">Type: {entry.cleaningType}</p>}
                {entry.description && <p className="text-xs text-neutral-500">{entry.description}</p>}
                <div className="mt-1 flex gap-2">
                  {entry.photoFileName && (
                    <button type="button" onClick={() => void openLogbookPhoto(equipmentId, entry.id)} className="text-xs text-neutral-500 underline">
                      View photo
                    </button>
                  )}
                  {entry.entryType !== 'amendment' && (
                    <button type="button" onClick={() => setAmendingEntryId(entry.id)} className="text-xs text-neutral-500 underline">
                      Correct this entry
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        {card.availableActions.map((action) => {
          if (action === 'log_usage') {
            // EQP-6: a session cannot start while usage is blocked; an open one can always be stopped.
            if (!isUsageOpen && card.usageBlockedReason) return null;
            return (
              <button key={action} type="button" onClick={handleLogUsageClick} className="min-h-[44px] rounded-lg border border-neutral-300 bg-surface px-3 py-3 text-sm font-medium text-neutral-900">
                {isUsageOpen ? 'Stop Usage' : 'Start Usage'}
              </button>
            );
          }
          if (action === 'log_cleaning') {
            return (
              <button key={action} type="button" onClick={() => { setError(null); setActiveForm('cleaning'); }} className="min-h-[44px] rounded-lg border border-neutral-300 bg-surface px-3 py-3 text-sm font-medium text-neutral-900">
                Log Cleaning
              </button>
            );
          }
          if (action === 'report_breakdown') {
            return (
              <button key={action} type="button" onClick={() => { setError(null); setActiveForm('breakdown'); }} className="min-h-[44px] rounded-lg border border-danger-300 bg-surface px-3 py-3 text-sm font-medium text-danger-700">
                Report Breakdown
              </button>
            );
          }
          return (
            <button
              key={action}
              type="button"
              disabled
              title="Available on the desktop equipment detail page / a future session"
              className="min-h-[44px] rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-3 text-sm text-neutral-500"
            >
              {action === 'record_calibration' ? 'Record Calibration' : action === 'complete_pm' ? 'Complete PM' : action}
            </button>
          );
        })}
      </div>

      {activeForm === 'usage' && (
        <form onSubmit={handleUsageStartSubmit} className="space-y-2 rounded-lg border border-neutral-200 bg-surface p-4">
          <p className="text-sm font-medium text-neutral-900">Start usage</p>
          <input name="productBatchRef" required placeholder="Product / batch reference" className="w-full rounded-md border border-neutral-300 px-3 py-2 shadow-sm text-sm" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setActiveForm(null)} className="rounded-md border border-neutral-300 px-3 py-1.5 shadow-sm text-sm">Cancel</button>
            <button type="submit" disabled={usageStartMutation.isPending} className="rounded bg-neutral-950 px-3 py-1.5 text-sm text-white disabled:opacity-50">Start</button>
          </div>
        </form>
      )}

      {activeForm === 'cleaning' && (
        <div className="space-y-2 rounded-lg border border-neutral-200 bg-surface p-4">
          <p className="text-sm font-medium text-neutral-900">Log cleaning</p>
          <div className="flex gap-2">
            <button type="button" disabled={cleaningMutation.isPending} onClick={() => cleaningMutation.mutate('routine')} className="flex-1 rounded-md border border-neutral-300 px-3 py-2 shadow-sm text-sm">Routine</button>
            <button type="button" disabled={cleaningMutation.isPending} onClick={() => cleaningMutation.mutate('full')} className="flex-1 rounded-md border border-neutral-300 px-3 py-2 shadow-sm text-sm">Full</button>
          </div>
          <div className="flex justify-end">
            <button type="button" onClick={() => setActiveForm(null)} className="rounded-md border border-neutral-300 px-3 py-1.5 shadow-sm text-sm">Cancel</button>
          </div>
        </div>
      )}

      {activeForm === 'breakdown' && (
        <form onSubmit={handleBreakdownSubmit} className="space-y-2 rounded-lg border border-neutral-200 bg-surface p-4">
          <p className="text-sm font-medium text-neutral-900">Report breakdown</p>
          <textarea name="description" required rows={3} placeholder="What happened?" className="w-full rounded-md border border-neutral-300 px-3 py-2 shadow-sm text-sm" />
          <input name="photo" type="file" accept="image/jpeg,image/png" className="w-full text-xs" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setActiveForm(null)} className="rounded-md border border-neutral-300 px-3 py-1.5 shadow-sm text-sm">Cancel</button>
            <button type="submit" disabled={breakdownMutation.isPending} className="rounded bg-danger-800 px-3 py-1.5 text-sm text-white disabled:opacity-50">Submit</button>
          </div>
        </form>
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
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAmendingEntryId(null)} className="rounded-md border border-neutral-300 px-3 py-1.5 shadow-sm text-sm">Cancel</button>
              <button type="submit" disabled={amendMutation.isPending || !amendmentNote.trim()} className="rounded bg-neutral-950 px-3 py-1.5 text-sm text-white disabled:opacity-50">Log correction</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
