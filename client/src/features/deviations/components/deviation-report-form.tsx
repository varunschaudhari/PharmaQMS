import { DeviationType, type DeviationData, type QualityDocumentVersionData, type QualityLinkEntityType } from '@pharmaqms/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button } from '../../../components/ui/button';
import { Input, Select, Textarea } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { extractErrorMessage } from '../../../lib/api-error';
import { createDeviation, fetchQualityLookups } from '../../../lib/quality-api';
import { plantLocalInputToUtcIso } from '../../../lib/tenant-time';
import { useAuth } from '../../auth/context/auth-context';
import { DocumentVersionPicker } from './document-version-picker';

export interface PrefilledLink {
  entityType: QualityLinkEntityType;
  entityId: string;
  label: string;
}

const LINK_FIELD: Record<QualityLinkEntityType, 'equipmentId' | 'roomId' | 'materialLotId'> = {
  Equipment: 'equipmentId',
  Room: 'roomId',
  MaterialLot: 'materialLotId',
};

// DEV-1 / DEV-2 / DEV-8: one report form for the desktop page, the shop-floor scan flow and the
// calibration hand-off. A scanned or calibration-linked entity arrives pre-filled and read-only.
// The occurrence time is entered as plant-local wall time and sent as UTC (Iron Rule 6).
export function DeviationReportForm({
  link,
  calibrationRecordId,
  allowDraft = true,
  onCreated,
}: {
  link?: PrefilledLink;
  calibrationRecordId?: string;
  allowDraft?: boolean;
  onCreated: (deviation: DeviationData) => void;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<DeviationType>(DeviationType.UNPLANNED);
  const [occurredAt, setOccurredAt] = useState('');
  const [discoveredOn, setDiscoveredOn] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [productBatchRef, setProductBatchRef] = useState('');
  const [documentVersion, setDocumentVersion] = useState<QualityDocumentVersionData | null>(null);
  const { user } = useAuth();
  // DEV-1: the optional document link is offered to people who can see documents.
  const canPickDocument = user?.permissions.includes('documents:view') ?? false;
  const [error, setError] = useState<string | null>(null);

  const { data: lookups } = useQuery({ queryKey: ['quality-lookups'], queryFn: fetchQualityLookups });

  const createMutation = useMutation({
    mutationFn: (saveAsDraft: boolean) =>
      createDeviation({
        title,
        description,
        type,
        occurredAt: plantLocalInputToUtcIso(occurredAt),
        discoveredOn,
        departmentId: departmentId || undefined,
        productBatchRef: productBatchRef || undefined,
        ...(documentVersion ? { documentVersionId: documentVersion.versionId } : {}),
        ...(link ? { [LINK_FIELD[link.entityType]]: link.entityId } : {}),
        ...(calibrationRecordId ? { calibrationRecordId } : {}),
        saveAsDraft,
      }),
    onSuccess: onCreated,
    onError: (err) => setError(extractErrorMessage(err) ?? 'The deviation could not be reported.'),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setError(null);
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    createMutation.mutate(submitter?.value === 'draft');
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {link && (
        <p className="rounded bg-neutral-100 px-3 py-2 text-sm text-neutral-700">
          About: <strong>{link.label}</strong>
          {calibrationRecordId ? ' — raised from a failed calibration' : ''}
        </p>
      )}

      <FormField label="Title" htmlFor="deviation-title" required>
        <Input id="deviation-title" required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} />
      </FormField>

      <FormField label="What happened" htmlFor="deviation-description" required>
        <Textarea id="deviation-description" required rows={4} value={description} onChange={(event) => setDescription(event.target.value)} />
      </FormField>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField label="Occurred at (plant time)" htmlFor="deviation-occurred" required>
          <Input id="deviation-occurred" type="datetime-local" required value={occurredAt} onChange={(event) => setOccurredAt(event.target.value)} />
        </FormField>
        <FormField label="Discovered on" htmlFor="deviation-discovered" required>
          <Input id="deviation-discovered" type="date" required value={discoveredOn} onChange={(event) => setDiscoveredOn(event.target.value)} />
        </FormField>
        <FormField label="Type" htmlFor="deviation-type">
          <Select id="deviation-type" value={type} onChange={(event) => setType(event.target.value as DeviationType)}>
            <option value={DeviationType.UNPLANNED}>Unplanned</option>
            <option value={DeviationType.PLANNED}>Planned</option>
          </Select>
        </FormField>
        <FormField label="Department" htmlFor="deviation-department">
          <Select id="deviation-department" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>
            <option value="">—</option>
            {(lookups?.departments ?? []).map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </Select>
        </FormField>
      </div>

      <FormField label="Product / batch reference" htmlFor="deviation-batch">
        <Input id="deviation-batch" maxLength={200} value={productBatchRef} onChange={(event) => setProductBatchRef(event.target.value)} />
      </FormField>

      {canPickDocument && (
        <FormField label="Related document (optional)" htmlFor="deviation-document" hint="The procedure or specification this deviation is against.">
          <DocumentVersionPicker id="deviation-document" value={documentVersion} onChange={setDocumentVersion} />
        </FormField>
      )}

      {error && <p className="text-sm text-danger-600">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" value="log" variant="primary" isLoading={createMutation.isPending}>
          Report deviation
        </Button>
        {allowDraft && (
          <Button type="submit" value="draft" variant="secondary" disabled={createMutation.isPending}>
            Save as draft
          </Button>
        )}
      </div>
    </form>
  );
}
