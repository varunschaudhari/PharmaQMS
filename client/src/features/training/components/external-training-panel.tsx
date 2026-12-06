import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button } from '../../../components/ui/button';
import { extractErrorMessage } from '../../../lib/api-error';
import {
  fetchExternalTrainingRecords,
  openExternalTrainingCertificate,
  recordExternalTraining,
} from '../../../lib/training-api';
import { useAuth } from '../../auth/context/auth-context';
import { formatDate } from '../../../lib/tenant-time';

const EDIT_PERMISSION = 'training:edit';

// TRN-7: classroom/external training records (inductions, external GMP trainings) — manual entry,
// no e-signature (SPEC's one-line requirement never mentions one, same reading applied to EQP-8's
// qualification recording), gated on training:edit same as everywhere else "QA manually enters an
// event" appears in this app.
export function ExternalTrainingPanel({ userId }: { userId: string }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const canEdit = user?.permissions.includes(EDIT_PERMISSION) ?? false;

  const { data: records } = useQuery({
    queryKey: ['external-training-records', userId],
    queryFn: () => fetchExternalTrainingRecords(userId),
  });

  const recordMutation = useMutation({
    mutationFn: (input: Parameters<typeof recordExternalTraining>[1]) => recordExternalTraining(userId, input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['external-training-records', userId] }),
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to record the training event.'),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    // Read the file input directly from the DOM rather than via FormData.get() — file-input
    // serialization through a FormData built from a form element is inconsistent across
    // test/runtime environments, same reasoning as QualificationPanel's handleSubmit.
    const certificate = (formEl.elements.namedItem('certificate') as HTMLInputElement | null)?.files?.[0] ?? null;
    if (!certificate || certificate.size === 0) {
      setError('A certificate file is required.');
      return;
    }
    recordMutation.mutate({
      title: String(form.get('title') ?? ''),
      trainingProvider: String(form.get('trainingProvider') ?? ''),
      trainingDate: String(form.get('trainingDate') ?? ''),
      notes: String(form.get('notes') ?? '') || undefined,
      certificate,
    });
    formEl.reset();
  }

  return (
    <section className="space-y-4 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
      <h2 className="text-sm font-semibold text-neutral-900">Classroom and external training</h2>
      {error && <p className="text-sm text-danger-600">{error}</p>}

      {canEdit && (
        <form onSubmit={handleSubmit} className="grid grid-cols-2 gap-2 rounded-lg border border-neutral-200 bg-neutral-50 p-4 text-sm">
          <input name="title" placeholder="Title (e.g. GMP Induction Training)" required className="col-span-2 rounded-md border border-neutral-300 px-3 py-2 shadow-sm" />
          <input name="trainingProvider" placeholder="Provider / institute" required className="rounded-md border border-neutral-300 px-3 py-2 shadow-sm" />
          <input name="trainingDate" aria-label="Training date" type="date" required className="rounded-md border border-neutral-300 px-3 py-2 shadow-sm" />
          <input name="notes" placeholder="Notes (optional)" className="col-span-2 rounded-md border border-neutral-300 px-3 py-2 shadow-sm" />
          <label className="col-span-2 text-xs text-neutral-500">
            Certificate (required)
            {/* Not HTML-`required`: file-input constraint validation is unreliable across
                environments; the mandatory check is enforced in handleSubmit above instead. */}
            <input name="certificate" type="file" className="mt-1 block w-full text-xs" />
          </label>
          <Button type="submit" variant="primary" isLoading={recordMutation.isPending} className="col-span-2 justify-self-end">
            Record training event
          </Button>
        </form>
      )}

      {!records || records.length === 0 ? (
        <p className="text-sm text-neutral-500">No classroom/external training recorded.</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {records.map((record) => (
            <li key={record.id} className="rounded-md border border-neutral-200 bg-surface px-3 py-2">
              <p>
                <span className="font-medium">{record.title}</span> — {record.trainingProvider} — {formatDate(record.trainingDate)}
              </p>
              {record.notes && <p className="text-xs text-neutral-500">{record.notes}</p>}
              <button
                type="button"
                onClick={() => void openExternalTrainingCertificate(userId, record.id)}
                className="mt-1 text-xs text-neutral-500 hover:underline"
              >
                View certificate
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
