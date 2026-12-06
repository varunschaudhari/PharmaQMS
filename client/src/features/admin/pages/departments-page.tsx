import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { extractErrorMessage } from '../../../lib/api-error';
import { createDepartment, fetchDepartments, updateDepartment } from '../../../lib/admin-api';

export function DepartmentsPage() {
  const queryClient = useQueryClient();
  const { data: departments, isLoading } = useQuery({ queryKey: ['departments'], queryFn: fetchDepartments });

  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: createDepartment,
    onSuccess: () => {
      setName('');
      setCode('');
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['departments'] });
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to create department.'),
  });

  const toggleActiveMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => updateDepartment(id, { isActive }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['departments'] }),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    createMutation.mutate({ name, code });
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Departments" />

      <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-3 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
        <FormField label="Name" htmlFor="dept-name">
          <Input id="dept-name" required value={name} onChange={(event) => setName(event.target.value)} />
        </FormField>
        <FormField label="Code" htmlFor="dept-code">
          <Input id="dept-code" required value={code} onChange={(event) => setCode(event.target.value)} className="uppercase" />
        </FormField>
        <Button type="submit" variant="primary" isLoading={createMutation.isPending}>
          Add department
        </Button>
      </form>
      {error && <p className="text-sm text-danger-600">{error}</p>}

      <Table>
        <thead>
          <tr>
            <Th>Name</Th>
            <Th>Code</Th>
            <Th>Status</Th>
            <Th>Action</Th>
          </tr>
        </thead>
        <tbody>
          {isLoading && Array.from({ length: 3 }, (_, index) => <SkeletonRow key={index} columns={4} />)}
          {!isLoading &&
            (departments ?? []).map((department) => (
              <Tr key={department.id}>
                <Td>{department.name}</Td>
                <Td>{department.code}</Td>
                <Td>{department.isActive ? 'Active' : 'Inactive'}</Td>
                <Td>
                  <button
                    type="button"
                    onClick={() => toggleActiveMutation.mutate({ id: department.id, isActive: !department.isActive })}
                    className="text-neutral-600 hover:underline"
                  >
                    {department.isActive ? 'Deactivate' : 'Activate'}
                  </button>
                </Td>
              </Tr>
            ))}
        </tbody>
      </Table>
    </div>
  );
}
