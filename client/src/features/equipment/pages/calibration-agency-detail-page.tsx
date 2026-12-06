import { CalibrationAgencyStatus, type UpdateCalibrationAgencyRequest } from '@pharmaqms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { Card, CardHeader } from '../../../components/ui/card';
import { ChangeReasonDialog } from '../../../components/ui/change-reason-dialog';
import { Input } from '../../../components/ui/form-controls';
import { HistoryTab } from '../../../components/ui/history-tab';
import { PageHeader } from '../../../components/ui/page-header';
import { extractErrorMessage } from '../../../lib/api-error';
import {
  fetchCalibrationAgency,
  openCalibrationAgencyCertificate,
  transitionCalibrationAgencyStatus,
  updateCalibrationAgency,
  uploadCalibrationAgencyCertificate,
} from '../../../lib/calibration-agency-api';
import { CALIBRATION_AGENCY_STATUS_TONE, toneFor } from '../../../lib/status-tone';
import { formatDate } from '../../../lib/tenant-time';

// EQP-11: calibration agency detail — metadata edit, status transition (reversible), accreditation
// certificate uploads/downloads, and the mandatory HistoryTab.
export function CalibrationAgencyDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  // SPEC.md §5.1: every edit / status change waits here until a reason is given.
  const [pending, setPending] = useState<PendingAgencyChange | null>(null);

  const { data: agency, isLoading } = useQuery({
    queryKey: ['calibration-agency', id],
    queryFn: () => fetchCalibrationAgency(id as string),
    enabled: Boolean(id),
  });

  function invalidate(): void {
    void queryClient.invalidateQueries({ queryKey: ['calibration-agency', id] });
    void queryClient.invalidateQueries({ queryKey: ['audit-history', 'CalibrationAgency', id] });
  }

  const updateMutation = useMutation({
    mutationFn: (payload: UpdateCalibrationAgencyRequest) => updateCalibrationAgency(id as string, payload),
    onSuccess: invalidate,
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to update agency.'),
  });

  const statusMutation = useMutation({
    mutationFn: ({ status, reason }: { status: CalibrationAgencyStatus; reason: string }) => transitionCalibrationAgencyStatus(id as string, status, reason),
    onSuccess: invalidate,
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to change status.'),
  });

  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadCalibrationAgencyCertificate(id as string, file),
    onSuccess: invalidate,
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to upload certificate.'),
  });

  function handleAccreditationSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending({
      kind: 'update',
      title: 'Update accreditation',
      payload: {
        accreditationNumber: String(form.get('accreditationNumber') ?? ''),
        accreditationValidUntil: String(form.get('accreditationValidUntil') ?? ''),
      },
    });
  }

  function handleCertificateSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    // Read .files directly off the input rather than via `new FormData(form).get('file')` —
    // the latter unreliably returns null in jsdom/vitest even after user.upload() correctly sets
    // the input's .files (same workaround EQP-8's qualification form needed).
    const fileInput = event.currentTarget.elements.namedItem('file') as HTMLInputElement | null;
    const file = fileInput?.files?.[0];
    if (!file || file.size === 0) {
      setError('A certificate file is required.');
      return;
    }
    uploadMutation.mutate(file);
    event.currentTarget.reset();
  }

  if (isLoading || !agency) {
    return <p className="text-sm text-neutral-500">Loading…</p>;
  }

  const expired = agency.accreditationValidUntil !== null && new Date(agency.accreditationValidUntil) < new Date();

  return (
    <div className="space-y-6">
      <PageHeader
        backTo={{ to: '/equipment/calibration-agencies', label: 'Calibration Agencies' }}
        eyebrow={toneFor(CALIBRATION_AGENCY_STATUS_TONE, agency.status).label}
        title={agency.name}
        description={`${agency.contactName ?? '—'} ${agency.contactEmail ? `— ${agency.contactEmail}` : ''} ${agency.contactPhone ? `— ${agency.contactPhone}` : ''}`}
      />

      {error && <p className="text-sm text-danger-600">{error}</p>}

      {expired && (
        <div className="rounded-md border border-danger-300 bg-danger-50 p-3 text-sm font-medium text-danger-700">
          Accreditation expired {formatDate(agency.accreditationValidUntil)} — this is a warning only; recording calibrations remains possible, but is audited while this flag is present.
        </div>
      )}

      <Card>
        <CardHeader title="Accreditation" />
        <form onSubmit={handleAccreditationSubmit} className="mt-2 grid grid-cols-2 gap-2 text-sm">
          <Input name="accreditationNumber" placeholder="Accreditation no." defaultValue={agency.accreditationNumber ?? ''} />
          <Input name="accreditationValidUntil" type="date" defaultValue={formatDate(agency.accreditationValidUntil, '')} />
          <Button type="submit" variant="primary" isLoading={updateMutation.isPending} className="col-span-2 justify-self-end">
            Save
          </Button>
        </form>
      </Card>

      <Card>
        <CardHeader title="Status" />
        <div className="mt-2 flex gap-2">
          {agency.status === CalibrationAgencyStatus.ACTIVE ? (
            <Button type="button" variant="secondary" onClick={() => setPending({ kind: 'status', title: 'Suspend agency', status: CalibrationAgencyStatus.SUSPENDED })} isLoading={statusMutation.isPending}>
              Suspend
            </Button>
          ) : (
            <Button type="button" variant="secondary" onClick={() => setPending({ kind: 'status', title: 'Reactivate agency', status: CalibrationAgencyStatus.ACTIVE })} isLoading={statusMutation.isPending}>
              Reactivate
            </Button>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader title="Accreditation certificates" />
        {agency.certificates.length === 0 ? (
          <p className="mt-1 text-sm text-neutral-500">No certificates uploaded yet.</p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm">
            {agency.certificates.map((certificate) => (
              <li key={certificate.id}>
                <button type="button" onClick={() => void openCalibrationAgencyCertificate(agency.id, certificate.id)} className="text-neutral-600 hover:underline">
                  {certificate.fileName}
                </button>
                <span className="ml-2 text-xs text-neutral-400">{formatDate(certificate.uploadedAt)}</span>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={handleCertificateSubmit} className="mt-3 flex items-center gap-2">
          <input name="file" type="file" accept="application/pdf,image/jpeg,image/png" className="text-xs" />
          <Button type="submit" variant="secondary" isLoading={uploadMutation.isPending}>
            Upload certificate
          </Button>
        </form>
      </Card>

      <Card>
        <HistoryTab entityType="CalibrationAgency" entityId={agency.id} />
      </Card>

      {pending && (
        <ChangeReasonDialog
          title={pending.title}
          confirmLabel="Confirm change"
          onCancel={() => setPending(null)}
          onConfirm={async (reason) => {
            if (pending.kind === 'update') {
              await updateMutation.mutateAsync({ ...pending.payload, reason });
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

type PendingAgencyChange =
  | { kind: 'update'; title: string; payload: Omit<UpdateCalibrationAgencyRequest, 'reason'> }
  | { kind: 'status'; title: string; status: CalibrationAgencyStatus };
