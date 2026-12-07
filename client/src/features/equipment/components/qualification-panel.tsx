import { QualificationResult, QualificationType } from '@pharmaqms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button } from '../../../components/ui/button';
import { Input, Select } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { Modal } from '../../../components/ui/modal';
import { useAuth } from '../../auth/context/auth-context';
import { extractErrorMessage } from '../../../lib/api-error';
import {
  attachQualificationReport,
  fetchQualificationRecords,
  openQualificationFile,
  recordQualification,
} from '../../../lib/equipment-api';
import { formatDate, plantToday } from '../../../lib/tenant-time';

const EDIT_PERMISSION = 'equipment:edit';

// EQP-8: qualification records (IQ/OQ/PQ/REQUALIFICATION). No e-signature — SPEC's one-line
// EQP-8 requirement never mentions one (unlike EQP-4/9) — so this is a plain permission-gated
// (equipment:edit) form, same as calibration recording.
export function QualificationPanel({ equipmentId }: { equipmentId: string }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [attachingRecordId, setAttachingRecordId] = useState<string | null>(null);

  const canEdit = user?.permissions.includes(EDIT_PERMISSION) ?? false;

  const { data: records } = useQuery({
    queryKey: ['qualification-records', equipmentId],
    queryFn: () => fetchQualificationRecords(equipmentId),
  });

  function invalidate(): void {
    void queryClient.invalidateQueries({ queryKey: ['qualification-records', equipmentId] });
    void queryClient.invalidateQueries({ queryKey: ['equipment-status-card', equipmentId] });
  }

  const recordMutation = useMutation({
    mutationFn: (input: Parameters<typeof recordQualification>[1]) => recordQualification(equipmentId, input),
    onSuccess: invalidate,
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to record qualification.'),
  });

  const attachReportMutation = useMutation({
    mutationFn: (report: File) => attachQualificationReport(equipmentId, attachingRecordId as string, report),
    onSuccess: () => {
      setAttachingRecordId(null);
      invalidate();
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to attach report.'),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    // Read file inputs directly from the DOM rather than via FormData.get() — file-input
    // serialization through a FormData built from a form element is inconsistent across test/
    // runtime environments, while `.files` on the element itself is always reliable.
    const protocol = (formEl.elements.namedItem('protocol') as HTMLInputElement | null)?.files?.[0] ?? null;
    if (!protocol || protocol.size === 0) {
      setError('A protocol file is required.');
      return;
    }
    const report = (formEl.elements.namedItem('report') as HTMLInputElement | null)?.files?.[0] ?? null;
    const frequency = String(form.get('requalificationFrequencyMonths') ?? '');
    recordMutation.mutate({
      qualificationType: form.get('qualificationType') as QualificationType,
      performedDate: String(form.get('performedDate') ?? ''),
      result: form.get('result') as QualificationResult,
      notes: String(form.get('notes') ?? '') || undefined,
      requalificationFrequencyMonths: frequency ? Number(frequency) : undefined,
      protocol,
      report: report && report.size > 0 ? report : undefined,
    });
    formEl.reset();
  }

  function handleAttachReportSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const report = (event.currentTarget.elements.namedItem('report') as HTMLInputElement | null)?.files?.[0] ?? null;
    if (!report || report.size === 0) {
      setError('A report file is required.');
      return;
    }
    attachReportMutation.mutate(report);
  }

  return (
    <section className="space-y-4 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
      <h2 className="text-sm font-semibold text-neutral-900">Qualification</h2>
      {error && <p className="text-sm text-danger-600">{error}</p>}

      {canEdit && (
        <form onSubmit={handleSubmit} className="grid gap-4 rounded-lg border border-neutral-200 bg-neutral-50 p-4 sm:grid-cols-2">
          <FormField label="Qualification type" htmlFor="qual-type" required>
            <Select id="qual-type" name="qualificationType">
              <option value={QualificationType.IQ}>IQ</option>
              <option value={QualificationType.OQ}>OQ</option>
              <option value={QualificationType.PQ}>PQ</option>
              <option value={QualificationType.REQUALIFICATION}>Requalification</option>
            </Select>
          </FormField>
          <FormField label="Result" htmlFor="qual-result" required>
            <Select id="qual-result" name="result">
              <option value={QualificationResult.PASS}>Pass</option>
              <option value={QualificationResult.FAIL}>Fail</option>
            </Select>
          </FormField>
          <FormField label="Performed date" htmlFor="qual-performed" required>
            {/* EQP-8: a qualification cannot be dated after today at the plant (the server refuses it). */}
            <Input id="qual-performed" name="performedDate" type="date" required max={plantToday()} />
          </FormField>
          <FormField label="Requalification frequency (months)" htmlFor="qual-frequency" hint="PQ only.">
            <Input id="qual-frequency" name="requalificationFrequencyMonths" type="number" min={1} />
          </FormField>
          <div className="sm:col-span-2">
            <FormField label="Notes" htmlFor="qual-notes" hint="Optional.">
              <Input id="qual-notes" name="notes" />
            </FormField>
          </div>
          {/* Not HTML-`required`: file-input constraint validation is unreliable across
              environments; the mandatory check is enforced in handleSubmit below instead. */}
          <FormField label="Protocol" htmlFor="qual-protocol" required>
            <input id="qual-protocol" name="protocol" type="file" className="block w-full" />
          </FormField>
          <FormField label="Report" htmlFor="qual-report" hint="Optional — can be attached later.">
            <input id="qual-report" name="report" type="file" className="block w-full" />
          </FormField>
          <Button type="submit" variant="primary" isLoading={recordMutation.isPending} className="justify-self-end sm:col-span-2">
            Record qualification
          </Button>
        </form>
      )}

      {!records || records.length === 0 ? (
        <p className="text-sm text-neutral-500">No qualification records yet.</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {records.map((record) => (
            <li key={record.id} className="rounded-md border border-neutral-200 bg-surface px-3 py-2">
              <p>
                <span className="font-medium uppercase">{record.qualificationType}</span> — {formatDate(record.performedDate)} —{' '}
                <span className={record.result === 'fail' ? 'font-semibold text-danger-600' : 'text-success-700'}>{record.result.toUpperCase()}</span>
              </p>
              {record.notes && <p className="text-xs text-neutral-500">{record.notes}</p>}
              {record.requalificationFrequencyMonths && <p className="text-xs text-neutral-500">Requalification every {record.requalificationFrequencyMonths} month(s)</p>}
              <div className="mt-1 flex gap-2">
                <button type="button" onClick={() => void openQualificationFile(equipmentId, record.id, 'protocol')} className="text-xs text-neutral-500 hover:underline">
                  View protocol
                </button>
                {record.reportFileName ? (
                  <button type="button" onClick={() => void openQualificationFile(equipmentId, record.id, 'report')} className="text-xs text-neutral-500 hover:underline">
                    View report
                  </button>
                ) : (
                  canEdit && (
                    <button type="button" onClick={() => setAttachingRecordId(record.id)} className="text-xs text-neutral-500 hover:underline">
                      Attach report
                    </button>
                  )
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {attachingRecordId && (
        <Modal title="Attach qualification report" onClose={() => setAttachingRecordId(null)}>
          <form onSubmit={handleAttachReportSubmit} className="space-y-3">
            <FormField label="Report file" htmlFor="qual-attach-report" required>
              <input id="qual-attach-report" name="report" type="file" className="block w-full" />
            </FormField>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setAttachingRecordId(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" isLoading={attachReportMutation.isPending}>
                Attach
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
