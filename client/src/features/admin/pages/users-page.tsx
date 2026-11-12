import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button } from '../../../components/ui/button';
import { Input, Select } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { PageHeader } from '../../../components/ui/page-header';
import { SkeletonRow } from '../../../components/ui/skeleton';
import { Table, Td, Th, Tr } from '../../../components/ui/table';
import { extractErrorMessage } from '../../../lib/api-error';
import { createUser, fetchDepartments, fetchRoles, fetchUsers, updateUser } from '../../../lib/admin-api';

export function UsersPage() {
  const queryClient = useQueryClient();
  const { data: usersResult, isLoading } = useQuery({ queryKey: ['users'], queryFn: () => fetchUsers(1, 50) });
  const { data: roles } = useQuery({ queryKey: ['roles'], queryFn: fetchRoles });
  const { data: departments } = useQuery({ queryKey: ['departments'], queryFn: fetchDepartments });

  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [roleId, setRoleId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: createUser,
    onSuccess: () => {
      setEmail('');
      setFullName('');
      setPassword('');
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to create user.'),
  });

  const toggleActiveMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => updateUser(id, { isActive }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['users'] }),
  });

  // PLT-6-WA: per-user WhatsApp opt-in + phone number — audited via the same generic
  // PATCH /admin/users/:id endpoint as every other field on this page.
  const updateWhatsAppMutation = useMutation({
    mutationFn: ({ id, whatsappPhoneNumber, whatsappOptIn }: { id: string; whatsappPhoneNumber?: string | null; whatsappOptIn?: boolean }) =>
      updateUser(id, { whatsappPhoneNumber, whatsappOptIn }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['users'] }),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!roleId) {
      setError('Select a role.');
      return;
    }
    createMutation.mutate({ email, fullName, password, roleId, departmentId: departmentId || undefined });
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Users" />

      <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-3 rounded border border-neutral-200 bg-surface p-4">
        <FormField label="Email" htmlFor="user-email">
          <Input id="user-email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
        </FormField>
        <FormField label="Full name" htmlFor="user-name">
          <Input id="user-name" required value={fullName} onChange={(event) => setFullName(event.target.value)} />
        </FormField>
        <FormField label="Temporary password" htmlFor="user-password">
          <Input id="user-password" type="password" required value={password} onChange={(event) => setPassword(event.target.value)} />
        </FormField>
        <FormField label="Role" htmlFor="user-role">
          <Select id="user-role" required value={roleId} onChange={(event) => setRoleId(event.target.value)}>
            <option value="">Select…</option>
            {(roles ?? []).map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Department" htmlFor="user-department">
          <Select id="user-department" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>
            <option value="">None</option>
            {(departments ?? []).map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </Select>
        </FormField>
        <Button type="submit" variant="primary" isLoading={createMutation.isPending}>
          Add user
        </Button>
      </form>
      {error && <p className="text-sm text-danger-600">{error}</p>}

      <Table>
        <thead>
          <tr>
            <Th>Name</Th>
            <Th>Email</Th>
            <Th>Status</Th>
            <Th>WhatsApp number</Th>
            <Th>WhatsApp opt-in</Th>
            <Th>Action</Th>
          </tr>
        </thead>
        <tbody>
          {isLoading && Array.from({ length: 3 }, (_, index) => <SkeletonRow key={index} columns={6} />)}
          {!isLoading &&
            (usersResult?.data ?? []).map((user) => (
              <Tr key={user.id}>
                <Td>{user.fullName}</Td>
                <Td>{user.email}</Td>
                <Td>{user.isActive ? 'Active' : 'Inactive'}</Td>
                <Td>
                  <Input
                    key={`${user.id}-${user.whatsappPhoneNumber ?? ''}`}
                    aria-label={`WhatsApp number for ${user.fullName}`}
                    defaultValue={user.whatsappPhoneNumber ?? ''}
                    placeholder="+919876543210"
                    onBlur={(event) => {
                      const value = event.target.value.trim();
                      if (value !== (user.whatsappPhoneNumber ?? '')) {
                        updateWhatsAppMutation.mutate({ id: user.id, whatsappPhoneNumber: value || null });
                      }
                    }}
                    className="w-36"
                  />
                </Td>
                <Td>
                  <input
                    type="checkbox"
                    aria-label={`WhatsApp opt-in for ${user.fullName}`}
                    checked={user.whatsappOptIn}
                    onChange={(event) => updateWhatsAppMutation.mutate({ id: user.id, whatsappOptIn: event.target.checked })}
                  />
                </Td>
                <Td>
                  <button type="button" onClick={() => toggleActiveMutation.mutate({ id: user.id, isActive: !user.isActive })} className="text-neutral-600 hover:underline">
                    {user.isActive ? 'Deactivate' : 'Activate'}
                  </button>
                </Td>
              </Tr>
            ))}
        </tbody>
      </Table>
    </div>
  );
}
