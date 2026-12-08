import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { extractErrorMessage } from '../../../lib/api-error';
import { createNumberingScheme, fetchNumberingSchemes, previewNumber } from '../../../lib/admin-api';

export function NumberingSchemesPage() {
  const queryClient = useQueryClient();
  const { data: schemes, isLoading } = useQuery({ queryKey: ['numbering-schemes'], queryFn: fetchNumberingSchemes });

  const [entityType, setEntityType] = useState('');
  const [prefix, setPrefix] = useState('');
  const [useDepartmentToken, setUseDepartmentToken] = useState(false);
  const [paddingWidth, setPaddingWidth] = useState(3);
  const [yearlyReset, setYearlyReset] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: createNumberingScheme,
    onSuccess: () => {
      setEntityType('');
      setPrefix('');
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['numbering-schemes'] });
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to create numbering scheme.'),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    createMutation.mutate({ entityType, prefix, useDepartmentToken, paddingWidth, yearlyReset });
  }

  async function handlePreview(scheme: { entityType: string; useDepartmentToken: boolean }): Promise<void> {
    setPreview(null);
    try {
      const code = await previewNumber(scheme.entityType, scheme.useDepartmentToken ? 'QA' : undefined);
      setPreview(code);
    } catch (err) {
      setError(extractErrorMessage(err) ?? 'Failed to show the next number.');
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Numbering schemes"
        description="Formats as prefix[-department][-year]-number, e.g. SOP-QA-001, EQP-0042, TRN-2026-0113."
      />

      <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-3 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
        <FormField label="Entity type" htmlFor="scheme-entity-type">
          <Input id="scheme-entity-type" required placeholder="SOP" value={entityType} onChange={(event) => setEntityType(event.target.value)} className="uppercase" />
        </FormField>
        <FormField label="Prefix" htmlFor="scheme-prefix">
          <Input id="scheme-prefix" required placeholder="SOP" value={prefix} onChange={(event) => setPrefix(event.target.value)} className="uppercase" />
        </FormField>
        <FormField label="Padding width" htmlFor="scheme-padding">
          <Input
            id="scheme-padding"
            type="number"
            min={1}
            max={10}
            value={paddingWidth}
            onChange={(event) => setPaddingWidth(Number(event.target.value))}
            className="w-20"
          />
        </FormField>
        <label className="flex items-center gap-1 text-sm text-neutral-600">
          <input type="checkbox" checked={useDepartmentToken} onChange={(event) => setUseDepartmentToken(event.target.checked)} />
          Department token
        </label>
        <label className="flex items-center gap-1 text-sm text-neutral-600">
          <input type="checkbox" checked={yearlyReset} onChange={(event) => setYearlyReset(event.target.checked)} />
          Yearly reset
        </label>
        <Button type="submit" variant="primary" isLoading={createMutation.isPending}>
          Add scheme
        </Button>
      </form>
      {error && <p className="text-sm text-danger-600">{error}</p>}
      {preview && <p className="text-sm text-neutral-700">Next number: {preview} (shown only; no number is used up)</p>}

      <Table>
        <thead>
          <tr>
            <Th>Entity type</Th>
            <Th>Prefix</Th>
            <Th>Department token</Th>
            <Th>Yearly reset</Th>
            <Th>Action</Th>
          </tr>
        </thead>
        <tbody>
          {isLoading && Array.from({ length: 3 }, (_, index) => <SkeletonRow key={index} columns={5} />)}
          {!isLoading &&
            (schemes ?? []).map((scheme) => (
              <Tr key={scheme.id}>
                <Td>{scheme.entityType}</Td>
                <Td>{scheme.prefix}</Td>
                <Td>{scheme.useDepartmentToken ? 'Yes' : 'No'}</Td>
                <Td>{scheme.yearlyReset ? 'Yes' : 'No'}</Td>
                <Td>
                  <button type="button" onClick={() => handlePreview(scheme)} className="text-neutral-600 hover:underline">
                    Preview next
                  </button>
                </Td>
              </Tr>
            ))}
        </tbody>
      </Table>
    </div>
  );
}
