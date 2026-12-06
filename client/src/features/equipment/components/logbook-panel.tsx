import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '../../../components/ui/button';
import { Textarea } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { Modal } from '../../../components/ui/modal';
import { extractErrorMessage } from '../../../lib/api-error';
import { createLogbookAmendment, fetchLogbook, openLogbookPhoto } from '../../../lib/equipment-api';
import { formatDateTime } from '../../../lib/tenant-time';

const ENTRY_TYPE_LABELS: Record<string, string> = {
  usage_start: 'Usage started',
  usage_stop: 'Usage stopped',
  cleaning: 'Cleaning',
  breakdown: 'Breakdown reported',
  amendment: 'Correction',
};

// EQP-6: read view of the full digital logbook — logging itself happens via the QR-scanned
// mobile card (SPEC.md §7.3 mobile UX); this desktop panel is for QA/audit review.
export function LogbookPanel({ equipmentId }: { equipmentId: string }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [amendingEntryId, setAmendingEntryId] = useState<string | null>(null);
  const [amendmentNote, setAmendmentNote] = useState('');

  const { data: entries } = useQuery({
    queryKey: ['logbook', equipmentId],
    queryFn: () => fetchLogbook(equipmentId),
  });

  const amendMutation = useMutation({
    mutationFn: (description: string) => createLogbookAmendment(equipmentId, amendingEntryId as string, description),
    onSuccess: () => {
      setAmendingEntryId(null);
      setAmendmentNote('');
      void queryClient.invalidateQueries({ queryKey: ['logbook', equipmentId] });
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to log the correction.'),
  });

  return (
    <section className="space-y-3 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
      <h2 className="text-sm font-semibold text-neutral-900">Digital logbook</h2>
      {error && <p className="text-sm text-danger-600">{error}</p>}

      {!entries || entries.length === 0 ? (
        <p className="text-sm text-neutral-500">No logbook entries yet.</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {entries.map((entry) => (
            <li key={entry.id} className="rounded-md border border-neutral-200 bg-surface px-3 py-2">
              <p className={entry.entryType === 'amendment' ? 'italic text-neutral-700' : 'text-neutral-800'}>
                <span className="font-medium">{ENTRY_TYPE_LABELS[entry.entryType] ?? entry.entryType}</span>
                {' — '}
                {entry.performedByUserFullName} ({formatDateTime(entry.occurredAt)})
              </p>
              {entry.productBatchRef && <p className="text-xs text-neutral-500">Batch/product: {entry.productBatchRef}</p>}
              {entry.cleaningType && <p className="text-xs text-neutral-500">Type: {entry.cleaningType}</p>}
              {entry.description && <p className="text-xs text-neutral-500">{entry.description}</p>}
              {entry.amendsEntryId && <p className="text-xs text-neutral-400">Corrects entry {entry.amendsEntryId}</p>}
              <div className="mt-1 flex gap-2">
                {entry.photoFileName && (
                  <button type="button" onClick={() => void openLogbookPhoto(equipmentId, entry.id)} className="text-xs text-neutral-500 hover:underline">
                    View photo
                  </button>
                )}
                {entry.entryType !== 'amendment' && (
                  <button type="button" onClick={() => setAmendingEntryId(entry.id)} className="text-xs text-neutral-500 hover:underline">
                    Correct this entry
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {amendingEntryId && (
        <Modal title="Correct this entry" description="The original entry is never edited — this logs a new correction note alongside it." onClose={() => setAmendingEntryId(null)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              amendMutation.mutate(amendmentNote);
            }}
            className="space-y-3"
          >
            <FormField label="Correction" htmlFor="logbook-correction" hint="What was wrong, and what is the correction?" required>
              <Textarea id="logbook-correction" value={amendmentNote} onChange={(event) => setAmendmentNote(event.target.value)} required rows={3} />
            </FormField>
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
