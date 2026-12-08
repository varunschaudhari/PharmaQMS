import type { DepartmentData, UpdateDepartmentRequest } from '@pharmaqms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button } from '../../../components/ui/button';
import { ChangeReasonDialog } from '../../../components/ui/change-reason-dialog';
import { Input, Select } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { extractErrorMessage } from '../../../lib/api-error';
import { createDepartment, fetchAllUsers, fetchDepartments, updateDepartment } from '../../../lib/admin-api';

// A department change waiting for its reason (SPEC §5.1).
interface PendingChange {
  department: DepartmentData;
  change: Omit<UpdateDepartmentRequest, 'reason'>;
  title: string;
}

export function DepartmentsPage() {
  const queryClient = useQueryClient();
  const { data: departments, isLoading } = useQuery({ queryKey: ['departments'], queryFn: fetchDepartments });
  // TRN-5 / TRN-6: the head gets training escalations and may allow new quiz attempts — an active user.
  const { data: users } = useQuery({ queryKey: ['admin-users', 'all'], queryFn: fetchAllUsers });
  const activeUsers = (users ?? []).filter((user) => user.isActive);
  const nameOf = (userId: string | null) => (users ?? []).find((user) => user.id === userId)?.fullName ?? null;
  const [pending, setPending] = useState<PendingChange | null>(null);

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

  async function applyPending(reason: string): Promise<void> {
    if (!pending) return;
    await updateDepartment(pending.department.id, { ...pending.change, reason });
    setPending(null);
    await queryClient.invalidateQueries({ queryKey: ['departments'] });
  }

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
            <Th>Head</Th>
            <Th>Status</Th>
            <Th>Action</Th>
          </tr>
        </thead>
        <tbody>
          {isLoading && Array.from({ length: 3 }, (_, index) => <SkeletonRow key={index} columns={5} />)}
          {!isLoading &&
            (departments ?? []).map((department) => (
              <Tr key={department.id}>
                <Td>{department.name}</Td>
                <Td>{department.code}</Td>
                <Td>
                  <Select
                    aria-label={`Head of ${department.name}`}
                    value={department.headUserId ?? ''}
                    onChange={(event) =>
                      setPending({
                        department,
                        change: { headUserId: event.target.value || null },
                        title: event.target.value
                          ? `Make ${nameOf(event.target.value)} head of ${department.name}`
                          : `Remove the head of ${department.name}`,
                      })
                    }
                  >
                    <option value="">No head</option>
                    {department.headUserId && !activeUsers.some((user) => user.id === department.headUserId) && (
                      <option value={department.headUserId}>{nameOf(department.headUserId) ?? 'Unknown user'} (inactive)</option>
                    )}
                    {activeUsers.map((user) => (
                      <option key={user.id} value={user.id}>
                        {user.fullName}
                      </option>
                    ))}
                  </Select>
                </Td>
                <Td>{department.isActive ? 'Active' : 'Inactive'}</Td>
                <Td>
                  <button
                    type="button"
                    onClick={() =>
                      setPending({
                        department,
                        change: { isActive: !department.isActive },
                        title: `${department.isActive ? 'Deactivate' : 'Activate'} ${department.name}`,
                      })
                    }
                    className="text-neutral-600 hover:underline"
                  >
                    {department.isActive ? 'Deactivate' : 'Activate'}
                  </button>
                </Td>
              </Tr>
            ))}
        </tbody>
      </Table>

      {pending && (
        <ChangeReasonDialog
          title={pending.title}
          confirmLabel="Save"
          onConfirm={applyPending}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  );
}
