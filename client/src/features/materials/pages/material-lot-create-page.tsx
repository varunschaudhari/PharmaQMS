import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { PageHeader } from '../../../components/ui/page-header';
import { extractErrorMessage } from '../../../lib/api-error';
import { createMaterialLot } from '../../../lib/material-lot-api';

// QRX-2: new material lot record — always created as Quarantine (status is never settable here).
export function MaterialLotCreatePage() {
  const navigate = useNavigate();

  const [materialName, setMaterialName] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [receivedDate, setReceivedDate] = useState('');
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: () =>
      createMaterialLot({
        materialName,
        manufacturer: manufacturer || undefined,
        receivedDate,
      }),
    onSuccess: (lot) => navigate(`/materials/${lot.id}`),
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to create material lot.'),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    createMutation.mutate();
  }

  return (
    <div className="max-w-lg space-y-6">
      <PageHeader backTo={{ to: '/materials', label: 'Material Lots' }} title="New material lot" />
      <form onSubmit={handleSubmit} className="space-y-4 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
        <FormField label="Material name" htmlFor="lot-material-name" required>
          <Input id="lot-material-name" required value={materialName} onChange={(event) => setMaterialName(event.target.value)} />
        </FormField>

        <FormField label="Manufacturer / supplier" htmlFor="lot-manufacturer">
          <Input id="lot-manufacturer" value={manufacturer} onChange={(event) => setManufacturer(event.target.value)} />
        </FormField>

        <FormField label="Received date" htmlFor="lot-received-date" required>
          <Input id="lot-received-date" type="date" required value={receivedDate} onChange={(event) => setReceivedDate(event.target.value)} />
        </FormField>

        {error && <p className="text-sm text-danger-600">{error}</p>}
        <Button type="submit" variant="primary" isLoading={createMutation.isPending}>
          Create lot
        </Button>
      </form>
    </div>
  );
}
