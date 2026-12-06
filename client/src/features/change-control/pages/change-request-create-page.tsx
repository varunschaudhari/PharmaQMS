import { ChangeDuration, ChangeType } from '@pharmaqms/shared';
import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { Input, Select, Textarea } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { PageHeader } from '../../../components/ui/page-header';
import { extractErrorMessage } from '../../../lib/api-error';
import { createChangeRequest } from '../../../lib/quality-api';
import { ChangeLinkPicker, type PendingChangeLink } from '../components/change-link-picker';

const words = (value: string): string => value.replace(/_/g, ' ');

// CHG-1: raise a change request (Draft). Impact assessment starts when it is submitted.
export function ChangeRequestCreatePage() {
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [justification, setJustification] = useState('');
  const [changeType, setChangeType] = useState<ChangeType>(ChangeType.PROCESS);
  const [duration, setDuration] = useState<ChangeDuration>(ChangeDuration.PERMANENT);
  const [proposedImplementationDate, setProposedImplementationDate] = useState('');
  const [links, setLinks] = useState<PendingChangeLink[]>([]);
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: () =>
      createChangeRequest({
        title,
        description,
        justification,
        changeType,
        duration,
        proposedImplementationDate,
        links: links.map(({ entityType, entityId, requalificationRequired }) => ({ entityType, entityId, requalificationRequired })),
      }),
    onSuccess: (change) => navigate(`/quality/change-control/${change.id}`),
    onError: (err) => setError(extractErrorMessage(err) ?? 'The change request could not be created.'),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setError(null);
    createMutation.mutate();
  }

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader backTo={{ to: '/quality/change-control', label: 'Change control' }} title="Raise a change request" />
      <form onSubmit={handleSubmit} className="space-y-4 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
        <FormField label="Title" htmlFor="change-title" required>
          <Input id="change-title" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
        </FormField>
        <FormField label="Description of the change" htmlFor="change-description" required>
          <Textarea id="change-description" required rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />
        </FormField>
        <FormField label="Justification" htmlFor="change-justification" required>
          <Textarea id="change-justification" required rows={3} value={justification} onChange={(e) => setJustification(e.target.value)} />
        </FormField>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <FormField label="Change type" htmlFor="change-type" required>
            <Select id="change-type" value={changeType} onChange={(e) => setChangeType(e.target.value as ChangeType)}>
              {Object.values(ChangeType).map((value) => (
                <option key={value} value={value}>
                  {words(value)}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Duration" htmlFor="change-duration" required>
            <Select id="change-duration" value={duration} onChange={(e) => setDuration(e.target.value as ChangeDuration)}>
              <option value={ChangeDuration.PERMANENT}>Permanent</option>
              <option value={ChangeDuration.TEMPORARY}>Temporary</option>
            </Select>
          </FormField>
          <FormField label="Proposed implementation" htmlFor="change-date" required>
            <Input id="change-date" type="date" required value={proposedImplementationDate} onChange={(e) => setProposedImplementationDate(e.target.value)} />
          </FormField>
        </div>

        <FormField label="Affected records" htmlFor="change-links">
          <div className="space-y-2">
            {links.length > 0 && (
              <ul className="space-y-1 text-sm">
                {links.map((link) => (
                  <li key={`${link.entityType}:${link.entityId}`} className="flex items-center gap-2">
                    <span className="rounded bg-neutral-100 px-2 py-0.5">{link.label}</span>
                    {link.requalificationRequired && <span className="text-xs text-neutral-500">requalification required</span>}
                    <Button type="button" variant="ghost" size="sm" onClick={() => setLinks(links.filter((entry) => entry !== link))}>
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <ChangeLinkPicker
              onAdd={(link) => {
                if (!links.some((entry) => entry.entityType === link.entityType && entry.entityId === link.entityId)) setLinks([...links, link]);
              }}
            />
          </div>
        </FormField>

        {error && <p className="text-sm text-danger-600">{error}</p>}
        <Button type="submit" variant="primary" isLoading={createMutation.isPending}>
          Create draft change request
        </Button>
      </form>
    </div>
  );
}
