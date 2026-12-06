import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { PageHeader } from '../../../components/ui/page-header';
import { extractErrorMessage } from '../../../lib/api-error';
import { createCalibrationAgency } from '../../../lib/calibration-agency-api';

// EQP-11: new external calibration agency record.
export function CalibrationAgencyCreatePage() {
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [accreditationNumber, setAccreditationNumber] = useState('');
  const [accreditationValidUntil, setAccreditationValidUntil] = useState('');
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: () =>
      createCalibrationAgency({
        name,
        contactName: contactName || undefined,
        contactEmail: contactEmail || undefined,
        contactPhone: contactPhone || undefined,
        accreditationNumber: accreditationNumber || undefined,
        accreditationValidUntil: accreditationValidUntil || undefined,
      }),
    onSuccess: (agency) => navigate(`/equipment/calibration-agencies/${agency.id}`),
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to create calibration agency.'),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    createMutation.mutate();
  }

  return (
    <div className="max-w-lg space-y-6">
      <PageHeader backTo={{ to: '/equipment/calibration-agencies', label: 'Calibration Agencies' }} title="New calibration agency" />
      <form onSubmit={handleSubmit} className="space-y-4 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
        <FormField label="Name" htmlFor="agency-name" required>
          <Input id="agency-name" required value={name} onChange={(event) => setName(event.target.value)} />
        </FormField>

        <div className="grid grid-cols-2 gap-3">
          <FormField label="Contact name" htmlFor="agency-contact-name">
            <Input id="agency-contact-name" value={contactName} onChange={(event) => setContactName(event.target.value)} />
          </FormField>
          <FormField label="Contact phone" htmlFor="agency-contact-phone">
            <Input id="agency-contact-phone" value={contactPhone} onChange={(event) => setContactPhone(event.target.value)} />
          </FormField>
        </div>

        <FormField label="Contact email" htmlFor="agency-contact-email">
          <Input id="agency-contact-email" type="email" value={contactEmail} onChange={(event) => setContactEmail(event.target.value)} />
        </FormField>

        <div className="grid grid-cols-2 gap-3">
          <FormField label="Accreditation no. (e.g. NABL)" htmlFor="agency-accreditation-number">
            <Input id="agency-accreditation-number" value={accreditationNumber} onChange={(event) => setAccreditationNumber(event.target.value)} />
          </FormField>
          <FormField label="Accreditation valid until" htmlFor="agency-accreditation-valid-until">
            <Input id="agency-accreditation-valid-until" type="date" value={accreditationValidUntil} onChange={(event) => setAccreditationValidUntil(event.target.value)} />
          </FormField>
        </div>

        {error && <p className="text-sm text-danger-600">{error}</p>}
        <Button type="submit" variant="primary" isLoading={createMutation.isPending}>
          Create agency
        </Button>
      </form>
    </div>
  );
}
