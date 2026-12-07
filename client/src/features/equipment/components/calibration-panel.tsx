import { CalibrationDispositionOutcome, CalibrationResult, SignatureMeaning, EquipmentStatus } from '@pharmaqms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button, ButtonLink } from '../../../components/ui/button';
import { Input, Select, Textarea } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { SignatureDialog } from '../../../components/ui/signature-dialog';
import { TwoStepSignDialog } from '../../../components/ui/two-step-sign-dialog';
import { useAuth } from '../../auth/context/auth-context';
import { extractErrorMessage } from '../../../lib/api-error';
import { signaturesQueryKey } from '../../../lib/esign-api';
import { fetchCalibrationAgencies } from '../../../lib/calibration-agency-api';
import {
  dispositionCalibrationRecord,
  fetchCalibrationRecords,
  fetchCalibrationSchedule,
  recordCalibrationResult,
  upsertCalibrationSchedule,
  verifyCalibrationRecord,
} from '../../../lib/equipment-api';
import { formatEnumLabel } from '../../../lib/humanize';
import { formatDate, plantToday } from '../../../lib/tenant-time';

const EDIT_PERMISSION = 'equipment:edit';
const APPROVE_PERMISSION = 'equipment:approve';

// EQP-4/EQP-5: calibration schedule + record management, nested in the equipment detail page.
// Scheduling/recording is gated to equipment:edit (engineering); QA verify/disposition sign-offs
// are gated to equipment:approve — the same split enforced server-side by CalibrationController.
export function CalibrationPanel({
  equipmentId,
  equipmentLabel,
  equipmentStatus,
}: {
  equipmentId: string;
  equipmentLabel?: string;
  equipmentStatus?: EquipmentStatus;
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [signingRecordId, setSigningRecordId] = useState<string | null>(null);
  const [dispositionRecordId, setDispositionRecordId] = useState<string | null>(null);
  // Two-step flow: fill in the outcome/note first, THEN (and only then) the signature dialog
  // appears — never both at once.
  const [dispositionStep, setDispositionStep] = useState<'note' | 'sign'>('note');
  const [dispositionNote, setDispositionNote] = useState('');
  const [dispositionOutcome, setDispositionOutcome] = useState<CalibrationDispositionOutcome>(
    CalibrationDispositionOutcome.RELEASE,
  );

  function closeDispositionDialog(): void {
    setDispositionRecordId(null);
    setDispositionStep('note');
    setDispositionNote('');
    setDispositionOutcome(CalibrationDispositionOutcome.RELEASE);
  }

  const canEdit = user?.permissions.includes(EDIT_PERMISSION) ?? false;
  const canApprove = user?.permissions.includes(APPROVE_PERMISSION) ?? false;

  const { data: schedule } = useQuery({
    queryKey: ['calibration-schedule', equipmentId],
    queryFn: () => fetchCalibrationSchedule(equipmentId),
  });
  const { data: records } = useQuery({
    queryKey: ['calibration-records', equipmentId],
    queryFn: () => fetchCalibrationRecords(equipmentId),
  });
  const failureAwaitingDisposition = (records ?? []).some((record) => record.result === 'fail' && record.status === 'pending_qa_verification');
  // EQP-11: agencies are an opaque picker convenience — the server re-validates agencyId exists.
  const { data: agencies } = useQuery({ queryKey: ['calibration-agencies'], queryFn: fetchCalibrationAgencies });

  function invalidate(): void {
    void queryClient.invalidateQueries({ queryKey: ['calibration-schedule', equipmentId] });
    void queryClient.invalidateQueries({ queryKey: ['calibration-records', equipmentId] });
    void queryClient.invalidateQueries({ queryKey: ['equipment', equipmentId] });
    void queryClient.invalidateQueries({ queryKey: ['audit-history', 'Equipment', equipmentId] });
    void queryClient.invalidateQueries({ queryKey: signaturesQueryKey('Equipment', equipmentId) });
  }

  const scheduleMutation = useMutation({
    mutationFn: (input: {
      frequencyMonths: number;
      parameters: string;
      toleranceClass: string;
      agencyType: 'internal' | 'external';
      agencyName?: string;
      agencyId?: string;
      nextDueDate: string;
    }) => upsertCalibrationSchedule(equipmentId, input),
    onSuccess: invalidate,
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to save calibration schedule.'),
  });

  const recordMutation = useMutation({
    mutationFn: (input: {
      performedDate: string;
      result: 'pass' | 'fail';
      toleranceNotes?: string;
      impactAssessmentNote?: string;
      file: File;
    }) => recordCalibrationResult(equipmentId, input),
    onSuccess: invalidate,
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to record calibration result.'),
  });

  const verifyMutation = useMutation({
    mutationFn: (signingToken: string) => verifyCalibrationRecord(equipmentId, signingRecordId as string, signingToken),
    onSuccess: () => {
      setSigningRecordId(null);
      invalidate();
    },
    onError: (err) => {
      setSigningRecordId(null);
      setError(extractErrorMessage(err) ?? 'Failed to verify calibration record.');
    },
  });

  const dispositionMutation = useMutation({
    mutationFn: (signingToken: string) =>
      dispositionCalibrationRecord(equipmentId, dispositionRecordId as string, {
        signingToken,
        outcome: dispositionOutcome,
        note: dispositionNote,
      }),
    onSuccess: () => {
      closeDispositionDialog();
      invalidate();
    },
    onError: (err) => {
      closeDispositionDialog();
      setError(extractErrorMessage(err) ?? 'Failed to disposition calibration record.');
    },
  });

  function handleScheduleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    scheduleMutation.mutate({
      frequencyMonths: Number(form.get('frequencyMonths')),
      parameters: String(form.get('parameters') ?? ''),
      toleranceClass: String(form.get('toleranceClass') ?? ''),
      agencyType: form.get('agencyType') === 'external' ? 'external' : 'internal',
      agencyName: String(form.get('agencyName') ?? '') || undefined,
      agencyId: String(form.get('agencyId') ?? '') || undefined,
      nextDueDate: String(form.get('nextDueDate') ?? ''),
    });
  }

  function handleRecordSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get('file') as File | null;
    if (!file || file.size === 0) {
      setError('A calibration certificate file is required.');
      return;
    }
    recordMutation.mutate({
      performedDate: String(form.get('performedDate') ?? ''),
      result: form.get('result') === 'fail' ? 'fail' : 'pass',
      toleranceNotes: String(form.get('toleranceNotes') ?? '') || undefined,
      impactAssessmentNote: String(form.get('impactAssessmentNote') ?? '') || undefined,
      file,
    });
    event.currentTarget.reset();
  }

  return (
    <section className="space-y-4 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
      <h2 className="text-sm font-semibold text-neutral-900">Calibration</h2>
      {error && <p className="text-sm text-danger-600">{error}</p>}

      <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">Schedule</h3>
        {schedule ? (
          <p className="mt-1 text-sm text-neutral-700">
            Every {schedule.frequencyMonths} month(s) — {schedule.parameters} ({schedule.toleranceClass}),{' '}
            {schedule.agencyType === 'external' ? schedule.agencyName ?? 'External agency' : 'Internal'}. Next due{' '}
            {formatDate(schedule.nextDueDate)}.
          </p>
        ) : (
          <p className="mt-1 text-sm text-neutral-500">No calibration schedule configured yet.</p>
        )}

        {canEdit && (
          <form onSubmit={handleScheduleSubmit} className="mt-4 grid gap-4 sm:grid-cols-2">
            <FormField label="Frequency (months)" htmlFor="cal-frequency" required>
              <Input id="cal-frequency" name="frequencyMonths" type="number" min={1} required defaultValue={schedule?.frequencyMonths} />
            </FormField>
            <FormField label="Tolerance class" htmlFor="cal-tolerance" required>
              <Input id="cal-tolerance" name="toleranceClass" required defaultValue={schedule?.toleranceClass} />
            </FormField>
            <div className="sm:col-span-2">
              <FormField label="Parameters" htmlFor="cal-parameters" required>
                <Input id="cal-parameters" name="parameters" required defaultValue={schedule?.parameters} />
              </FormField>
            </div>
            <FormField label="Agency type" htmlFor="cal-agency-type">
              <Select id="cal-agency-type" name="agencyType" defaultValue={schedule?.agencyType ?? 'internal'}>
                <option value="internal">Internal</option>
                <option value="external">External</option>
              </Select>
            </FormField>
            <FormField label="Agency name" htmlFor="cal-agency-name" hint="Free text, if external.">
              <Input id="cal-agency-name" name="agencyName" defaultValue={schedule?.agencyName ?? ''} />
            </FormField>
            <FormField label="Calibration agency" htmlFor="cal-agency-id" hint="Optional link to the agency master record.">
              <Select id="cal-agency-id" name="agencyId" defaultValue={schedule?.agencyId ?? ''}>
                <option value="">No linked agency master record</option>
                {(agencies ?? []).map((agency) => (
                  <option key={agency.id} value={agency.id}>
                    {agency.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="Next due date" htmlFor="cal-next-due" required>
              <Input id="cal-next-due" name="nextDueDate" type="date" required defaultValue={formatDate(schedule?.nextDueDate, '')} />
            </FormField>
            <Button type="submit" variant="primary" isLoading={scheduleMutation.isPending} className="justify-self-end sm:col-span-2">
              {schedule ? 'Update schedule' : 'Create schedule'}
            </Button>
          </form>
        )}
      </div>

      {canEdit && (
        <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">Record a calibration result</h3>
          <form onSubmit={handleRecordSubmit} className="mt-4 grid gap-4 sm:grid-cols-2">
            <FormField label="Performed date" htmlFor="cal-performed" required>
              {/* EQP-4: a calibration cannot be dated after today at the plant (the server refuses it). */}
              <Input id="cal-performed" name="performedDate" type="date" required max={plantToday()} />
            </FormField>
            <FormField label="Result" htmlFor="cal-result" required>
              <Select id="cal-result" name="result">
                <option value={CalibrationResult.PASS}>Pass</option>
                <option value={CalibrationResult.FAIL}>Fail (out-of-tolerance)</option>
              </Select>
            </FormField>
            <div className="sm:col-span-2">
              <FormField label="Tolerance notes" htmlFor="cal-tolerance-notes" hint="Optional.">
                <Input id="cal-tolerance-notes" name="toleranceNotes" />
              </FormField>
            </div>
            <div className="sm:col-span-2">
              <FormField label="Impact assessment" htmlFor="cal-impact" hint="Required if the result is Fail.">
                <Textarea id="cal-impact" name="impactAssessmentNote" rows={2} />
              </FormField>
            </div>
            <div className="sm:col-span-2">
              <FormField label="Calibration certificate" htmlFor="cal-certificate" required>
                <input id="cal-certificate" name="file" type="file" required className="block w-full" />
              </FormField>
            </div>
            <Button type="submit" variant="primary" isLoading={recordMutation.isPending} className="justify-self-end sm:col-span-2">
              Record result
            </Button>
          </form>
        </div>
      )}

      <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">Records</h3>
        {!records || records.length === 0 ? (
          <p className="mt-1 text-sm text-neutral-500">No calibration records yet.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {records.map((record) => (
              <li key={record.id} className="rounded-md border border-neutral-200 bg-surface px-3 py-2 text-sm">
                <p>
                  {formatDate(record.performedDate)} —{' '}
                  <span className={record.result === 'fail' ? 'font-semibold text-danger-600' : 'font-medium text-success-700'}>
                    {record.result.toUpperCase()}
                  </span>{' '}
                  — {formatEnumLabel(record.status)}
                </p>
                {record.impactAssessmentNote && <p className="text-xs text-neutral-600">Impact: {record.impactAssessmentNote}</p>}
                {/* EQP-4/EQP-5: QA's sign-off is a second person's check — never by whoever recorded the result. */}
                {canApprove && record.status === 'pending_qa_verification' && record.recordedByUserId === user?.userId && (
                  <p className="mt-1 text-xs text-neutral-600">You recorded this calibration, so another user must verify or disposition it.</p>
                )}
                {canApprove && record.result === 'pass' && record.status === 'pending_qa_verification' && record.recordedByUserId !== user?.userId && (
                  <>
                    <Button type="button" variant="secondary" size="sm" className="mt-1" onClick={() => setSigningRecordId(record.id)}>
                      QA verify
                    </Button>
                    {/* EQP-5: verifying a pass is how QA brings quarantined equipment back. */}
                    {equipmentStatus === EquipmentStatus.DO_NOT_USE && (
                      <p className="mt-1 text-xs text-neutral-600">
                        {failureAwaitingDisposition
                          ? 'The equipment stays Do Not Use until the failed result below is dispositioned.'
                          : 'Verifying this passing calibration also releases the equipment from Do Not Use.'}
                      </p>
                    )}
                  </>
                )}
                {canApprove && record.result === 'fail' && record.status === 'pending_qa_verification' && record.recordedByUserId !== user?.userId && (
                  <Button type="button" variant="secondary" size="sm" className="mt-1 border-danger-300 text-danger-700" onClick={() => setDispositionRecordId(record.id)}>
                    QA disposition
                  </Button>
                )}
                {/* DEV-8: a failed / out-of-tolerance calibration offers "Raise deviation", pre-filled
                    with this equipment and linked to the calibration record. */}
                {record.result === 'fail' && (
                  <ButtonLink
                    to={`/quality/deviations/new?equipmentId=${equipmentId}&calibrationRecordId=${record.id}&linkLabel=${encodeURIComponent(equipmentLabel ?? 'Equipment')}`}
                    variant="secondary"
                    size="sm"
                    className="ml-2 mt-1"
                  >
                    Raise deviation
                  </ButtonLink>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {signingRecordId && (
        <SignatureDialog
          meaning={SignatureMeaning.VERIFIED_BY}
          onSign={async (token) => {
            await verifyMutation.mutateAsync(token);
          }}
          onCancel={() => setSigningRecordId(null)}
        />
      )}

      {dispositionRecordId && (
        <TwoStepSignDialog
          step={dispositionStep}
          onStepChange={setDispositionStep}
          title="QA Disposition"
          meaning={SignatureMeaning.QA_DISPOSITION}
          noteValid={Boolean(dispositionNote.trim())}
          onSign={async (token) => {
            await dispositionMutation.mutateAsync(token);
          }}
          onCancel={closeDispositionDialog}
        >
          <FormField label="Outcome" htmlFor="cal-disposition-outcome" required>
            <Select id="cal-disposition-outcome" value={dispositionOutcome} onChange={(event) => setDispositionOutcome(event.target.value as CalibrationDispositionOutcome)}>
              <option value={CalibrationDispositionOutcome.RELEASE}>Release — return to Active</option>
              <option value={CalibrationDispositionOutcome.RETAIN_DO_NOT_USE}>Retain — keep Do Not Use</option>
            </Select>
          </FormField>
          <FormField label="Disposition note" htmlFor="cal-disposition-note" required>
            <Textarea id="cal-disposition-note" value={dispositionNote} onChange={(event) => setDispositionNote(event.target.value)} rows={3} />
          </FormField>
        </TwoStepSignDialog>
      )}
    </section>
  );
}
