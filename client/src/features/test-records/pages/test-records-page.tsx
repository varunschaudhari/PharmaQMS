import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { Input, Textarea } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { extractErrorMessage } from '../../../lib/api-error';
import { createTestRecord, fetchTestRecords } from '../../../lib/test-record-api';

// Phase 0 gate demo UI (SPEC.md §8) — throwaway alongside server/src/demo.
export function TestRecordsPage() {
  const queryClient = useQueryClient();
  const { data: records, isLoading } = useQuery({ queryKey: ['test-records'], queryFn: fetchTestRecords });

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: () => createTestRecord({ title, description }),
    onSuccess: () => {
      setTitle('');
      setDescription('');
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['test-records'] });
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to create record.'),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    createMutation.mutate();
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Test records (Phase 0 demo)" />

      <form onSubmit={handleSubmit} className="space-y-3 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
        <FormField label="Title" htmlFor="tr-title" required>
          <Input id="tr-title" required value={title} onChange={(event) => setTitle(event.target.value)} />
        </FormField>
        <FormField label="Description" htmlFor="tr-description" required>
          <Textarea id="tr-description" required rows={2} value={description} onChange={(event) => setDescription(event.target.value)} />
        </FormField>
        {error && <p className="text-sm text-danger-600">{error}</p>}
        <Button type="submit" variant="primary" isLoading={createMutation.isPending}>
          Create record
        </Button>
      </form>

      <Table>
        <thead>
          <tr>
            <Th>Number</Th>
            <Th>Title</Th>
            <Th>Approval status</Th>
            <Th />
          </tr>
        </thead>
        <tbody>
          {isLoading && Array.from({ length: 3 }, (_, index) => <SkeletonRow key={index} columns={4} />)}
          {!isLoading &&
            (records ?? []).map((record) => (
              <Tr key={record.id}>
                <Td className="font-medium">{record.recordNumber}</Td>
                <Td>{record.title}</Td>
                <Td>{record.workflow?.status ?? 'not submitted'}</Td>
                <Td>
                  <Link to={`/test-records/${record.id}`} className="text-neutral-600 hover:underline">
                    Open
                  </Link>
                </Td>
              </Tr>
            ))}
        </tbody>
      </Table>
    </div>
  );
}
