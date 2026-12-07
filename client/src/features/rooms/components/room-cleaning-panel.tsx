import { RoomCleaningFrequency } from '@pharmaqms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button } from '../../../components/ui/button';
import { Input, Select, Textarea } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { Modal } from '../../../components/ui/modal';
import { extractErrorMessage } from '../../../lib/api-error';
import {
  createRoomCleaningAmendment,
  fetchRoomCleaningEntries,
  fetchRoomCleaningSchedule,
  upsertRoomCleaningSchedule,
} from '../../../lib/room-api';
import { formatDate, formatDateTime } from '../../../lib/tenant-time';

const FREQUENCY_LABELS: Record<string, string> = {
  per_shift: 'Per shift',
  daily: 'Daily',
  weekly: 'Weekly',
};

// QRX-1: cleaning schedule + digital cleaning-log history, nested in the room detail page.
// Logging a cleaning entry itself happens via the QR-scanned mobile card (SPEC.md §7.4 mobile
// UX); this desktop panel is for schedule configuration and QA/audit review — same split as
// EQP-4/EQP-6's CalibrationPanel/LogbookPanel.
export function RoomCleaningPanel({ roomId }: { roomId: string }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [amendingEntryId, setAmendingEntryId] = useState<string | null>(null);
  const [amendmentNote, setAmendmentNote] = useState('');
  const [didNotTakePlace, setDidNotTakePlace] = useState(false);

  const { data: schedule } = useQuery({
    queryKey: ['room-cleaning-schedule', roomId],
    queryFn: () => fetchRoomCleaningSchedule(roomId),
  });
  const { data: entries } = useQuery({
    queryKey: ['room-cleaning-entries', roomId],
    queryFn: () => fetchRoomCleaningEntries(roomId),
  });

  function invalidate(): void {
    void queryClient.invalidateQueries({ queryKey: ['room-cleaning-schedule', roomId] });
    void queryClient.invalidateQueries({ queryKey: ['room-cleaning-entries', roomId] });
    void queryClient.invalidateQueries({ queryKey: ['room-status-card', roomId] });
    void queryClient.invalidateQueries({ queryKey: ['audit-history', 'Room', roomId] });
  }

  const scheduleMutation = useMutation({
    mutationFn: (input: { routineFrequency: RoomCleaningFrequency; fullCleaningIntervalDays: number; nextRoutineDueDate: string; nextFullDueDate: string }) =>
      upsertRoomCleaningSchedule(roomId, input),
    onSuccess: invalidate,
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to save cleaning schedule.'),
  });

  const amendingEntry = entries?.find((entry) => entry.id === amendingEntryId);

  const amendMutation = useMutation({
    mutationFn: (description: string) => createRoomCleaningAmendment(roomId, amendingEntryId as string, description, didNotTakePlace),
    onSuccess: () => {
      setAmendingEntryId(null);
      setAmendmentNote('');
      setDidNotTakePlace(false);
      invalidate();
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to log the correction.'),
  });

  function handleScheduleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    scheduleMutation.mutate({
      routineFrequency: form.get('routineFrequency') as RoomCleaningFrequency,
      fullCleaningIntervalDays: Number(form.get('fullCleaningIntervalDays')),
      nextRoutineDueDate: String(form.get('nextRoutineDueDate') ?? ''),
      nextFullDueDate: String(form.get('nextFullDueDate') ?? ''),
    });
  }

  return (
    <section className="space-y-4 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
      <h2 className="text-sm font-semibold text-neutral-900">Cleaning schedule &amp; log (QRX-1)</h2>
      {error && <p className="text-sm text-danger-600">{error}</p>}

      <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">Schedule</h3>
        {schedule ? (
          <p className="mt-1 text-sm text-neutral-700">
            Routine: {FREQUENCY_LABELS[schedule.routineFrequency] ?? schedule.routineFrequency} (next due{' '}
            {formatDate(schedule.nextRoutineDueDate)}). Full clean every {schedule.fullCleaningIntervalDays} day(s) (next due{' '}
            {formatDate(schedule.nextFullDueDate)}).
          </p>
        ) : (
          <p className="mt-1 text-sm text-neutral-500">No cleaning schedule configured yet.</p>
        )}

        <form onSubmit={handleScheduleSubmit} className="mt-4 grid gap-4 sm:grid-cols-2">
          <FormField label="Routine cleaning" htmlFor="room-routine-frequency" required>
            <Select id="room-routine-frequency" name="routineFrequency" defaultValue={schedule?.routineFrequency ?? RoomCleaningFrequency.DAILY}>
              <option value={RoomCleaningFrequency.PER_SHIFT}>Per shift</option>
              <option value={RoomCleaningFrequency.DAILY}>Daily</option>
              <option value={RoomCleaningFrequency.WEEKLY}>Weekly</option>
            </Select>
          </FormField>
          <FormField label="Full-clean interval (days)" htmlFor="room-full-interval" required>
            <Input id="room-full-interval" name="fullCleaningIntervalDays" type="number" min={1} required defaultValue={schedule?.fullCleaningIntervalDays} />
          </FormField>
          <FormField label="Next routine due" htmlFor="next-routine-due" required>
            <Input id="next-routine-due" name="nextRoutineDueDate" type="date" required defaultValue={formatDate(schedule?.nextRoutineDueDate, '')} />
          </FormField>
          <FormField label="Next full clean due" htmlFor="next-full-due" required>
            <Input id="next-full-due" name="nextFullDueDate" type="date" required defaultValue={formatDate(schedule?.nextFullDueDate, '')} />
          </FormField>
          <Button type="submit" variant="primary" isLoading={scheduleMutation.isPending} className="justify-self-end sm:col-span-2">
            {schedule ? 'Update schedule' : 'Create schedule'}
          </Button>
        </form>
      </div>

      <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">Cleaning log</h3>
        {!entries || entries.length === 0 ? (
          <p className="mt-1 text-sm text-neutral-500">No cleaning entries yet — logged from the QR scan view.</p>
        ) : (
          <ul className="mt-2 space-y-2 text-sm">
            {entries.map((entry) => (
              <li key={entry.id} className="rounded-md border border-neutral-200 bg-surface px-3 py-2">
                <p className={entry.entryType === 'amendment' ? 'italic text-neutral-700' : 'text-neutral-800'}>
                  <span className="font-medium">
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
                {entry.amendsEntryId && <p className="text-xs text-neutral-400">Corrects entry {entry.amendsEntryId}</p>}
                {entry.entryType !== 'amendment' && (
                  <button type="button" onClick={() => {
                      setDidNotTakePlace(false);
                      setAmendingEntryId(entry.id);
                    }} className="mt-1 text-xs text-neutral-500 hover:underline">
                    Correct this entry
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {amendingEntryId && (
        <Modal title="Correct this entry" description="The original entry is never edited — this logs a new correction note alongside it." onClose={() => setAmendingEntryId(null)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              amendMutation.mutate(amendmentNote);
            }}
            className="space-y-3"
          >
            <FormField label="Correction" htmlFor="room-cleaning-correction" hint="What was wrong, and what is the correction?" required>
              <Textarea id="room-cleaning-correction" value={amendmentNote} onChange={(event) => setAmendmentNote(event.target.value)} required rows={3} />
            </FormField>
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
              <Button type="button" variant="secondary" onClick={() => setAmendingEntryId(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={!amendmentNote.trim()} isLoading={amendMutation.isPending}>
                Log correction
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
