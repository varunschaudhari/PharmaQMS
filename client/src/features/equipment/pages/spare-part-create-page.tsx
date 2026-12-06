import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { PageHeader } from '../../../components/ui/page-header';
import { extractErrorMessage } from '../../../lib/api-error';
import { createSparePart } from '../../../lib/spare-part-api';

// EQP-12: new spare-parts catalog entry. Equipment linkage is added afterward on the detail page
// (kept out of this form for the same reason EQP-8's qualification report is attachable later —
// a smaller create form, one thing added at a time).
export function SparePartCreatePage() {
  const navigate = useNavigate();

  const [partNumber, setPartNumber] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [supplier, setSupplier] = useState('');
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: () =>
      createSparePart({
        partNumber,
        name,
        description: description || undefined,
        supplier: supplier || undefined,
        linkedEquipmentIds: [],
      }),
    onSuccess: (part) => navigate(`/equipment/spare-parts/${part.id}`),
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to create spare part.'),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    createMutation.mutate();
  }

  return (
    <div className="max-w-lg space-y-6">
      <PageHeader backTo={{ to: '/equipment/spare-parts', label: 'Spare parts' }} title="New spare part" />
      <form onSubmit={handleSubmit} className="space-y-4 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
        <FormField label="Part number" htmlFor="spare-part-number" required>
          <Input id="spare-part-number" required value={partNumber} onChange={(event) => setPartNumber(event.target.value)} placeholder="e.g. SKF-6205-2RS" />
        </FormField>

        <FormField label="Name" htmlFor="spare-part-name" required>
          <Input id="spare-part-name" required value={name} onChange={(event) => setName(event.target.value)} />
        </FormField>

        <FormField label="Supplier" htmlFor="spare-part-supplier">
          <Input id="spare-part-supplier" value={supplier} onChange={(event) => setSupplier(event.target.value)} />
        </FormField>

        <FormField label="Description" htmlFor="spare-part-description">
          <Input id="spare-part-description" value={description} onChange={(event) => setDescription(event.target.value)} />
        </FormField>

        {error && <p className="text-sm text-danger-600">{error}</p>}
        <Button type="submit" variant="primary" isLoading={createMutation.isPending}>
          Create spare part
        </Button>
      </form>
    </div>
  );
}
